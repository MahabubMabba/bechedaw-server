import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import { getMyApplication, submitApplication } from "./controller.js";

const router = express.Router();
router.use(verifyToken);
router.get("/me", getMyApplication);
router.post("/", submitApplication);

export default router;
