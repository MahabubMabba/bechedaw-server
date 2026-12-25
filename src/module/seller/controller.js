import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDB } from "../../config/db.js";
import { getStripe, isStripeConfigured } from "../../config/stripe.js";
import {
  HttpError,
  isValidImageUrl,
  paginationMeta,
  parsePagination,
  roundMoney,
  toObjectId,
} from "../../utils/helpers.js";
import { notify, notifyAdmins } from "../../utils/notify.js";
import { CONDITIONS, hydrateListings } from "../listings/model.js";
import { formatPayment, hydrateOrders, ORDER_STATUSES, PAYMENT_STATUSES } from "../orders/helpers.js";

const priceField = z.coerce
  .number({ message: "Price must be a number" })
  .positive("Price must be greater than 0")
  .max(1000000, "Price cannot exceed 1,000,000")
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "Price can have at most 2 decimal places");

const listingFields = {
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(100, "Title is too long"),
  description: z.string().trim().min(20, "Description must be at least 20 characters").max(3000, "Description is too long"),
  categoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Choose a valid category"),
  condition: z.enum(CONDITIONS, { message: "Choose a valid condition" }),
  price: priceField,
  location: z.string().trim().min(2, "Location is required").max(80, "Location is too long"),
  images: z
    .array(z.string().trim().refine(isValidImageUrl, "Each image must be a valid URL"))
    .min(1, "Add at least one image")
    .max(5, "You can add up to 5 images"),
};

const createListingSchema = z.object(listingFields);
const updateListingSchema = z
  .object({
    title: listingFields.title.optional(),
    description: listingFields.description.optional(),
    categoryId: listingFields.categoryId.optional(),
    condition: listingFields.condition.optional(),
    price: listingFields.price.optional(),
    location: listingFields.location.optional(),
    images: listingFields.images.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, "At least one field is required to update");

const availabilitySchema = z.object({ isActive: z.boolean({ message: "isActive must be true or false" }) });
const orderStatusSchema = z.object({ status: z.enum(["shipped", "delivered"], { message: "Status must be shipped or delivered" }) });

async function requireCategory(categoryId) {
  const category = await getDB().collection("categories").findOne({ _id: new ObjectId(categoryId), isActive: true });
  if (!category) throw new HttpError(400, "Selected category does not exist or is inactive");
  return category;
}

async function expireOrderSession(order) {
  if (!order?.stripeSessionId || !isStripeConfigured()) return;
  try {
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(order.stripeSessionId);
    if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
  } catch (error) {
    console.warn("Could not expire Checkout Session:", error.message);
  }
}

/* ---------------------------------- Listings --------------------------------- */

export async function listMyListings(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 10, 50);
  const filter = { sellerId: req.user._id };
  if (req.query.status && ["pending", "approved", "rejected", "sold"].includes(req.query.status)) {
    filter.status = req.query.status;
  }
  if (req.query.search && String(req.query.search).trim()) {
    filter.title = new RegExp(String(req.query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
  const db = getDB();
  const [docs, total] = await Promise.all([
    db.collection("listings").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("listings").countDocuments(filter),
  ]);
  res.json({ items: await hydrateListings(docs, { includePrivate: true }), pagination: paginationMeta(total, page, limit) });
}

export async function getMyListing(req, res) {
  const id = toObjectId(req.params.id, "listing ID");
  const listing = await getDB().collection("listings").findOne({ _id: id, sellerId: req.user._id });
  if (!listing) throw new HttpError(404, "Listing not found");
  res.json({ listing: (await hydrateListings([listing], { includePrivate: true }))[0] });
}

export async function createListing(req, res) {
  const data = createListingSchema.parse(req.body || {});
  await requireCategory(data.categoryId);
  const db = getDB();
  const now = new Date();
  const doc = {
    title: data.title,
    description: data.description,
    price: roundMoney(data.price),
    categoryId: new ObjectId(data.categoryId),
    condition: data.condition,
    location: data.location,
    images: data.images,
    sellerId: req.user._id,
    status: "pending",
    isActive: true,
    isFeatured: false,
    views: 0,
    rejectionReason: "",
    moderationNote: "",
    createdAt: now,
    updatedAt: now,
  };
  const result = await db.collection("listings").insertOne(doc);
  doc._id = result.insertedId;

  await notifyAdmins({
    type: "listing_submitted",
    title: "New listing awaiting review",
    message: `${req.user.businessName || req.user.name} submitted "${doc.title}" for approval.`,
    link: "/dashboard/admin/listings",
    metadata: { listingId: doc._id.toString() },
  });

  res.status(201).json({
    message: "Listing submitted for review. It will appear publicly once an admin approves it.",
    listing: (await hydrateListings([doc], { includePrivate: true }))[0],
  });
}

export async function updateListing(req, res) {
  const id = toObjectId(req.params.id, "listing ID");
  const data = updateListingSchema.parse(req.body || {});
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: id, sellerId: req.user._id });
  if (!listing) throw new HttpError(404, "Listing not found");
  if (listing.status === "sold") throw new HttpError(409, "Sold listings can no longer be edited");

  if (data.categoryId && data.categoryId !== listing.categoryId.toString()) await requireCategory(data.categoryId);

  const changes = {};
  for (const key of ["title", "description", "categoryId", "condition", "price", "location", "images"]) {
    if (data[key] === undefined) continue;
    const nextValue = key === "categoryId" ? new ObjectId(data.categoryId) : key === "price" ? roundMoney(data.price) : data[key];
    const currentValue = key === "categoryId" ? listing.categoryId : listing[key];
    const same = Array.isArray(nextValue) ? JSON.stringify(nextValue) === JSON.stringify(currentValue) : String(nextValue) === String(currentValue);
    if (!same) changes[key] = nextValue;
  }
  if (!Object.keys(changes).length) {
    return res.json({ message: "No changes to save", listing: (await hydrateListings([listing], { includePrivate: true }))[0] });
  }

  // Listings with paid orders must keep their core sale terms stable.
  const paidOrders = await db.collection("orders").countDocuments({ listingId: id, paymentStatus: "paid" });
  if (paidOrders > 0) {
    const locked = ["title", "categoryId", "condition", "price"].filter((key) => changes[key] !== undefined);
    if (locked.length) {
      throw new HttpError(409, `This listing has paid orders, so ${locked.join(", ")} can no longer be changed`);
    }
  }

  const now = new Date();
  const update = { ...changes, updatedAt: now };
  let resubmitted = false;
  if (["approved", "rejected", "pending"].includes(listing.status) && listing.status !== "pending") {
    update.status = "pending";
    update.rejectionReason = "";
    update.moderationNote = "";
    update.isFeatured = false;
    resubmitted = true;
  }
  if (resubmitted || listing.status === "pending") {
    // Pending listings remain hidden until an admin approves the latest content.
    update.updatedAt = now;
  }

  const updated = await db.collection("listings").findOneAndUpdate({ _id: id }, { $set: update }, { returnDocument: "after" });

  if (resubmitted) {
    await notifyAdmins({
      type: "listing_submitted",
      title: "Listing edited — needs re-approval",
      message: `${req.user.businessName || req.user.name} updated "${updated.title}". It is pending review again.`,
      link: "/dashboard/admin/listings",
      metadata: { listingId: id.toString() },
    });
  }

  res.json({
    message: resubmitted
      ? "Changes saved. The listing is pending admin review before it appears publicly again."
      : "Listing updated",
    listing: (await hydrateListings([updated], { includePrivate: true }))[0],
  });
}

export async function setListingAvailability(req, res) {
  const id = toObjectId(req.params.id, "listing ID");
  const { isActive } = availabilitySchema.parse(req.body || {});
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: id, sellerId: req.user._id });
  if (!listing) throw new HttpError(404, "Listing not found");
  if (listing.status !== "approved") throw new HttpError(409, "Only approved listings can be paused or resumed");

  const updated = await db.collection("listings").findOneAndUpdate(
    { _id: id },
    { $set: { isActive, updatedAt: new Date() } },
    { returnDocument: "after" }
  );
  res.json({
    message: isActive ? "Listing is live again" : "Listing paused and hidden from buyers",
    listing: (await hydrateListings([updated], { includePrivate: true }))[0],
  });
}

export async function deleteListing(req, res) {
  const id = toObjectId(req.params.id, "listing ID");
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: id, sellerId: req.user._id });
  if (!listing) throw new HttpError(404, "Listing not found");

  const activePaidOrders = await db.collection("orders").countDocuments({
    listingId: id,
    paymentStatus: "paid",
    status: { $in: ["confirmed", "shipped"] },
  });
  if (activePaidOrders > 0) {
    throw new HttpError(409, "This listing has orders waiting to be shipped or delivered. Complete them before deleting it.");
  }

  // Cancel any unpaid checkouts pointing at this listing.
  const pendingOrders = await db.collection("orders").find({ listingId: id, status: "pending", paymentStatus: "unpaid" }).toArray();
  for (const order of pendingOrders) {
    await expireOrderSession(order);
    await db.collection("orders").updateOne(
      { _id: order._id, status: "pending", paymentStatus: "unpaid" },
      { $set: { status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() } }
    );
    await db.collection("payments").updateOne(
      { orderId: order._id },
      { $set: { status: "failed", "gatewayResponse.cancelledBySeller": true, updatedAt: new Date() } }
    );
  }

  // Orders keep their listingSnapshot; remove only the live listing and wishlist links.
  await Promise.all([
    db.collection("listings").deleteOne({ _id: id }),
    db.collection("users").updateMany({ wishlist: id }, { $pull: { wishlist: id } }),
  ]);

  res.json({ message: "Listing deleted. Completed order history is unchanged." });
}

/* ----------------------------------- Sales ----------------------------------- */

export async function listSellerOrders(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 10, 30);
  const db = getDB();
  const filter = { sellerId: req.user._id };
  if (req.query.status && ORDER_STATUSES.includes(req.query.status)) filter.status = req.query.status;
  if (req.query.paymentStatus && PAYMENT_STATUSES.includes(req.query.paymentStatus)) filter.paymentStatus = req.query.paymentStatus;

  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const buyerMatches = await db.collection("users").find({ $or: [{ name: regex }, { email: regex }] }, { projection: { _id: 1 } }).limit(100).toArray();
    const or = [{ "listingSnapshot.title": regex }, { buyerId: { $in: buyerMatches.map((u) => u._id) } }];
    if (/^[0-9a-fA-F]{24}$/.test(search)) or.push({ _id: new ObjectId(search) });
    filter.$or = or;
  }

  const [orders, total] = await Promise.all([
    db.collection("orders").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("orders").countDocuments(filter),
  ]);
  res.json({ items: await hydrateOrders(orders), pagination: paginationMeta(total, page, limit) });
}

export async function updateSellerOrderStatus(req, res) {
  const id = toObjectId(req.params.id, "order ID");
  const { status } = orderStatusSchema.parse(req.body || {});
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: id });
  if (!order) throw new HttpError(404, "Order not found");
  if (!order.sellerId.equals(req.user._id)) throw new HttpError(403, "This order belongs to another seller");
  if (order.paymentStatus !== "paid") throw new HttpError(400, "Only paid orders can be fulfilled");

  const expected = status === "shipped" ? "confirmed" : "shipped";
  if (order.status !== expected) {
    throw new HttpError(409, status === "shipped" ? "Only confirmed orders can be marked as shipped" : "Mark the order as shipped before marking it delivered");
  }

  const now = new Date();
  const update = { status, updatedAt: now, ...(status === "shipped" ? { shippedAt: now } : { deliveredAt: now }) };
  const updated = await db.collection("orders").findOneAndUpdate(
    { _id: id, status: expected, paymentStatus: "paid" },
    { $set: update },
    { returnDocument: "after" }
  );
  if (!updated) throw new HttpError(409, "Order status changed. Please refresh and try again.");

  const title = order.listingSnapshot?.title || "your item";
  await notify({
    userId: order.buyerId,
    type: status === "shipped" ? "order_shipped" : "order_delivered",
    title: status === "shipped" ? "Your order has been shipped" : "Order marked as delivered",
    message:
      status === "shipped"
        ? `"${title}" is on its way. Confirm delivery from your order page once you receive it.`
        : `The seller marked "${title}" as delivered. Please confirm delivery in your order page.`,
    link: `/dashboard/user/orders/${order._id}`,
    metadata: { orderId: order._id.toString() },
  });

  res.json({
    message: status === "shipped" ? "Order marked as shipped" : "Order marked as delivered",
    order: (await hydrateOrders([updated]))[0],
  });
}

export async function listSellerPayments(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 10, 30);
  const db = getDB();
  const filter = { sellerId: req.user._id };
  const [payments, total] = await Promise.all([
    db.collection("payments").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("payments").countDocuments(filter),
  ]);
  const orderIds = payments.map((p) => p.orderId);
  const orders = orderIds.length ? await db.collection("orders").find({ _id: { $in: orderIds } }).toArray() : [];
  const buyerIds = [...new Set(orders.map((o) => o.buyerId?.toString()).filter(Boolean))];
  const buyers = buyerIds.length ? await db.collection("users").find({ _id: { $in: buyerIds.map((id) => new ObjectId(id)) } }, { projection: { name: 1 } }).toArray() : [];
  const orderMap = new Map(orders.map((o) => [o._id.toString(), o]));
  const buyerMap = new Map(buyers.map((b) => [b._id.toString(), b]));

  res.json({
    items: payments.map((payment) => {
      const order = orderMap.get(payment.orderId.toString());
      return {
        ...formatPayment(payment),
        order: order
          ? {
              orderNumber: `BCH-${order._id.toString().slice(-6).toUpperCase()}`,
              listingTitle: order.listingSnapshot?.title || "Listing",
              orderStatus: order.status,
              buyerName: buyerMap.get(order.buyerId?.toString())?.name || "Buyer",
              createdAt: order.createdAt,
            }
          : null,
      };
    }),
    pagination: paginationMeta(total, page, limit),
  });
}

/* --------------------------------- Analytics --------------------------------- */

function lastTwelveMonths() {
  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push({ key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`, label: date.toLocaleString("en-US", { month: "short", timeZone: "UTC" }) });
  }
  return months;
}

export async function getSellerAnalytics(req, res) {
  const db = getDB();
  const sellerId = req.user._id;
  const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 11, 1));

  const [listingFacets, salesFacets, monthly, topListings, recentOrders] = await Promise.all([
    db.collection("listings").aggregate([
      { $match: { sellerId } },
      {
        $facet: {
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          active: [{ $match: { status: "approved", isActive: true } }, { $count: "count" }],
          paused: [{ $match: { status: "approved", isActive: false } }, { $count: "count" }],
          views: [{ $group: { _id: null, total: { $sum: "$views" } } }],
        },
      },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: { sellerId, paymentStatus: "paid" } },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                revenue: { $sum: "$amount" },
                pendingShipments: { $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] } },
                shipped: { $sum: { $cond: [{ $eq: ["$status", "shipped"] }, 1, 0] } },
                delivered: { $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] } },
              },
            },
          ],
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        },
      },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: { sellerId, paymentStatus: "paid", paidAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: { $ifNull: ["$paidAt", "$createdAt"] } } },
          revenue: { $sum: "$amount" },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: { sellerId, paymentStatus: "paid" } },
      { $group: { _id: "$listingId", revenue: { $sum: "$amount" }, orders: { $sum: 1 }, title: { $first: "$listingSnapshot.title" } } },
      { $sort: { revenue: -1 } },
      { $limit: 5 },
      { $project: { _id: 0, listingId: "$_id", revenue: 1, orders: 1, title: 1 } },
    ]).toArray(),
    db.collection("orders").find({ sellerId }).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);

  const listingData = listingFacets[0] || {};
  const statusCounts = Object.fromEntries((listingData.byStatus || []).map((s) => [s._id, s.count]));
  const sales = salesFacets[0]?.summary?.[0] || { totalOrders: 0, revenue: 0, pendingShipments: 0, shipped: 0, delivered: 0 };
  const monthlyMap = new Map(monthly.map((m) => [m._id, m]));
  const months = lastTwelveMonths().map((m) => ({
    month: m.label,
    key: m.key,
    revenue: roundMoney(monthlyMap.get(m.key)?.revenue || 0),
    orders: monthlyMap.get(m.key)?.orders || 0,
  }));

  res.json({
    stats: {
      totalListings: (listingData.byStatus || []).reduce((sum, s) => sum + s.count, 0),
      activeListings: listingData.active?.[0]?.count || 0,
      pausedListings: listingData.paused?.[0]?.count || 0,
      pendingListings: statusCounts.pending || 0,
      rejectedListings: statusCounts.rejected || 0,
      soldListings: statusCounts.sold || 0,
      totalViews: listingData.views?.[0]?.total || 0,
      totalOrders: sales.totalOrders,
      totalRevenue: roundMoney(sales.revenue),
      pendingShipments: sales.pendingShipments,
      shippedOrders: sales.shipped,
      deliveredOrders: sales.delivered,
    },
    listingStatusDistribution: Object.entries(statusCounts).map(([status, count]) => ({ status, count })),
    orderStatusDistribution: (salesFacets[0]?.byStatus || []).map((s) => ({ status: s._id, count: s.count })),
    monthlyRevenue: months,
    topListings: topListings.map((item) => ({ ...item, revenue: roundMoney(item.revenue) })),
    recentOrders: await hydrateOrders(recentOrders),
  });
}
