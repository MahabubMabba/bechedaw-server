import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDB } from "../../config/db.js";
import { getStripe, isStripeConfigured, isWebhookConfigured } from "../../config/stripe.js";
import { HttpError, paginationMeta, parsePagination } from "../../utils/helpers.js";
import { notify, notifyAdmins } from "../../utils/notify.js";
import { formatPayment, formatOrder, hydrateOrders } from "../orders/helpers.js";

const verifySessionSchema = z.object({
  sessionId: z.string().trim().min(10, "Invalid Stripe session ID").max(200),
  orderId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid order ID").optional(),
});

function isObjectIdString(value) {
  return typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);
}

/** GET /api/payments/me — the signed-in user's payment history. */
export async function listMyPayments(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 10, 30);
  const filter = { buyerId: req.user._id };
  const db = getDB();
  const [payments, total] = await Promise.all([
    db.collection("payments").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("payments").countDocuments(filter),
  ]);

  const orderIds = payments.map((payment) => payment.orderId);
  const orders = orderIds.length ? await db.collection("orders").find({ _id: { $in: orderIds } }).toArray() : [];
  const orderMap = new Map(orders.map((order) => [order._id.toString(), order]));

  res.json({
    items: payments.map((payment) => {
      const order = orderMap.get(payment.orderId.toString());
      return {
        ...formatPayment(payment),
        order: order
          ? {
              orderNumber: formatOrder(order).orderNumber,
              listingTitle: order.listingSnapshot?.title || "Listing",
              orderStatus: order.status,
              createdAt: order.createdAt,
            }
          : null,
      };
    }),
    pagination: paginationMeta(total, page, limit),
  });
}

/**
 * Atomically mark an order paid and claim its listing.
 * Safe to call repeatedly for the same Checkout Session (idempotent webhooks).
 */
async function fulfilPaidOrder(order, session, eventId) {
  const db = getDB();
  const now = new Date();
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : null;
  const listingId = order.listingId;
  const listing = await db.collection("listings").findOne({ _id: listingId });

  // 1. Claim the listing for this order. Only one paid order can ever own it.
  let listingClaimed = false;
  if (listing) {
    const claim = await db.collection("listings").updateOne(
      {
        _id: listingId,
        $or: [
          { status: "approved", isActive: true },
          { soldOrderId: order._id },
        ],
      },
      { $set: { status: "sold", isActive: false, soldOrderId: order._id, soldTo: order.buyerId, soldAt: now, updatedAt: now } }
    );
    listingClaimed = claim.modifiedCount > 0 || listing.soldOrderId?.equals(order._id);
  }

  if (!listingClaimed) {
    // The listing sold to someone else or was unlisted before this payment landed.
    // Refund the buyer automatically so no one pays for an unavailable item.
    let refundSucceeded = false;
    let refundId = null;
    if (paymentIntentId) {
      try {
        const refund = await getStripe().refunds.create(
          { payment_intent: paymentIntentId, reason: "requested_by_customer", metadata: { orderId: order._id.toString(), reason: "listing_unavailable" } },
          { idempotencyKey: `refund-${order._id.toString()}` }
        );
        refundSucceeded = true;
        refundId = refund.id;
      } catch (error) {
        console.error("Automatic refund failed for order", order._id.toString(), error.message);
      }
    }

    const updated = await db.collection("orders").findOneAndUpdate(
      { _id: order._id, paymentStatus: { $nin: ["paid", "refunded"] } },
      {
        $set: {
          status: refundSucceeded ? "refunded" : "cancelled",
          paymentStatus: refundSucceeded ? "refunded" : "paid",
          stripePaymentIntentId: paymentIntentId,
          paidAt: now,
          refundedAt: refundSucceeded ? now : null,
          updatedAt: now,
        },
      },
      { returnDocument: "after" }
    );

    if (updated) {
      await db.collection("payments").updateOne(
        { orderId: order._id },
        {
          $set: {
            transactionId: session.id,
            paymentIntentId,
            amount: order.amount,
            currency: order.currency || "usd",
            method: "stripe",
            status: refundSucceeded ? "refunded" : "paid",
            buyerId: order.buyerId,
            sellerId: order.sellerId,
            gatewayResponse: { eventId, sessionId: session.id, refundId, reason: "listing_unavailable" },
            updatedAt: now,
          },
          $setOnInsert: { orderId: order._id, createdAt: now },
        },
        { upsert: true }
      );
      await notify({
        userId: order.buyerId,
        type: "payment_refunded",
        title: refundSucceeded ? "Payment refunded" : "Payment received — support is reviewing your order",
        message: refundSucceeded
          ? `"${order.listingSnapshot?.title || "The item"}" was no longer available, so your payment was refunded automatically.`
          : `"${order.listingSnapshot?.title || "The item"}" was no longer available. Our team has been notified about your payment.`,
        link: "/dashboard/user/payments",
        metadata: { orderId: order._id.toString() },
      });
      await notifyAdmins({
        type: "payment_needs_attention",
        title: refundSucceeded ? "Order auto-refunded (item unavailable)" : "Refund failed — action needed",
        message: `Order ${order._id.toString().slice(-6).toUpperCase()} was paid after the listing became unavailable. ${refundSucceeded ? "A refund was issued." : "Automatic refund failed; review it in Transactions."}`,
        link: "/dashboard/admin/transactions",
        metadata: { orderId: order._id.toString() },
      });
    }
    return;
  }

  // 2. Atomically move the order from not-paid to paid.
  const paidOrder = await db.collection("orders").findOneAndUpdate(
    { _id: order._id, paymentStatus: { $nin: ["paid", "refunded"] } },
    {
      $set: {
        paymentStatus: "paid",
        status: "confirmed",
        stripePaymentIntentId: paymentIntentId,
        paidAt: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" }
  );

  // 3. Upsert the payment record. The unique orderId/transactionId indexes guard duplicates.
  await db.collection("payments").updateOne(
    { orderId: order._id },
    {
      $set: {
        transactionId: session.id,
        paymentIntentId,
        amount: order.amount,
        currency: order.currency || "usd",
        method: "stripe",
        status: "paid",
        buyerId: order.buyerId,
        sellerId: order.sellerId,
        gatewayResponse: {
          eventId,
          sessionId: session.id,
          paymentStatus: session.payment_status,
          amountTotal: session.amount_total,
          paidAt: now.toISOString(),
        },
        updatedAt: now,
      },
      $setOnInsert: { orderId: order._id, createdAt: now },
    },
    { upsert: true }
  );

  if (!paidOrder) {
    // Duplicate webhook for an order that was already processed — no new notifications.
    return;
  }

  const title = order.listingSnapshot?.title || "your item";
  const shortId = order._id.toString().slice(-6).toUpperCase();
  await Promise.all([
    notify({
      userId: order.buyerId,
      type: "payment_confirmed",
      title: "Payment confirmed",
      message: `Your payment for "${title}" was successful. Order ${shortId} is confirmed.`,
      link: `/dashboard/user/orders/${order._id}`,
      metadata: { orderId: order._id.toString() },
    }),
    notify({
      userId: order.sellerId,
      type: "order_created",
      title: "New paid order received",
      message: `A buyer paid for "${title}". Order ${shortId} is ready to ship.`,
      link: "/dashboard/seller/sales",
      metadata: { orderId: order._id.toString() },
    }),
  ]);
}

async function handleCheckoutCompleted(session, eventId) {
  if (session.payment_status !== "paid") return; // async payment methods are handled by async_payment_succeeded
  const orderId = session.metadata?.orderId;
  if (!isObjectIdString(orderId)) return;
  const order = await getDB().collection("orders").findOne({ _id: new ObjectId(orderId) });
  if (!order) return;
  await fulfilPaidOrder(order, session, eventId);
}

async function handleCheckoutFailedOrExpired(session, eventId, reason) {
  const db = getDB();
  const orderId = session.metadata?.orderId;
  if (!isObjectIdString(orderId)) return;
  const order = await db.collection("orders").findOne({ _id: new ObjectId(orderId) });
  if (!order || order.paymentStatus !== "unpaid") return;
  if (order.stripeSessionId && order.stripeSessionId !== session.id) return;

  const now = new Date();
  const updated = await db.collection("orders").findOneAndUpdate(
    { _id: order._id, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "cancelled", cancelledAt: now, updatedAt: now } },
    { returnDocument: "after" }
  );
  await db.collection("payments").updateOne(
    { orderId: order._id },
    {
      $set: {
        status: "failed",
        "gatewayResponse.failureReason": reason,
        "gatewayResponse.eventId": eventId,
        updatedAt: now,
      },
    }
  );
  if (updated) {
    await notify({
      userId: order.buyerId,
      type: "order_cancelled",
      title: "Checkout not completed",
      message: `Your checkout for "${order.listingSnapshot?.title || "an item"}" was not completed. You can try again from the listing.`,
      link: `/listings/${order.listingId}`,
      metadata: { orderId: order._id.toString() },
    });
  }
}

/**
 * POST /api/payments/verify-session
 * Verifies a Stripe Checkout Session directly with Stripe's API (no webhook needed),
 * checks user ownership, order match, amount, and currency, then fulfils the order.
 */
export async function verifyCheckoutSession(req, res) {
  const { sessionId, orderId: requestedOrderId } = verifySessionSchema.parse(req.body || {});
  if (!isStripeConfigured()) {
    throw new HttpError(503, "Stripe is not configured on the server");
  }

  let session;
  try {
    session = await getStripe().checkout.sessions.retrieve(sessionId);
  } catch (error) {
    if (error?.statusCode === 404 || error?.code === "resource_missing") {
      throw new HttpError(404, "Stripe checkout session was not found");
    }
    throw new HttpError(400, "Could not verify Stripe checkout session");
  }

  const metadataOrderId = session.metadata?.orderId || session.client_reference_id;
  if (!isObjectIdString(metadataOrderId)) {
    throw new HttpError(400, "Checkout session does not reference a valid order");
  }
  if (requestedOrderId && requestedOrderId !== metadataOrderId) {
    throw new HttpError(400, "Checkout session does not match this order");
  }

  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(metadataOrderId) });
  if (!order) {
    throw new HttpError(404, "Order not found");
  }

  // Only the buyer who owns the order may verify it.
  if (!order.buyerId.equals(req.user._id)) {
    throw new HttpError(403, "You do not have permission to verify this payment");
  }
  if (session.metadata?.buyerId && session.metadata.buyerId !== req.user._id.toString()) {
    throw new HttpError(403, "Checkout session belongs to another user");
  }
  if (order.stripeSessionId !== session.id) {
    throw new HttpError(400, "Checkout session ID does not match this order");
  }

  // Verify amount and currency match the database order.
  const expectedCents = Math.round(Number(order.amount) * 100);
  if (typeof session.amount_total === "number" && session.amount_total !== expectedCents) {
    throw new HttpError(400, "Payment amount does not match the order total");
  }
  if (session.currency && session.currency.toLowerCase() !== (order.currency || "usd").toLowerCase()) {
    throw new HttpError(400, "Payment currency does not match the order");
  }

  // Already processed: return the current order idempotently.
  if (order.paymentStatus === "paid" || order.paymentStatus === "refunded") {
    const [hydrated] = await hydrateOrders([order]);
    return res.json({
      verified: order.paymentStatus === "paid",
      alreadyProcessed: true,
      order: hydrated,
    });
  }

  if (session.status === "expired") {
    await handleCheckoutFailedOrExpired(session, `verify-${session.id}`, "session_expired");
    const expiredOrder = await db.collection("orders").findOne({ _id: order._id });
    const [hydrated] = await hydrateOrders([expiredOrder]);
    return res.json({
      verified: false,
      sessionStatus: session.status,
      paymentStatus: session.payment_status,
      order: hydrated,
    });
  }

  if (session.payment_status !== "paid") {
    const [hydrated] = await hydrateOrders([order]);
    return res.json({
      verified: false,
      sessionStatus: session.status,
      paymentStatus: session.payment_status,
      order: hydrated,
    });
  }

  // Payment is confirmed by Stripe — fulfil the order atomically.
  await fulfilPaidOrder(order, session, `verify-${session.id}`);
  const updatedOrder = await db.collection("orders").findOne({ _id: order._id });
  const [hydrated] = await hydrateOrders([updatedOrder]);

  res.json({
    verified: updatedOrder?.paymentStatus === "paid",
    alreadyProcessed: false,
    order: hydrated,
  });
}

/**
 * POST /api/payments/webhook
 * Stripe sends the raw body; express.raw() is mounted on this route in app.js.
 * Signature verification is mandatory before any state changes.
 */
export async function handleStripeWebhook(req, res) {
  if (!isWebhookConfigured()) {
    return res.status(500).json({ message: "Stripe webhook secret is not configured" });
  }
  const signature = req.headers["stripe-signature"];
  if (!signature) return res.status(400).json({ message: "Missing Stripe signature" });

  let event;
  try {
    event = getStripe().webhooks.constructEvent(req.body, signature, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.warn("Stripe webhook signature verification failed:", error.message);
    return res.status(400).json({ message: "Webhook signature verification failed" });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await handleCheckoutCompleted(event.data.object, event.id);
        break;
      case "checkout.session.async_payment_failed":
        await handleCheckoutFailedOrExpired(event.data.object, event.id, "payment_failed");
        break;
      case "checkout.session.expired":
        await handleCheckoutFailedOrExpired(event.data.object, event.id, "session_expired");
        break;
      default:
        break;
    }
    res.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook processing error:", error);
    // Non-2xx tells Stripe to retry; our handlers are idempotent.
    res.status(500).json({ message: "Webhook processing failed" });
  }
}
