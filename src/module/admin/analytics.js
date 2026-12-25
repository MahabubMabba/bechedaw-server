import { getDB } from "../../config/db.js";
import { roundMoney } from "../../utils/helpers.js";
import { hydrateOrders } from "../orders/helpers.js";

function monthBuckets() {
  const buckets = [];
  const now = new Date();
  for (let i = 11; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    buckets.push({
      key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`,
      month: date.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
    });
  }
  return buckets;
}

/**
 * GET /api/admin/analytics
 * Platform statistics built with MongoDB aggregation pipelines ($match, $group,
 * $project, $lookup, $sort, $facet, $dateToString).
 */
export async function getAdminAnalytics(req, res) {
  const db = getDB();
  const buckets = monthBuckets();
  const since = new Date(`${buckets[0].key}-01T00:00:00.000Z`);

  const [userFacets, listingFacets, orderFacets, monthlyListings, monthlyOrders, monthlyRevenue, categoryRows, appFacets, appMonthly, recentOrders, recentListings, recentUsers, recentApplications] = await Promise.all([
    db.collection("users").aggregate([
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalUsers: { $sum: 1 },
                buyers: { $sum: { $cond: [{ $eq: ["$role", "user"] }, 1, 0] } },
                admins: { $sum: { $cond: [{ $eq: ["$role", "admin"] }, 1, 0] } },
                sellersTotal: { $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] } },
                sellersPending: { $sum: { $cond: [{ $and: [{ $eq: ["$role", "seller"] }, { $eq: ["$sellerStatus", "pending"] }] }, 1, 0] } },
                sellersApproved: { $sum: { $cond: [{ $and: [{ $eq: ["$role", "seller"] }, { $eq: ["$sellerStatus", "approved"] }] }, 1, 0] } },
                sellersRejected: { $sum: { $cond: [{ $and: [{ $eq: ["$role", "seller"] }, { $eq: ["$sellerStatus", "rejected"] }] }, 1, 0] } },
                bannedUsers: { $sum: { $cond: [{ $eq: ["$isBanned", true] }, 1, 0] } },
              },
            },
          ],
          monthlySignups: [
            { $match: { createdAt: { $gte: since } } },
            { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, users: { $sum: 1 } } },
          ],
        },
      },
    ]).toArray(),
    db.collection("listings").aggregate([
      {
        $facet: {
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          active: [{ $match: { status: "approved", isActive: true } }, { $count: "count" }],
          paused: [{ $match: { status: "approved", isActive: false } }, { $count: "count" }],
          featured: [{ $match: { isFeatured: true, status: "approved", isActive: true } }, { $count: "count" }],
          totalViews: [{ $group: { _id: null, views: { $sum: "$views" } } }],
        },
      },
    ]).toArray(),
    db.collection("orders").aggregate([
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
                totalRevenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] } },
                refundedAmount: { $sum: { $cond: [{ $eq: ["$paymentStatus", "refunded"] }, "$amount", 0] } },
                pendingFulfilment: { $sum: { $cond: [{ $and: [{ $eq: ["$paymentStatus", "paid"] }, { $in: ["$status", ["confirmed", "shipped"]] }] }, 1, 0] } },
              },
            },
          ],
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          byPaymentStatus: [{ $group: { _id: "$paymentStatus", count: { $sum: 1 } } }],
        },
      },
    ]).toArray(),
    db.collection("listings").aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, listings: { $sum: 1 } } },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, orders: { $sum: 1 } } },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: { paymentStatus: "paid", paidAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: { $ifNull: ["$paidAt", "$createdAt"] } } }, revenue: { $sum: "$amount" } } },
    ]).toArray(),
    db.collection("listings").aggregate([
      {
        $group: {
          _id: "$categoryId",
          listings: { $sum: 1 },
          activeListings: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "approved"] }, { $eq: ["$isActive", true] }] }, 1, 0] } },
          views: { $sum: "$views" },
        },
      },
      { $lookup: { from: "categories", localField: "_id", foreignField: "_id", as: "category" } },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          categoryId: "$_id",
          name: { $ifNull: ["$category.name", "Uncategorized"] },
          listings: 1,
          activeListings: 1,
          views: 1,
        },
      },
      { $sort: { listings: -1, name: 1 } },
      { $limit: 8 },
    ]).toArray(),
    db.collection("sellerApplications").aggregate([
      {
        $facet: {
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          pending: [{ $match: { status: "pending" } }, { $count: "count" }],
          reviewed: [
            { $match: { status: { $in: ["approved", "rejected"] } } },
            {
              $group: {
                _id: null,
                approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
                rejected: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } },
              },
            },
          ],
        },
      },
    ]).toArray(),
    db.collection("sellerApplications").aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          applications: { $sum: 1 },
          approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
          rejected: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } },
        },
      },
    ]).toArray(),
    db.collection("orders").find({}).sort({ createdAt: -1 }).limit(5).toArray(),
    db.collection("listings").find({}).sort({ createdAt: -1 }).limit(5).toArray(),
    db.collection("users").find({}, { projection: { name: 1, email: 1, role: 1, image: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(5).toArray(),
    db.collection("sellerApplications").aggregate([
      { $sort: { createdAt: -1 } },
      { $limit: 5 },
      { $lookup: { from: "users", localField: "userId", foreignField: "_id", as: "user" } },
      { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
      { $project: { businessName: 1, status: 1, origin: 1, createdAt: 1, userName: "$user.name", userEmail: "$user.email" } },
    ]).toArray(),
  ]);

  const users = userFacets[0]?.totals?.[0] || {
    totalUsers: 0, buyers: 0, admins: 0, sellersTotal: 0, sellersPending: 0, sellersApproved: 0, sellersRejected: 0, bannedUsers: 0,
  };
  const listingData = listingFacets[0] || {};
  const listingStatus = Object.fromEntries((listingData.byStatus || []).map((s) => [s._id, s.count]));
  const orders = orderFacets[0]?.totals?.[0] || { totalOrders: 0, paidOrders: 0, totalRevenue: 0, refundedAmount: 0, pendingFulfilment: 0 };
  const appData = appFacets[0] || {};
  const appStatus = Object.fromEntries((appData.byStatus || []).map((s) => [s._id, s.count]));
  const reviewed = appData.reviewed?.[0] || { approved: 0, rejected: 0 };

  const signupMap = new Map((userFacets[0]?.monthlySignups || []).map((m) => [m._id, m.users]));
  const listingMap = new Map(monthlyListings.map((m) => [m._id, m.listings]));
  const orderMap = new Map(monthlyOrders.map((m) => [m._id, m.orders]));
  const revenueMap = new Map(monthlyRevenue.map((m) => [m._id, m.revenue]));
  const appMap = new Map(appMonthly.map((m) => [m._id, m]));

  const trends = buckets.map((bucket) => ({
    key: bucket.key,
    month: bucket.month,
    listings: listingMap.get(bucket.key) || 0,
    orders: orderMap.get(bucket.key) || 0,
    revenue: roundMoney(revenueMap.get(bucket.key) || 0),
    users: signupMap.get(bucket.key) || 0,
    applications: appMap.get(bucket.key)?.applications || 0,
    approvedApplications: appMap.get(bucket.key)?.approved || 0,
    rejectedApplications: appMap.get(bucket.key)?.rejected || 0,
  }));

  res.json({
    stats: {
      ...users,
      totalListings: (listingData.byStatus || []).reduce((sum, s) => sum + s.count, 0),
      activeListings: listingData.active?.[0]?.count || 0,
      pausedListings: listingData.paused?.[0]?.count || 0,
      pendingListings: listingStatus.pending || 0,
      rejectedListings: listingStatus.rejected || 0,
      soldListings: listingStatus.sold || 0,
      featuredListings: listingData.featured?.[0]?.count || 0,
      totalViews: listingData.totalViews?.[0]?.views || 0,
      totalOrders: orders.totalOrders,
      paidOrders: orders.paidOrders,
      totalRevenue: roundMoney(orders.totalRevenue),
      refundedAmount: roundMoney(orders.refundedAmount),
      pendingFulfilment: orders.pendingFulfilment,
      pendingSellerApplications: appData.pending?.[0]?.count || 0,
      totalSellerApplications: (appData.byStatus || []).reduce((sum, s) => sum + s.count, 0),
      approvedSellerApplications: reviewed.approved,
      rejectedSellerApplications: reviewed.rejected,
      sellerApprovalRate: reviewed.approved + reviewed.rejected > 0 ? Math.round((reviewed.approved / (reviewed.approved + reviewed.rejected)) * 100) : 0,
    },
    listingStatusDistribution: Object.entries(listingStatus).map(([status, count]) => ({ status, count })),
    orderStatusDistribution: (orderFacets[0]?.byStatus || []).map((s) => ({ status: s._id, count: s.count })),
    paymentStatusDistribution: (orderFacets[0]?.byPaymentStatus || []).map((s) => ({ status: s._id, count: s.count })),
    popularCategories: categoryRows,
    trends,
    recent: {
      orders: await hydrateOrders(recentOrders),
      listings: recentListings.map((listing) => ({
        id: listing._id.toString(),
        title: listing.title,
        price: listing.price,
        status: listing.status,
        createdAt: listing.createdAt,
      })),
      users: recentUsers.map((user) => ({
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        profileImage: user.image || null,
        createdAt: user.createdAt,
      })),
      applications: recentApplications.map((app) => ({
        id: app._id.toString(),
        businessName: app.businessName,
        status: app.status,
        origin: app.origin,
        userName: app.userName,
        userEmail: app.userEmail,
        createdAt: app.createdAt,
      })),
    },
  });
}
