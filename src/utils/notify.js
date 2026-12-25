import { getDB } from "../config/db.js";

/**
 * Insert an in-app notification for one user.
 * Failures are logged but never break the main business action.
 */
export async function notify({ userId, type, title, message, link = "/dashboard", metadata = {} }) {
  try {
    if (!userId) return;
    await getDB().collection("notifications").insertOne({
      userId,
      type,
      title,
      message,
      link,
      metadata,
      isRead: false,
      createdAt: new Date(),
    });
  } catch (error) {
    console.error("Failed to create notification:", error.message);
  }
}

/** Notify every admin account (e.g. new listing or seller application awaiting review). */
export async function notifyAdmins({ type, title, message, link = "/dashboard/admin", metadata = {} }) {
  try {
    const admins = await getDB()
      .collection("users")
      .find({ role: "admin", isBanned: { $ne: true } }, { projection: { _id: 1 } })
      .toArray();
    if (!admins.length) return;
    const now = new Date();
    const docs = admins.map((admin) => ({
      userId: admin._id,
      type,
      title,
      message,
      link,
      metadata,
      isRead: false,
      createdAt: now,
    }));
    await getDB().collection("notifications").insertMany(docs);
  } catch (error) {
    console.error("Failed to notify admins:", error.message);
  }
}
