import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import { getMe, updateMe } from "./controller.js";

const router = express.Router();
router.get("/me", verifyToken, getMe);
router.patch("/me", verifyToken, updateMe);

export default router;
