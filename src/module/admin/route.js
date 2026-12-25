import express from "express";
import { requireAdmin, verifyToken } from "../../middleware/auth.js";
import { getAdminAnalytics } from "./analytics.js";
import { createCategory, deleteCategory, getAdminCategories, updateCategory } from "./categories.js";
import { adminDeleteListing, featureListing, listAllListings, moderateListing } from "./listings.js";
import { listAllOrders, listAllPayments, refundOrder } from "./orders.js";
import { deleteReview, listAllReviews } from "./reviews.js";
import {
  getSellerDetail,
  listSellerApplications,
  listSellers,
  reviewSellerApplication,
} from "./sellers.js";
import { getUserDetail, listUsers, promoteUserToSeller, setUserBan } from "./users.js";
import { getOrderById } from "../orders/controller.js";

const router = express.Router();

// Every admin route is protected by JWT verification + database-backed admin role check.
router.use(verifyToken, requireAdmin);

router.get("/analytics", getAdminAnalytics);

router.get("/users", listUsers);
router.get("/users/:id", getUserDetail);
router.patch("/users/:id/ban", setUserBan);
router.patch("/users/:id/promote", promoteUserToSeller);

router.get("/sellers", listSellers);
router.get("/sellers/:id", getSellerDetail);
router.get("/seller-applications", listSellerApplications);
router.patch("/seller-applications/:id", reviewSellerApplication);

router.get("/listings", listAllListings);
router.patch("/listings/:id/moderate", moderateListing);
router.patch("/listings/:id/feature", featureListing);
router.delete("/listings/:id", adminDeleteListing);

router.get("/categories", getAdminCategories);
router.post("/categories", createCategory);
router.patch("/categories/:id", updateCategory);
router.delete("/categories/:id", deleteCategory);

router.get("/orders", listAllOrders);
router.get("/orders/:id", getOrderById);
router.patch("/orders/:id/refund", refundOrder);

router.get("/payments", listAllPayments);

router.get("/reviews", listAllReviews);
router.delete("/reviews/:id", deleteReview);

export default router;
