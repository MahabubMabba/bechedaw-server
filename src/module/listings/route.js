import express from "express";
import { optionalAuth } from "../../middleware/auth.js";
import { getPublicListing, getPublicListings } from "./model.js";

const router = express.Router();
router.get("/", getPublicListings);
router.get("/:id", optionalAuth, getPublicListing);

export default router;
