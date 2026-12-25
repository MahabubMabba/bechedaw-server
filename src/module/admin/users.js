import { z } from "zod";
import { getDB } from "../../config/db.js";
import { HttpError, paginationMeta, parsePagination, publicUser, roundMoney, toObjectId } from "../../utils/helpers.js";
import { notify } from "../../utils/notify.js";
import { hydrateOrders } from "../orders/helpers.js";
import { formatApplication } from "../sellerApplications/controller.js";

const banSchema = z.object({
  isBanned: z.boolean({ message: "isBanned must be true or false" }),
  reason: z.string().trim().max(300).optional().default(""),
});

export async function listUsers(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 15, 50);
  const match = {};
  if (req.query.role && ["admin", "user", "seller"].includes(req.query.role)) match.role = req.query.role;
  if (req.query.status === "banned") match.isBanned = true;
  if (req.query.status === "active") match.isBanned = { $ne: true };
  if (req.query.sellerStatus && ["pending", "approved", "rejected"].includes(req.query.sellerStatus)) match.sellerStatus = req.query.sellerStatus;
  const search = String(req.query.search || "").trim().slice(0, 100);
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    match.$or = [{ name: regex }, { email: regex }];
  }

  const rows = await getDB()
    .collection("users")
    .aggregate([
      { $match: match },
      { $sort: { createdAt: -1 } },
      { $skip: skip },
      { $limit: limit },
      {
        $lookup: {
          from: "orders",
          let: { userId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$buyerId", "$$userId"] } } },
            {
              $group: {
                _id: null,
                orders: { $sum: 1 },
                spent: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] } },
              },
            },
          ],
          as: "orderStats",
        },
      },
      {
        $addFields: {
          orderCount: { $ifNull: [{ $arrayElemAt: ["$orderStats.orders", 0] }, 0] },
          totalSpent: { $ifNull: [{ $arrayElemAt: ["$orderStats.spent", 0] }, 0] },
        },
      },
      { $project: { orderStats: 0, wishlist: 0, banReason: 0 } },
    ])
    .toArray();

  const total = await getDB().collection("users").countDocuments(match);
  res.json({
    items: rows.map((row) => ({ ...publicUser(row), orderCount: row.orderCount, totalSpent: roundMoney(row.totalSpent) })),
    pagination: paginationMeta(total, page, limit),
  });
}

export async function getUserDetail(req, res) {
  const id = toObjectId(req.params.id, "user ID");
  const db = getDB();
  const user = await db.collection("users").findOne({ _id: id });
  if (!user) throw new HttpError(404, "User not found");

  const [orders, listingCount, applications] = await Promise.all([
    db.collection("orders").find({ $or: [{ buyerId: id }, { sellerId: id }] }).sort({ createdAt: -1 }).limit(10).toArray(),
    db.collection("listings").countDocuments({ sellerId: id }),
    db.collection("sellerApplications").find({ userId: id }).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);

  res.json({
    user: publicUser(user),
    orders: await hydrateOrders(orders),
    listingCount,
    applications: applications.map(formatApplication),
  });
}

export async function setUserBan(req, res) {
  const id = toObjectId(req.params.id, "user ID");
  const { isBanned, reason } = banSchema.parse(req.body || {});
  const db = getDB();
  const target = await db.collection("users").findOne({ _id: id });
  if (!target) throw new HttpError(404, "User not found");
  if (target._id.equals(req.user._id)) throw new HttpError(400, "You cannot ban your own admin account");
  if (target.role === "admin") throw new HttpError(403, "Admin accounts cannot be banned");

  const now = new Date();
  await db.collection("users").updateOne(
    { _id: id },
    { $set: { isBanned, banReason: isBanned ? reason : "", bannedAt: isBanned ? now : null, bannedBy: isBanned ? req.user._id : null, updatedAt: now } }
  );

  // Revoking sessions signs the user out of Better Auth immediately.
  if (isBanned) {
    try {
      await db.collection("sessions").deleteMany({ userId: id });
    } catch (error) {
      console.warn("Could not clear sessions for banned user:", error.message);
    }
  }

  await notify({
    userId: id,
    type: isBanned ? "account_suspended" : "account_reinstated",
    title: isBanned ? "Your account has been suspended" : "Your account has been reinstated",
    message: isBanned
      ? `Your Bechedaw account was suspended by an administrator.${reason ? ` Reason: ${reason}` : ""}`
      : "Your Bechedaw account is active again. Welcome back.",
    link: "/",
  });

  const updated = await db.collection("users").findOne({ _id: id });
  res.json({ message: isBanned ? "User banned" : "User unbanned", user: publicUser(updated) });
}

export async function promoteUserToSeller(req, res) {
  const id = toObjectId(req.params.id, "user ID");
  const db = getDB();
  const target = await db.collection("users").findOne({ _id: id });
  if (!target) throw new HttpError(404, "User not found");
  if (target.role === "admin") throw new HttpError(400, "Admin accounts cannot be promoted to seller");
  if (target.role === "seller" && target.sellerStatus === "approved") {
    throw new HttpError(409, "This user is already an approved seller");
  }

  const now = new Date();
  await db.collection("users").updateOne(
    { _id: id },
    {
      $set: {
        role: "seller",
        sellerStatus: "approved",
        businessName: target.businessName || target.name,
        updatedAt: now,
      },
    }
  );

  // Resolve any pending application and keep an audit record of the promotion.
  await db.collection("sellerApplications").updateMany(
    { userId: id, status: "pending" },
    { $set: { status: "approved", reviewedBy: req.user._id, reviewedAt: now, reviewNote: "Approved via admin promotion", updatedAt: now } }
  );
  await db.collection("sellerApplications").insertOne({
    userId: id,
    origin: "admin_promotion",
    businessName: target.businessName || target.name,
    businessDescription: target.businessDescription || "",
    nidOrDocument: "",
    status: "approved",
    reviewNote: "Promoted by admin",
    reviewedBy: req.user._id,
    reviewedAt: now,
    createdAt: now,
    updatedAt: now,
  });

  await notify({
    userId: id,
    type: "seller_promoted",
    title: "You are now a verified seller",
    message: "An administrator promoted your account to seller. You can start creating listings from your seller dashboard.",
    link: "/dashboard/seller",
  });

  const updated = await db.collection("users").findOne({ _id: id });
  res.json({ message: `${target.name} is now an approved seller`, user: publicUser(updated) });
}
