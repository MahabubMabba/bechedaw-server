import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import { createReview, getFeaturedReviews, listMyReviews } from "./controller.js";

const router = express.Router();
router.get("/featured", getFeaturedReviews);
router.get("/me", verifyToken, listMyReviews);
router.post("/", verifyToken, createReview);

export default router;
