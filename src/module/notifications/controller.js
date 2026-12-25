import { getDB } from "../../config/db.js";
import { HttpError, paginationMeta, parsePagination, toObjectId } from "../../utils/helpers.js";

function formatNotification(doc) {
  return {
    id: doc._id.toString(),
    type: doc.type,
    title: doc.title,
    message: doc.message,
    link: doc.link || "/dashboard",
    isRead: Boolean(doc.isRead),
    metadata: doc.metadata || {},
    createdAt: doc.createdAt,
  };
}

export async function listNotifications(req, res) {
  const { page, limit, skip } = parsePagination(req.query, 20, 50);
  const filter = { userId: req.user._id };
  if (req.query.unreadOnly === "true") filter.isRead = false;
  const db = getDB();
  const [docs, total, unreadCount] = await Promise.all([
    db.collection("notifications").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("notifications").countDocuments(filter),
    db.collection("notifications").countDocuments({ userId: req.user._id, isRead: false }),
  ]);
  res.json({
    items: docs.map(formatNotification),
    unreadCount,
    pagination: paginationMeta(total, page, limit),
  });
}

export async function getUnreadCount(req, res) {
  const count = await getDB().collection("notifications").countDocuments({ userId: req.user._id, isRead: false });
  res.json({ count });
}

export async function markNotificationRead(req, res) {
  const id = toObjectId(req.params.id, "notification ID");
  const result = await getDB()
    .collection("notifications")
    .findOneAndUpdate(
      { _id: id, userId: req.user._id },
      { $set: { isRead: true, readAt: new Date() } },
      { returnDocument: "after" }
    );
  if (!result) throw new HttpError(404, "Notification not found");
  res.json({ message: "Notification marked as read", notification: formatNotification(result) });
}

export async function markAllNotificationsRead(req, res) {
  const result = await getDB()
    .collection("notifications")
    .updateMany({ userId: req.user._id, isRead: false }, { $set: { isRead: true, readAt: new Date() } });
  res.json({ message: "All notifications marked as read", modifiedCount: result.modifiedCount });
}

export async function deleteNotification(req, res) {
  const id = toObjectId(req.params.id, "notification ID");
  const result = await getDB().collection("notifications").deleteOne({ _id: id, userId: req.user._id });
  if (!result.deletedCount) throw new HttpError(404, "Notification not found");
  res.json({ message: "Notification removed" });
}
