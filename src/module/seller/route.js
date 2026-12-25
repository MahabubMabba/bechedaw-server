import express from "express";
import { requireApprovedSeller, verifyToken } from "../../middleware/auth.js";
import {
  createListing,
  deleteListing,
  getMyListing,
  getSellerAnalytics,
  listMyListings,
  listSellerOrders,
  listSellerPayments,
  setListingAvailability,
  updateListing,
  updateSellerOrderStatus,
} from "./controller.js";

const router = express.Router();

// Every seller route requires a valid JWT AND an admin-approved seller account.
router.use(verifyToken, requireApprovedSeller);

router.get("/analytics", getSellerAnalytics);

router.get("/listings", listMyListings);
router.post("/listings", createListing);
router.get("/listings/:id", getMyListing);
router.patch("/listings/:id", updateListing);
router.patch("/listings/:id/availability", setListingAvailability);
router.delete("/listings/:id", deleteListing);

router.get("/orders", listSellerOrders);
router.patch("/orders/:id/status", updateSellerOrderStatus);
router.get("/payments", listSellerPayments);

export default router;
