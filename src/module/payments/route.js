import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import { listMyPayments } from "./controller.js";

const router = express.Router();
router.get("/me", verifyToken, listMyPayments);

export default router;
