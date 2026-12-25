import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import {
  deleteNotification,
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "./controller.js";

const router = express.Router();
router.use(verifyToken);
router.get("/", listNotifications);
router.get("/unread-count", getUnreadCount);
router.post("/read-all", markAllNotificationsRead);
router.patch("/:id/read", markNotificationRead);
router.delete("/:id", deleteNotification);

export default router;
