import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { HttpError, paginationMeta, parsePagination, toObjectId } from "../../utils/helpers.js";
import { notify } from "../../utils/notify.js";

export async function listAllReviews(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 15, 50);
  const db = getDB();
  const filter = {};
  if (req.query.rating && /^[1-5]$/.test(req.query.rating)) filter.rating = Number(req.query.rating);

  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const [users, listings] = await Promise.all([
      db.collection("users").find({ $or: [{ name: regex }, { email: regex }] }, { projection: { _id: 1 } }).limit(200).toArray(),
      db.collection("listings").find({ title: regex }, { projection: { _id: 1 } }).limit(200).toArray(),
    ]);
    filter.$or = [
      { comment: regex },
      { listingTitle: regex },
      { reviewerId: { $in: users.map((u) => u._id) } },
      { sellerId: { $in: users.map((u) => u._id) } },
      { listingId: { $in: listings.map((l) => l._id) } },
    ];
  }

  const [reviews, total] = await Promise.all([
    db.collection("reviews").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("reviews").countDocuments(filter),
  ]);

  const userIds = [...new Set(reviews.flatMap((r) => [r.reviewerId?.toString(), r.sellerId?.toString()]).filter(Boolean))];
  const users = userIds.length ? await db.collection("users").find({ _id: { $in: userIds.map((id) => new ObjectId(id)) } }, { projection: { name: 1, email: 1, businessName: 1 } }).toArray() : [];
  const userMap = new Map(users.map((u) => [u._id.toString(), u]));

  res.json({
    items: reviews.map((review) => {
      const reviewer = userMap.get(review.reviewerId?.toString());
      const seller = userMap.get(review.sellerId?.toString());
      return {
        id: review._id.toString(),
        orderId: review.orderId?.toString(),
        listingId: review.listingId?.toString(),
        listingTitle: review.listingTitle || "Listing",
        rating: review.rating,
        comment: review.comment,
        createdAt: review.createdAt,
        reviewer: reviewer ? { id: reviewer._id.toString(), name: reviewer.name, email: reviewer.email } : null,
        seller: seller ? { id: seller._id.toString(), name: seller.businessName || seller.name, email: seller.email } : null,
      };
    }),
    pagination: paginationMeta(total, page, limit),
  });
}

export async function deleteReview(req, res) {
  const id = toObjectId(req.params.id, "review ID");
  const db = getDB();
  const review = await db.collection("reviews").findOne({ _id: id });
  if (!review) throw new HttpError(404, "Review not found");
  await db.collection("reviews").deleteOne({ _id: id });

  await notify({
    userId: review.sellerId,
    type: "review_removed",
    title: "A review was removed",
    message: `An administrator removed a review for "${review.listingTitle || "your listing"}" after moderation.`,
    link: "/dashboard/seller",
    metadata: { reviewId: id.toString() },
  });

  res.json({ message: "Review removed" });
}
