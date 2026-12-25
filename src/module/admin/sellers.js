import { z } from "zod";
import { getDB } from "../../config/db.js";
import { HttpError, paginationMeta, parsePagination, publicUser, roundMoney, toObjectId } from "../../utils/helpers.js";
import { notify } from "../../utils/notify.js";
import { hydrateListings } from "../listings/model.js";
import { hydrateOrders } from "../orders/helpers.js";
import { formatApplication } from "../sellerApplications/controller.js";

const reviewSchema = z.object({
  action: z.enum(["approve", "reject"], { message: "Action must be approve or reject" }),
  note: z.string().trim().max(500, "Note is too long").optional().default(""),
});

export async function listSellers(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 15, 50);
  const match = { role: "seller" };
  if (req.query.status && ["pending", "approved", "rejected"].includes(req.query.status)) match.sellerStatus = req.query.status;
  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    match.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
  }

  const rows = await getDB()
    .collection("users")
    .aggregate([
      { $match: match },
      {
        $lookup: {
          from: "listings",
          let: { sellerId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$sellerId", "$$sellerId"] } } },
            {
              $group: {
                _id: null,
                listings: { $sum: 1 },
                activeListings: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "approved"] }, { $eq: ["$isActive", true] }] }, 1, 0] } },
              },
            },
          ],
          as: "listingStats",
        },
      },
      {
        $lookup: {
          from: "orders",
          let: { sellerId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$sellerId", "$$sellerId"] }, paymentStatus: "paid" } },
            { $group: { _id: null, sales: { $sum: 1 }, revenue: { $sum: "$amount" } } },
          ],
          as: "salesStats",
        },
      },
      {
        $addFields: {
          listingCount: { $ifNull: [{ $arrayElemAt: ["$listingStats.listings", 0] }, 0] },
          activeListingCount: { $ifNull: [{ $arrayElemAt: ["$listingStats.activeListings", 0] }, 0] },
          salesCount: { $ifNull: [{ $arrayElemAt: ["$salesStats.sales", 0] }, 0] },
          revenue: { $ifNull: [{ $arrayElemAt: ["$salesStats.revenue", 0] }, 0] },
        },
      },
      { $sort: { createdAt: -1 } },
      { $skip: skip },
      { $limit: limit },
      { $project: { listingStats: 0, salesStats: 0, wishlist: 0, banReason: 0 } },
    ])
    .toArray();

  const total = await getDB().collection("users").countDocuments(match);
  res.json({
    items: rows.map((row) => ({
      ...publicUser(row),
      listingCount: row.listingCount,
      activeListingCount: row.activeListingCount,
      salesCount: row.salesCount,
      revenue: roundMoney(row.revenue),
    })),
    pagination: paginationMeta(total, page, limit),
  });
}

export async function getSellerDetail(req, res) {
  const id = toObjectId(req.params.id, "seller ID");
  const db = getDB();
  const seller = await db.collection("users").findOne({ _id: id });
  if (!seller) throw new HttpError(404, "Seller not found");

  const [listings, orders, applications, salesStats] = await Promise.all([
    db.collection("listings").find({ sellerId: id }).sort({ createdAt: -1 }).limit(30).toArray(),
    db.collection("orders").find({ sellerId: id }).sort({ createdAt: -1 }).limit(10).toArray(),
    db.collection("sellerApplications").find({ userId: id }).sort({ createdAt: -1 }).limit(5).toArray(),
    db.collection("orders").aggregate([
      { $match: { sellerId: id, paymentStatus: "paid" } },
      { $group: { _id: null, sales: { $sum: 1 }, revenue: { $sum: "$amount" } } },
    ]).toArray(),
  ]);

  res.json({
    seller: publicUser(seller),
    stats: {
      listings: listings.length,
      sales: salesStats[0]?.sales || 0,
      revenue: roundMoney(salesStats[0]?.revenue || 0),
    },
    listings: await hydrateListings(listings, { includePrivate: true }),
    recentSales: await hydrateOrders(orders),
    applications: applications.map(formatApplication),
  });
}

export async function listSellerApplications(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 15, 50);
  const match = {};
  if (req.query.status && ["pending", "approved", "rejected"].includes(req.query.status)) match.status = req.query.status;

  const db = getDB();
  const [rows, total] = await Promise.all([
    db
      .collection("sellerApplications")
      .aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        { $skip: skip },
        { $limit: limit },
        { $lookup: { from: "users", localField: "userId", foreignField: "_id", as: "user" } },
        { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            userId: 1,
            origin: 1,
            businessName: 1,
            businessDescription: 1,
            nidOrDocument: 1,
            status: 1,
            reviewNote: 1,
            reviewedBy: 1,
            reviewedAt: 1,
            createdAt: 1,
            updatedAt: 1,
            user: { id: "$user._id", name: "$user.name", email: "$user.email", role: "$user.role", sellerStatus: "$user.sellerStatus", profileImage: "$user.image", isBanned: "$user.isBanned", createdAt: "$user.createdAt" },
          },
        },
      ])
      .toArray(),
    db.collection("sellerApplications").countDocuments(match),
  ]);

  res.json({
    items: rows.map((row) => ({
      ...formatApplication(row),
      user: row.user || null,
    })),
    pagination: paginationMeta(total, page, limit),
  });
}

export async function reviewSellerApplication(req, res) {
  const id = toObjectId(req.params.id, "application ID");
  const { action, note } = reviewSchema.parse(req.body || {});
  const db = getDB();
  const application = await db.collection("sellerApplications").findOne({ _id: id });
  if (!application) throw new HttpError(404, "Application not found");
  if (application.status !== "pending") throw new HttpError(409, "This application has already been reviewed");

  const now = new Date();
  const nextStatus = action === "approve" ? "approved" : "rejected";
  const claim = await db.collection("sellerApplications").findOneAndUpdate(
    { _id: id, status: "pending" },
    {
      $set: {
        status: nextStatus,
        reviewNote: note,
        reviewedBy: req.user._id,
        reviewedAt: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" }
  );
  if (!claim) throw new HttpError(409, "This application has already been reviewed");

  const applicant = await db.collection("users").findOne({ _id: application.userId });
  if (!applicant) throw new HttpError(404, "Applicant account not found");

  if (action === "approve") {
    await db.collection("users").updateOne(
      { _id: applicant._id },
      {
        $set: {
          role: "seller",
          sellerStatus: "approved",
          businessName: application.businessName,
          businessDescription: application.businessDescription,
          updatedAt: now,
        },
      }
    );
    await notify({
      userId: applicant._id,
      type: "seller_application_approved",
      title: "Seller application approved",
      message: "You are now a verified seller. Open your seller dashboard to create your first listing.",
      link: "/dashboard/seller",
      metadata: { applicationId: id.toString() },
    });
  } else {
    // Existing buyers stay buyers; rejected seller sign-ups keep a rejected status.
    const update =
      application.origin === "upgrade"
        ? { role: "user", sellerStatus: null, updatedAt: now }
        : { role: "seller", sellerStatus: "rejected", updatedAt: now };
    await db.collection("users").updateOne({ _id: applicant._id }, { $set: update });
    await notify({
      userId: applicant._id,
      type: "seller_application_rejected",
      title: "Seller application not approved",
      message: `Your seller application was not approved.${note ? ` Reviewer note: ${note}` : " You can update your details and apply again."}`,
      link: application.origin === "upgrade" ? "/dashboard/user/become-seller" : "/dashboard/seller",
      metadata: { applicationId: id.toString() },
    });
  }

  res.json({
    message: action === "approve" ? "Application approved — the user is now a seller" : "Application rejected",
    application: formatApplication(claim),
  });
}
