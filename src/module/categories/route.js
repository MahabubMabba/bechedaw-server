import express from "express";
import { getPublicCategories, getPublicCategory } from "./controller.js";

const router = express.Router();
router.get("/", getPublicCategories);
router.get("/:id", getPublicCategory);

export default router;
