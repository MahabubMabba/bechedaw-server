import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDB } from "../../config/db.js";
import { getStripe, isStripeConfigured } from "../../config/stripe.js";
import {
  HttpError,
  paginationMeta,
  parsePagination,
  roundMoney,
  toObjectId,
} from "../../utils/helpers.js";
import { notify } from "../../utils/notify.js";
import { formatOrder, formatReview, hydrateOrders, ORDER_STATUSES } from "./helpers.js";

const checkoutSchema = z.object({
  listingId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid listing ID"),
  shippingAddress: z.object({
    fullName: z.string().trim().min(2, "Full name is required").max(80),
    phone: z
      .string()
      .trim()
      .min(5, "Phone number is required")
      .max(30, "Phone number is too long")
      .regex(/^[0-9+\-\s()]+$/, "Phone number contains invalid characters"),
    address: z.string().trim().min(5, "Street address is required").max(200),
    city: z.string().trim().min(2, "City is required").max(60),
    postalCode: z.string().trim().max(20).optional().default(""),
    notes: z.string().trim().max(300).optional().default(""),
  }),
});

function clientUrl() {
  const fallback = process.env.VERCEL === "1" ? "https://bechedaw-client-dusky.vercel.app" : "http://localhost:3000";
  return (process.env.CLIENT_URL || fallback).replace(/\/+$/, "");
}

/**
 * Create (or reuse) an unpaid order and a Stripe Checkout Session.
 * The amount always comes from the listing document in MongoDB, never the client.
 */
export async function createCheckout(req, res) {
  const data = checkoutSchema.parse(req.body || {});
  if (!isStripeConfigured()) throw new HttpError(503, "Online payments are not configured on the server");

  const db = getDB();
  const listingId = new ObjectId(data.listingId);
  const listing = await db.collection("listings").findOne({ _id: listingId });
  if (!listing) throw new HttpError(404, "Listing not found");
  if (listing.status !== "approved" || !listing.isActive) {
    throw new HttpError(409, "This listing is no longer available for purchase");
  }
  if (listing.sellerId.equals(req.user._id)) {
    throw new HttpError(400, "You cannot buy your own listing");
  }

  const paidOrder = await db.collection("orders").findOne({ listingId, paymentStatus: "paid" });
  if (paidOrder) throw new HttpError(409, "This item has already been sold");

  const category = await db.collection("categories").findOne({ _id: listing.categoryId });
  const now = new Date();
  const listingSnapshot = {
    title: listing.title,
    image: listing.images?.[0] || "",
    price: listing.price,
    condition: listing.condition,
    categoryName: category?.name || "",
    location: listing.location || "",
  };

  let order = await db.collection("orders").findOne({
    buyerId: req.user._id,
    listingId,
    status: "pending",
    paymentStatus: "unpaid",
  });

  const stripe = getStripe();

  // Reuse an open Checkout Session for the same buyer + listing to avoid duplicate orders.
  if (order?.stripeSessionId) {
    try {
      const existingSession = await stripe.checkout.sessions.retrieve(order.stripeSessionId);
      if (existingSession.status === "open" && existingSession.url) {
        await db.collection("orders").updateOne(
          { _id: order._id },
          { $set: { shippingAddress: data.shippingAddress, updatedAt: now } }
        );
        return res.json({
          url: existingSession.url,
          orderId: order._id.toString(),
          reused: true,
        });
      }
    } catch (error) {
      console.warn("Could not reuse previous Checkout Session:", error.message);
    }
  }

  let createdNewOrder = false;
  if (!order) {
    const orderDoc = {
      buyerId: req.user._id,
      sellerId: listing.sellerId,
      listingId,
      listingSnapshot,
      amount: roundMoney(listing.price),
      currency: "usd",
      status: "pending",
      paymentStatus: "unpaid",
      shippingAddress: data.shippingAddress,
      stripeSessionId: null,
      stripePaymentIntentId: null,
      paidAt: null,
      shippedAt: null,
      deliveredAt: null,
      cancelledAt: null,
      refundedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const result = await db.collection("orders").insertOne(orderDoc);
    order = { ...orderDoc, _id: result.insertedId };
    createdNewOrder = true;
  }

  let session;
  try {
    const imageUrl = listing.images?.find((url) => /^https?:\/\//i.test(url));
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: Math.round(Number(order.amount) * 100),
            product_data: {
              name: listing.title.slice(0, 120),
              description: `Pre-owned · ${listing.condition} · ${category?.name || "Marketplace"}`,
              ...(imageUrl ? { images: [imageUrl] } : {}),
            },
          },
        },
      ],
      customer_email: req.user.email,
      client_reference_id: order._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        buyerId: req.user._id.toString(),
        sellerId: listing.sellerId.toString(),
        listingId: listingId.toString(),
      },
      payment_intent_data: {
        metadata: {
          orderId: order._id.toString(),
          buyerId: req.user._id.toString(),
          listingId: listingId.toString(),
        },
      },
      success_url: `${clientUrl()}/payment/success?session_id={CHECKOUT_SESSION_ID}&orderId=${order._id}`,
      cancel_url: `${clientUrl()}/payment/cancel?orderId=${order._id}`,
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    });
  } catch (error) {
    if (createdNewOrder) await db.collection("orders").deleteOne({ _id: order._id });
    throw error;
  }

  await db.collection("orders").updateOne(
    { _id: order._id },
    {
      $set: {
        stripeSessionId: session.id,
        amount: roundMoney(listing.price),
        listingSnapshot,
        shippingAddress: data.shippingAddress,
        updatedAt: new Date(),
      },
    }
  );

  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : null;
  await db.collection("payments").updateOne(
    { orderId: order._id },
    {
      $set: {
        transactionId: session.id,
        paymentIntentId,
        amount: roundMoney(listing.price),
        currency: "usd",
        method: "stripe",
        status: "pending",
        buyerId: req.user._id,
        sellerId: listing.sellerId,
        gatewayResponse: { sessionId: session.id },
        updatedAt: new Date(),
      },
      $setOnInsert: { orderId: order._id, createdAt: new Date() },
    },
    { upsert: true }
  );

  res.status(201).json({
    url: session.url,
    orderId: order._id.toString(),
    reused: false,
  });
}

export async function listMyOrders(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 10, 30);
  const filter = { buyerId: req.user._id };
  if (req.query.status && ORDER_STATUSES.includes(req.query.status)) filter.status = req.query.status;

  const db = getDB();
  const [orders, total] = await Promise.all([
    db.collection("orders").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("orders").countDocuments(filter),
  ]);
  res.json({ items: await hydrateOrders(orders), pagination: paginationMeta(total, page, limit) });
}

/** Buyer dashboard summary computed from real order/review/wishlist data. */
export async function getBuyerOverview(req, res) {
  const db = getDB();
  const [orderStats, wishlistCount, recentOrders, recentReviews, unreadNotifications] = await Promise.all([
    db
      .collection("orders")
      .aggregate([
        { $match: { buyerId: req.user._id } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalSpent: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] },
            },
            activeOrders: {
              $sum: { $cond: [{ $in: ["$status", ["pending", "confirmed", "shipped"]] }, 1, 0] },
            },
          },
        },
      ])
      .toArray(),
    db.collection("users").findOne({ _id: req.user._id }, { projection: { wishlist: 1 } }).then((user) => user?.wishlist?.length || 0),
    db.collection("orders").find({ buyerId: req.user._id }).sort({ createdAt: -1 }).limit(5).toArray(),
    db.collection("reviews").find({ reviewerId: req.user._id }).sort({ createdAt: -1 }).limit(3).toArray(),
    db.collection("notifications").countDocuments({ userId: req.user._id, isRead: false }),
  ]);

  const stats = orderStats[0] || { totalOrders: 0, totalSpent: 0, activeOrders: 0 };
  res.json({
    stats: {
      totalOrders: stats.totalOrders,
      totalSpent: roundMoney(stats.totalSpent),
      activeOrders: stats.activeOrders,
      wishlistCount,
      unreadNotifications,
    },
    recentOrders: await hydrateOrders(recentOrders),
    recentReviews: recentReviews.map(formatReview),
  });
}

export async function getOrderById(req, res) {
  const orderId = toObjectId(req.params.id, "order ID");
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: orderId });
  if (!order) throw new HttpError(404, "Order not found");

  const isBuyer = order.buyerId.equals(req.user._id);
  const isSeller = order.sellerId.equals(req.user._id);
  const isAdmin = req.user.role === "admin";
  if (!isBuyer && !isSeller && !isAdmin) {
    throw new HttpError(403, "You do not have access to this order");
  }

  const [buyer, seller, payment, review] = await Promise.all([
    db.collection("users").findOne({ _id: order.buyerId }),
    db.collection("users").findOne({ _id: order.sellerId }),
    db.collection("payments").findOne({ orderId: order._id }),
    db.collection("reviews").findOne({ orderId: order._id }),
  ]);
  res.json({
    order: formatOrder(order, { buyer, seller, payment, review }),
    viewerRole: isAdmin && !isBuyer && !isSeller ? "admin" : isBuyer ? "buyer" : "seller",
  });
}

export async function confirmDelivery(req, res) {
  const orderId = toObjectId(req.params.id, "order ID");
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: orderId });
  if (!order) throw new HttpError(404, "Order not found");
  if (!order.buyerId.equals(req.user._id)) throw new HttpError(403, "Only the buyer can confirm delivery");
  if (order.status === "delivered") throw new HttpError(409, "This order is already marked as delivered");
  if (order.status !== "shipped") throw new HttpError(400, "The seller must mark the order as shipped first");
  if (order.paymentStatus !== "paid") throw new HttpError(400, "Only paid orders can be completed");

  const now = new Date();
  const updated = await db.collection("orders").findOneAndUpdate(
    { _id: orderId, status: "shipped", paymentStatus: "paid" },
    { $set: { status: "delivered", deliveredAt: now, updatedAt: now } },
    { returnDocument: "after" }
  );
  if (!updated) throw new HttpError(409, "Order status changed. Please refresh and try again.");

  await notify({
    userId: order.sellerId,
    type: "order_delivered",
    title: "Buyer confirmed delivery",
    message: `The buyer confirmed delivery for order ${order._id.toString().slice(-6).toUpperCase()}.`,
    link: "/dashboard/seller/sales",
    metadata: { orderId: order._id.toString() },
  });

  res.json({ message: "Delivery confirmed. You can now leave a review.", order: await hydrateOrders([updated]).then((r) => r[0]) });
}

export async function cancelOrder(req, res) {
  const orderId = toObjectId(req.params.id, "order ID");
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: orderId });
  if (!order) throw new HttpError(404, "Order not found");
  if (!order.buyerId.equals(req.user._id)) throw new HttpError(403, "Only the buyer can cancel this order");
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw new HttpError(409, "Only unpaid, pending orders can be cancelled");
  }

  if (order.stripeSessionId && isStripeConfigured()) {
    try {
      const stripe = getStripe();
      const session = await stripe.checkout.sessions.retrieve(order.stripeSessionId);
      if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
    } catch (error) {
      console.warn("Could not expire Stripe Checkout Session:", error.message);
    }
  }

  const now = new Date();
  await db.collection("orders").updateOne(
    { _id: orderId, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "cancelled", cancelledAt: now, updatedAt: now } }
  );
  await db.collection("payments").updateOne(
    { orderId },
    { $set: { status: "failed", "gatewayResponse.cancelledByBuyer": true, updatedAt: now } }
  );

  res.json({ message: "Order cancelled" });
}
