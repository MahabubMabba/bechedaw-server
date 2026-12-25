import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDB } from "../../config/db.js";
import { getStripe, isStripeConfigured } from "../../config/stripe.js";
import { HttpError, paginationMeta, parsePagination, roundMoney, toObjectId } from "../../utils/helpers.js";
import { notify } from "../../utils/notify.js";
import { formatPayment, hydrateOrders, ORDER_STATUSES, PAYMENT_STATUSES } from "../orders/helpers.js";

const refundSchema = z.object({
  reason: z.string().trim().max(300, "Reason is too long").optional().default("Refund issued by admin"),
});

export async function listAllOrders(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 15, 50);
  const db = getDB();
  const filter = {};
  if (req.query.status && ORDER_STATUSES.includes(req.query.status)) filter.status = req.query.status;
  if (req.query.paymentStatus && PAYMENT_STATUSES.includes(req.query.paymentStatus)) filter.paymentStatus = req.query.paymentStatus;
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    const from = req.query.from ? new Date(req.query.from) : null;
    const to = req.query.to ? new Date(req.query.to) : null;
    if (from && !Number.isNaN(from.getTime())) filter.createdAt.$gte = from;
    if (to && !Number.isNaN(to.getTime())) {
      to.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = to;
    }
    if (!Object.keys(filter.createdAt).length) delete filter.createdAt;
  }

  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const users = await db.collection("users").find({ $or: [{ name: regex }, { email: regex }] }, { projection: { _id: 1 } }).limit(200).toArray();
    const userIds = users.map((u) => u._id);
    const or = [{ "listingSnapshot.title": regex }, { buyerId: { $in: userIds } }, { sellerId: { $in: userIds } }];
    if (/^[0-9a-fA-F]{24}$/.test(search)) or.push({ _id: new ObjectId(search) });
    // Allow short order numbers like BCH-ABC123 or the last 6 characters.
    const shortMatch = search.match(/([0-9a-fA-F]{6})$/);
    if (shortMatch && /^[0-9a-fA-F]{6}$/.test(shortMatch[1])) {
      const allRecent = await db.collection("orders").find({}, { projection: { _id: 1 } }).sort({ createdAt: -1 }).limit(5000).toArray();
      const matchingIds = allRecent.filter((o) => o._id.toString().endsWith(shortMatch[1].toLowerCase())).map((o) => o._id);
      if (matchingIds.length) or.push({ _id: { $in: matchingIds } });
    }
    filter.$or = or;
  }

  const [orders, total] = await Promise.all([
    db.collection("orders").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("orders").countDocuments(filter),
  ]);
  res.json({ items: await hydrateOrders(orders), pagination: paginationMeta(total, page, limit) });
}

/** Admin refund: calls Stripe, then updates order/payment and relists the item. */
export async function refundOrder(req, res) {
  const id = toObjectId(req.params.id, "order ID");
  const { reason } = refundSchema.parse(req.body || {});
  if (!isStripeConfigured()) throw new HttpError(503, "Stripe is not configured on the server");
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: id });
  if (!order) throw new HttpError(404, "Order not found");
  if (order.paymentStatus !== "paid") throw new HttpError(409, "Only paid orders can be refunded");
  if (["cancelled"].includes(order.status)) throw new HttpError(409, "Cancelled orders cannot be refunded");

  const payment = await db.collection("payments").findOne({ orderId: id });
  if (!payment?.paymentIntentId) throw new HttpError(409, "No Stripe payment intent is recorded for this order");

  const stripe = getStripe();
  let refund;
  try {
    refund = await stripe.refunds.create(
      {
        payment_intent: payment.paymentIntentId,
        reason: "requested_by_customer",
        metadata: { orderId: id.toString(), adminId: req.user._id.toString(), note: reason.slice(0, 200) },
      },
      { idempotencyKey: `admin-refund-${id.toString()}` }
    );
  } catch (error) {
    if (error?.code === "charge_already_refunded" || error?.raw?.code === "charge_already_refunded") {
      throw new HttpError(409, "This payment has already been refunded in Stripe");
    }
    throw new HttpError(502, `Stripe refund failed: ${error.message}`);
  }

  const now = new Date();
  const updatedOrder = await db.collection("orders").findOneAndUpdate(
    { _id: id, paymentStatus: "paid" },
    { $set: { paymentStatus: "refunded", status: "refunded", refundedAt: now, refundReason: reason, refundId: refund.id, updatedAt: now } },
    { returnDocument: "after" }
  );
  if (!updatedOrder) throw new HttpError(409, "Order status changed while refunding. Refresh and check Stripe before retrying.");

  await db.collection("payments").updateOne(
    { orderId: id },
    {
      $set: {
        status: "refunded",
        "gatewayResponse.refundId": refund.id,
        "gatewayResponse.refundAmount": roundMoney((refund.amount || 0) / 100),
        "gatewayResponse.refundedAt": now.toISOString(),
        "gatewayResponse.refundedBy": req.user._id.toString(),
        updatedAt: now,
      },
    }
  );

  // If this order owned the listing, make it available again (seller can pause it).
  await db.collection("listings").updateOne(
    { _id: order.listingId, soldOrderId: id },
    { $set: { status: "approved", isActive: true, updatedAt: now }, $unset: { soldOrderId: "", soldTo: "", soldAt: "" } }
  );

  const title = order.listingSnapshot?.title || "your item";
  await Promise.all([
    notify({
      userId: order.buyerId,
      type: "order_refunded",
      title: "Order refunded",
      message: `Your payment for "${title}" was refunded.${reason ? ` Note: ${reason}` : ""} It may take 5–10 business days to appear on your statement.`,
      link: `/dashboard/user/orders/${id}`,
      metadata: { orderId: id.toString(), refundId: refund.id },
    }),
    notify({
      userId: order.sellerId,
      type: "order_refunded",
      title: "Order refunded by admin",
      message: `Order ${id.toString().slice(-6).toUpperCase()} for "${title}" was refunded to the buyer.${reason ? ` Reason: ${reason}` : ""} The listing is available again if it was still marked as sold.`,
      link: "/dashboard/seller/sales",
      metadata: { orderId: id.toString(), refundId: refund.id },
    }),
  ]);

  res.json({
    message: "Refund issued successfully",
    refund: { id: refund.id, amount: roundMoney((refund.amount || 0) / 100), status: refund.status },
    order: (await hydrateOrders([updatedOrder]))[0],
  });
}

export async function listAllPayments(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 15, 50);
  const db = getDB();
  const filter = {};
  if (req.query.status && ["pending", "paid", "failed", "refunded"].includes(req.query.status)) filter.status = req.query.status;

  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const [users, orders] = await Promise.all([
      db.collection("users").find({ $or: [{ name: regex }, { email: regex }] }, { projection: { _id: 1 } }).limit(200).toArray(),
      db.collection("orders").find({ "listingSnapshot.title": regex }, { projection: { _id: 1 } }).limit(500).toArray(),
    ]);
    const userIds = users.map((u) => u._id);
    const or = [{ transactionId: regex }, { paymentIntentId: regex }, { buyerId: { $in: userIds } }, { sellerId: { $in: userIds } }, { orderId: { $in: orders.map((o) => o._id) } }];
    if (/^[0-9a-fA-F]{24}$/.test(search)) or.push({ orderId: new ObjectId(search) });
    filter.$or = or;
  }

  const [payments, total, summaryRows] = await Promise.all([
    db.collection("payments").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("payments").countDocuments(filter),
    db.collection("payments").aggregate([
      { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: "$amount" } } },
    ]).toArray(),
  ]);

  const orderIds = payments.map((p) => p.orderId);
  const orders = orderIds.length ? await db.collection("orders").find({ _id: { $in: orderIds } }).toArray() : [];
  const userIds = [...new Set(orders.flatMap((o) => [o.buyerId?.toString(), o.sellerId?.toString()]).filter(Boolean))];
  const users = userIds.length ? await db.collection("users").find({ _id: { $in: userIds.map((id) => new ObjectId(id)) } }, { projection: { name: 1, email: 1, businessName: 1 } }).toArray() : [];
  const orderMap = new Map(orders.map((o) => [o._id.toString(), o]));
  const userMap = new Map(users.map((u) => [u._id.toString(), u]));
  const summary = { paidAmount: 0, refundedAmount: 0, pendingAmount: 0, paidCount: 0, refundedCount: 0, pendingCount: 0, failedCount: 0 };
  for (const row of summaryRows) {
    if (row._id === "paid") { summary.paidAmount = roundMoney(row.amount); summary.paidCount = row.count; }
    if (row._id === "refunded") { summary.refundedAmount = roundMoney(row.amount); summary.refundedCount = row.count; }
    if (row._id === "pending") { summary.pendingAmount = roundMoney(row.amount); summary.pendingCount = row.count; }
    if (row._id === "failed") summary.failedCount = row.count;
  }
  summary.netRevenue = roundMoney(summary.paidAmount - summary.refundedAmount);

  res.json({
    items: payments.map((payment) => {
      const order = orderMap.get(payment.orderId.toString());
      const buyer = order ? userMap.get(order.buyerId?.toString()) : null;
      const seller = order ? userMap.get(order.sellerId?.toString()) : null;
      return {
        ...formatPayment(payment),
        order: order
          ? {
              orderNumber: `BCH-${order._id.toString().slice(-6).toUpperCase()}`,
              listingTitle: order.listingSnapshot?.title || "Listing",
              orderStatus: order.status,
              orderPaymentStatus: order.paymentStatus,
              buyer: buyer ? { id: buyer._id.toString(), name: buyer.name, email: buyer.email } : null,
              seller: seller ? { id: seller._id.toString(), name: seller.businessName || seller.name, email: seller.email } : null,
              createdAt: order.createdAt,
            }
          : null,
      };
    }),
    summary,
    pagination: paginationMeta(total, page, limit),
  });
}
