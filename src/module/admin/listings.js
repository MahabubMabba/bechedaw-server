import { z } from "zod";
import { getDB } from "../../config/db.js";
import { getStripe, isStripeConfigured } from "../../config/stripe.js";
import { HttpError, paginationMeta, parsePagination, toObjectId } from "../../utils/helpers.js";
import { notify } from "../../utils/notify.js";
import { hydrateListings, SORT_OPTIONS } from "../listings/model.js";

const moderateSchema = z.object({
  action: z.enum(["approve", "reject"], { message: "Action must be approve or reject" }),
  reason: z.string().trim().max(400, "Reason is too long").optional().default(""),
});
const featureSchema = z.object({ isFeatured: z.boolean({ message: "isFeatured must be true or false" }) });
const removeSchema = z.object({ reason: z.string().trim().max(300).optional().default("") });

export async function listAllListings(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 12, 50);
  const db = getDB();
  const filter = {};
  if (req.query.status && ["pending", "approved", "rejected", "sold"].includes(req.query.status)) filter.status = req.query.status;
  if (req.query.featured === "true") filter.isFeatured = true;
  if (req.query.category && /^[0-9a-fA-F]{24}$/.test(req.query.category)) filter.categoryId = toObjectId(req.query.category, "category ID");

  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const sellers = await db
      .collection("users")
      .find({ $or: [{ name: regex }, { email: regex }, { businessName: regex }] }, { projection: { _id: 1 } })
      .limit(200)
      .toArray();
    filter.$or = [{ title: regex }, { location: regex }, { sellerId: { $in: sellers.map((s) => s._id) } }];
  }

  const sort = SORT_OPTIONS[req.query.sort] || { createdAt: -1 };
  const [docs, total] = await Promise.all([
    db.collection("listings").find(filter).sort(sort).skip(skip).limit(limit).toArray(),
    db.collection("listings").countDocuments(filter),
  ]);

  res.json({ items: await hydrateListings(docs, { includePrivate: true }), pagination: paginationMeta(total, page, limit) });
}

export async function moderateListing(req, res) {
  const id = toObjectId(req.params.id, "listing ID");
  const { action, reason } = moderateSchema.parse(req.body || {});
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: id });
  if (!listing) throw new HttpError(404, "Listing not found");
  if (listing.status === "sold") throw new HttpError(409, "Sold listings cannot be moderated");
  if (action === "reject" && reason.length < 3) throw new HttpError(400, "Add a short reason so the seller knows what to fix");

  const now = new Date();
  const update =
    action === "approve"
      ? {
          status: "approved",
          isActive: true,
          rejectionReason: "",
          moderationNote: reason,
          moderatedBy: req.user._id,
          moderatedAt: now,
          updatedAt: now,
        }
      : {
          status: "rejected",
          isActive: false,
          isFeatured: false,
          rejectionReason: reason,
          moderationNote: reason,
          moderatedBy: req.user._id,
          moderatedAt: now,
          updatedAt: now,
        };

  const updated = await db.collection("listings").findOneAndUpdate({ _id: id, status: { $ne: "sold" } }, { $set: update }, { returnDocument: "after" });
  if (!updated) throw new HttpError(409, "Listing status changed. Please refresh.");

  await notify({
    userId: listing.sellerId,
    type: action === "approve" ? "listing_approved" : "listing_rejected",
    title: action === "approve" ? "Listing approved" : "Listing needs changes",
    message:
      action === "approve"
        ? `"${listing.title}" is now live on Bechedaw.com.`
        : `"${listing.title}" was not approved. Reason: ${reason}`,
    link: action === "approve" ? `/listings/${id}` : `/dashboard/seller/listings/${id}/edit`,
    metadata: { listingId: id.toString() },
  });

  res.json({
    message: action === "approve" ? "Listing approved and published" : "Listing rejected",
    listing: (await hydrateListings([updated], { includePrivate: true }))[0],
  });
}

export async function featureListing(req, res) {
  const id = toObjectId(req.params.id, "listing ID");
  const { isFeatured } = featureSchema.parse(req.body || {});
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: id });
  if (!listing) throw new HttpError(404, "Listing not found");
  if (isFeatured && (listing.status !== "approved" || !listing.isActive)) {
    throw new HttpError(409, "Only live, approved listings can be featured");
  }

  const updated = await db.collection("listings").findOneAndUpdate(
    { _id: id },
    { $set: { isFeatured, featuredAt: isFeatured ? new Date() : null, updatedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (isFeatured) {
    await notify({
      userId: listing.sellerId,
      type: "listing_featured",
      title: "Your listing is now featured",
      message: `"${listing.title}" was chosen as a featured listing and gets extra visibility on the homepage.`,
      link: `/listings/${id}`,
      metadata: { listingId: id.toString() },
    });
  }

  res.json({
    message: isFeatured ? "Listing featured on the homepage" : "Listing removed from featured",
    listing: (await hydrateListings([updated], { includePrivate: true }))[0],
  });
}

export async function adminDeleteListing(req, res) {
  const id = toObjectId(req.params.id, "listing ID");
  const { reason } = removeSchema.parse(req.body || {});
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: id });
  if (!listing) throw new HttpError(404, "Listing not found");

  const activePaidOrders = await db.collection("orders").countDocuments({
    listingId: id,
    paymentStatus: "paid",
    status: { $in: ["confirmed", "shipped"] },
  });
  if (activePaidOrders > 0) {
    throw new HttpError(409, "This listing has paid orders awaiting fulfilment. Resolve or refund them first.");
  }

  const pendingOrders = await db.collection("orders").find({ listingId: id, status: "pending", paymentStatus: "unpaid" }).toArray();
  if (pendingOrders.length && isStripeConfigured()) {
    const stripe = getStripe();
    for (const order of pendingOrders) {
      if (!order.stripeSessionId) continue;
      try {
        const session = await stripe.checkout.sessions.retrieve(order.stripeSessionId);
        if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
      } catch (error) {
        console.warn("Could not expire Checkout Session:", error.message);
      }
    }
  }
  if (pendingOrders.length) {
    const now = new Date();
    await db.collection("orders").updateMany(
      { _id: { $in: pendingOrders.map((o) => o._id) }, status: "pending", paymentStatus: "unpaid" },
      { $set: { status: "cancelled", cancelledAt: now, updatedAt: now } }
    );
    await db.collection("payments").updateMany(
      { orderId: { $in: pendingOrders.map((o) => o._id) } },
      { $set: { status: "failed", "gatewayResponse.cancelledByAdmin": true, updatedAt: now } }
    );
  }

  await Promise.all([
    db.collection("listings").deleteOne({ _id: id }),
    db.collection("users").updateMany({ wishlist: id }, { $pull: { wishlist: id } }),
  ]);

  await notify({
    userId: listing.sellerId,
    type: "listing_removed",
    title: "Listing removed by admin",
    message: `"${listing.title}" was removed from Bechedaw.com.${reason ? ` Reason: ${reason}` : ""} Completed orders are unaffected.`,
    link: "/dashboard/seller/listings",
    metadata: { listingId: id.toString() },
  });

  res.json({ message: "Listing removed from the marketplace" });
}
