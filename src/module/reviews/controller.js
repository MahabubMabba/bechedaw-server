import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDB } from "../../config/db.js";
import { HttpError, toObjectId } from "../../utils/helpers.js";
import { notify } from "../../utils/notify.js";
import { formatReview } from "../orders/helpers.js";

const reviewSchema = z.object({
  orderId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid order ID"),
  rating: z.coerce.number().int("Rating must be a whole number").min(1, "Choose a rating from 1 to 5").max(5, "Rating cannot exceed 5"),
  comment: z.string().trim().min(5, "Write at least 5 characters").max(1000, "Review is too long"),
});

/** Public: latest high-rated reviews for the homepage testimonials section. */
export async function getFeaturedReviews(req, res) {
  const reviews = await getDB()
    .collection("reviews")
    .aggregate([
      { $match: { rating: { $gte: 4 } } },
      { $sort: { createdAt: -1 } },
      { $limit: 6 },
      { $lookup: { from: "users", localField: "reviewerId", foreignField: "_id", as: "reviewer" } },
      { $unwind: { path: "$reviewer", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          id: { $toString: "$_id" },
          rating: 1,
          comment: 1,
          listingTitle: 1,
          createdAt: 1,
          reviewerName: "$reviewer.name",
          reviewerImage: "$reviewer.image",
        },
      },
    ])
    .toArray();
  res.json({ reviews });
}

export async function listMyReviews(req, res) {
  const db = getDB();
  const reviews = await db.collection("reviews").find({ reviewerId: req.user._id }).sort({ createdAt: -1 }).toArray();
  const listingIds = reviews.map((review) => review.listingId).filter(Boolean);
  const listings = listingIds.length ? await db.collection("listings").find({ _id: { $in: listingIds } }).toArray() : [];
  const listingMap = new Map(listings.map((listing) => [listing._id.toString(), listing]));

  res.json({
    items: reviews.map((review) => {
      const listing = listingMap.get(review.listingId?.toString());
      return {
        ...formatReview(review),
        listingTitle: review.listingTitle || listing?.title || "Listing",
        listingImage: listing?.images?.[0] || "",
      };
    }),
  });
}

export async function createReview(req, res) {
  const data = reviewSchema.parse(req.body || {});
  const db = getDB();
  const orderId = new ObjectId(data.orderId);
  const order = await db.collection("orders").findOne({ _id: orderId });
  if (!order) throw new HttpError(404, "Order not found");
  if (!order.buyerId.equals(req.user._id)) throw new HttpError(403, "You can only review your own orders");
  if (order.status !== "delivered" || order.paymentStatus !== "paid") {
    throw new HttpError(400, "Only delivered, paid orders can be reviewed");
  }

  const existing = await db.collection("reviews").findOne({ orderId });
  if (existing) throw new HttpError(409, "You have already reviewed this order");

  const now = new Date();
  const review = {
    orderId,
    reviewerId: req.user._id,
    sellerId: order.sellerId,
    listingId: order.listingId,
    listingTitle: order.listingSnapshot?.title || "",
    rating: data.rating,
    comment: data.comment,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await db.collection("reviews").insertOne(review);
    review._id = result.insertedId;
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "You have already reviewed this order");
    throw error;
  }

  await notify({
    userId: order.sellerId,
    type: "review_received",
    title: `New ${data.rating}-star review`,
    message: `${req.user.name} left a review for "${review.listingTitle}".`,
    link: "/dashboard/seller",
    metadata: { reviewId: review._id.toString(), orderId: orderId.toString() },
  });

  res.status(201).json({ message: "Thank you for your review", review: formatReview(review) });
}
