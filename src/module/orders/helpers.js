import { getDB } from "../../config/db.js";
import { publicSeller, publicUser } from "../../utils/helpers.js";

export const ORDER_STATUSES = ["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"];
export const PAYMENT_STATUSES = ["unpaid", "paid", "failed", "refunded"];

export function orderNumber(id) {
  return `BCH-${String(id).slice(-6).toUpperCase()}`;
}

export function formatPayment(payment) {
  if (!payment) return null;
  return {
    id: payment._id.toString(),
    orderId: payment.orderId?.toString?.() || payment.orderId,
    transactionId: payment.transactionId,
    paymentIntentId: payment.paymentIntentId || null,
    amount: payment.amount,
    currency: payment.currency || "usd",
    method: payment.method || "stripe",
    status: payment.status,
    gatewayResponse: payment.gatewayResponse || {},
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}

export function formatReview(review) {
  if (!review) return null;
  return {
    id: review._id.toString(),
    orderId: review.orderId?.toString?.() || review.orderId,
    reviewerId: review.reviewerId?.toString?.() || review.reviewerId,
    sellerId: review.sellerId?.toString?.() || review.sellerId,
    listingId: review.listingId?.toString?.() || review.listingId,
    listingTitle: review.listingTitle || "",
    rating: review.rating,
    comment: review.comment,
    createdAt: review.createdAt,
  };
}

/**
 * Shape an order for API responses. The listing snapshot captured at checkout
 * keeps historical orders readable even if the listing is later edited/deleted.
 */
export function formatOrder(order, { buyer, seller, payment, review } = {}) {
  if (!order) return null;
  const snapshot = order.listingSnapshot || {};
  return {
    id: order._id.toString(),
    orderNumber: orderNumber(order._id.toString()),
    buyerId: order.buyerId?.toString?.() || order.buyerId,
    sellerId: order.sellerId?.toString?.() || order.sellerId,
    listingId: order.listingId?.toString?.() || order.listingId,
    listing: {
      id: order.listingId?.toString?.() || order.listingId,
      title: snapshot.title || "Listing no longer available",
      image: snapshot.image || "",
      price: snapshot.price ?? order.amount,
      condition: snapshot.condition || "",
      categoryName: snapshot.categoryName || "",
      location: snapshot.location || "",
    },
    buyer: buyer ? publicUser(buyer) : null,
    seller: seller ? publicSeller(seller) : null,
    amount: order.amount,
    currency: order.currency || "usd",
    status: order.status,
    paymentStatus: order.paymentStatus,
    shippingAddress: order.shippingAddress || {},
    timeline: {
      createdAt: order.createdAt,
      paidAt: order.paidAt || null,
      shippedAt: order.shippedAt || null,
      deliveredAt: order.deliveredAt || null,
      cancelledAt: order.cancelledAt || null,
      refundedAt: order.refundedAt || null,
    },
    payment: formatPayment(payment),
    review: formatReview(review),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

/** Attach buyer, seller, payment and review data to a list of orders. */
export async function hydrateOrders(orders, { includePayment = true, includeReview = true } = {}) {
  if (!orders.length) return [];
  const db = getDB();
  const orderIds = orders.map((order) => order._id);
  const userIds = [
    ...new Map(
      orders.flatMap((order) => [
        [order.buyerId?.toString(), order.buyerId],
        [order.sellerId?.toString(), order.sellerId],
      ])
    ).values(),
  ].filter(Boolean);

  const [users, payments, reviews] = await Promise.all([
    userIds.length ? db.collection("users").find({ _id: { $in: userIds } }).toArray() : [],
    includePayment ? db.collection("payments").find({ orderId: { $in: orderIds } }).toArray() : [],
    includeReview ? db.collection("reviews").find({ orderId: { $in: orderIds } }).toArray() : [],
  ]);
  const userMap = new Map(users.map((user) => [user._id.toString(), user]));
  const paymentMap = new Map(payments.map((payment) => [payment.orderId.toString(), payment]));
  const reviewMap = new Map(reviews.map((review) => [review.orderId.toString(), review]));

  return orders.map((order) =>
    formatOrder(order, {
      buyer: userMap.get(order.buyerId?.toString()),
      seller: userMap.get(order.sellerId?.toString()),
      payment: paymentMap.get(order._id.toString()),
      review: reviewMap.get(order._id.toString()),
    })
  );
}
