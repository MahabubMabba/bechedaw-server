import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import { listMyPayments, verifyCheckoutSession } from "./controller.js";

const router = express.Router();
router.get("/me", verifyToken, listMyPayments);
router.post("/verify-session", verifyToken, verifyCheckoutSession);

export default router;
