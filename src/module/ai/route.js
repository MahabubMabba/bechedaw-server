import express from "express";
import { askAssistant } from "./controller.js";

const router = express.Router();
router.post("/assistant", askAssistant);

export default router;
