import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import {
  HttpError,
  escapeRegex,
  isValidObjectId,
  paginationMeta,
  parseNumber,
  parsePagination,
  publicSeller,
} from "../../utils/helpers.js";

export const CONDITIONS = ["new", "like-new", "used", "refurbished"];
export const SORT_OPTIONS = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { price: 1, createdAt: -1 },
  price_desc: { price: -1, createdAt: -1 },
  popular: { views: -1, createdAt: -1 },
};

/** Shape a listing document for API responses. */
export function formatListing(listing, { category, seller, includePrivate = false } = {}) {
  if (!listing) return null;
  const formatted = {
    id: listing._id.toString(),
    title: listing.title,
    description: listing.description,
    price: listing.price,
    categoryId: listing.categoryId?.toString?.() || null,
    category: category ? { id: category._id.toString(), name: category.name } : null,
    condition: listing.condition,
    location: listing.location,
    images: Array.isArray(listing.images) ? listing.images : [],
    sellerId: listing.sellerId?.toString?.() || null,
    seller: seller ? publicSeller(seller) : null,
    status: listing.status,
    isActive: Boolean(listing.isActive),
    isFeatured: Boolean(listing.isFeatured),
    views: listing.views || 0,
    createdAt: listing.createdAt,
    updatedAt: listing.updatedAt,
  };
  if (includePrivate) {
    formatted.rejectionReason = listing.rejectionReason || "";
    formatted.moderationNote = listing.moderationNote || "";
  }
  return formatted;
}

/** Attach category and seller documents to a list of listing documents. */
export async function hydrateListings(listings, { includePrivate = false } = {}) {
  if (!listings.length) return [];
  const db = getDB();
  const categoryIds = [...new Map(listings.map((l) => [l.categoryId?.toString(), l.categoryId])).values()].filter(Boolean);
  const sellerIds = [...new Map(listings.map((l) => [l.sellerId?.toString(), l.sellerId])).values()].filter(Boolean);

  const [categories, sellers] = await Promise.all([
    categoryIds.length ? db.collection("categories").find({ _id: { $in: categoryIds } }).toArray() : [],
    sellerIds.length ? db.collection("users").find({ _id: { $in: sellerIds } }).toArray() : [],
  ]);
  const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));
  const sellerMap = new Map(sellers.map((s) => [s._id.toString(), s]));

  return listings.map((listing) =>
    formatListing(listing, {
      category: categoryMap.get(listing.categoryId?.toString()),
      seller: sellerMap.get(listing.sellerId?.toString()),
      includePrivate,
    })
  );
}

/**
 * Build the MongoDB filter for the public browse/search API.
 * Every search, filter and sort runs in MongoDB, never in the browser.
 */
export function buildPublicFilter(query) {
  const filter = { status: "approved", isActive: true };

  if (query.search && String(query.search).trim()) {
    const regex = new RegExp(escapeRegex(String(query.search).trim().slice(0, 100)), "i");
    filter.$or = [{ title: regex }, { description: regex }, { location: regex }];
  }
  if (query.category) {
    if (!isValidObjectId(query.category)) throw new HttpError(400, "Invalid category filter");
    filter.categoryId = new ObjectId(query.category);
  }
  if (query.condition) {
    if (!CONDITIONS.includes(query.condition)) throw new HttpError(400, "Invalid condition filter");
    filter.condition = query.condition;
  }
  if (query.location && String(query.location).trim()) {
    filter.location = new RegExp(escapeRegex(String(query.location).trim().slice(0, 60)), "i");
  }

  const minPrice = parseNumber(query.minPrice);
  const maxPrice = parseNumber(query.maxPrice);
  if (minPrice !== null || maxPrice !== null) {
    filter.price = {};
    if (minPrice !== null && minPrice >= 0) filter.price.$gte = minPrice;
    if (maxPrice !== null && maxPrice >= 0) filter.price.$lte = maxPrice;
  }
  if (query.featured === "true") filter.isFeatured = true;

  return filter;
}

export async function getPublicListings(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 12, 48);
  const sort = SORT_OPTIONS[req.query.sort] || SORT_OPTIONS.newest;
  const filter = buildPublicFilter(req.query);

  const db = getDB();
  const [docs, total] = await Promise.all([
    db.collection("listings").find(filter).sort(sort).skip(skip).limit(limit).toArray(),
    db.collection("listings").countDocuments(filter),
  ]);
  const items = await hydrateListings(docs);
  res.json({ items, pagination: paginationMeta(total, page, limit) });
}

export async function getPublicListing(req, res) {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new HttpError(400, "Invalid listing ID");
  const db = getDB();
  const listingId = new ObjectId(id);
  let listing = await db.collection("listings").findOne({ _id: listingId });
  if (!listing) throw new HttpError(404, "Listing not found");

  const isOwner = req.user && req.user.id === listing.sellerId.toString();
  const isAdmin = req.user && req.user.role === "admin";
  const isPublic = listing.status === "approved" && listing.isActive;
  if (!isPublic && !isOwner && !isAdmin) {
    throw new HttpError(404, "Listing not found");
  }

  if (isPublic && !isOwner && !isAdmin) {
    listing = await db
      .collection("listings")
      .findOneAndUpdate({ _id: listingId }, { $inc: { views: 1 } }, { returnDocument: "after" });
  }

  const [category, seller] = await Promise.all([
    db.collection("categories").findOne({ _id: listing.categoryId }),
    db.collection("users").findOne({ _id: listing.sellerId }),
  ]);

  const [reviewStats, completedSales, activeListings] = seller
    ? await Promise.all([
        db
          .collection("reviews")
          .aggregate([
            { $match: { sellerId: seller._id } },
            { $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } },
          ])
          .toArray(),
        db.collection("orders").countDocuments({ sellerId: seller._id, status: "delivered", paymentStatus: "paid" }),
        db.collection("listings").countDocuments({ sellerId: seller._id, status: "approved", isActive: true }),
      ])
    : [[], 0, 0];

  const stats = reviewStats[0] || { average: 0, count: 0 };
  res.json({
    listing: formatListing(listing, { category, seller, includePrivate: isOwner || isAdmin }),
    sellerStats: {
      averageRating: stats.count ? Math.round(stats.average * 10) / 10 : 0,
      reviewCount: stats.count || 0,
      completedSales,
      activeListings,
    },
  });
}
