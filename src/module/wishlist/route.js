import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import { addToWishlist, getWishlist, removeFromWishlist } from "./controller.js";

const router = express.Router();
router.use(verifyToken);
router.get("/", getWishlist);
router.post("/:listingId", addToWishlist);
router.delete("/:listingId", removeFromWishlist);

export default router;
