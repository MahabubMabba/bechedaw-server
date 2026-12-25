import express from "express";
import { verifyToken } from "../../middleware/auth.js";
import { uploadSingle, saveUploadedFile } from "../../middleware/upload.js";

const router = express.Router();
router.post("/", verifyToken, uploadSingle, saveUploadedFile);

export default router;
