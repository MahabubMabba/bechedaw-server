import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import {
  cancelOrder,
  confirmDelivery,
  createCheckout,
  getBuyerOverview,
  getOrderById,
  listMyOrders,
} from "./controller.js";

const router = express.Router();
router.use(verifyToken);
router.get("/overview", getBuyerOverview);
router.get("/", listMyOrders);
router.post("/checkout", createCheckout);
router.get("/:id", getOrderById);
router.post("/:id/confirm-delivery", confirmDelivery);
router.post("/:id/cancel", cancelOrder);

export default router;
