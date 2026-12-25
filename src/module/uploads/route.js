import express from "express";
import { getDB } from "../../config/db.js";
import { verifyToken } from "../../middleware/auth.js";
import { uploadSingle, saveUploadedFile } from "../../middleware/upload.js";
import { HttpError, asyncRoute, toObjectId } from "../../utils/helpers.js";

const router = express.Router();

router.post("/", verifyToken, uploadSingle, asyncRoute(saveUploadedFile));

router.get(
  "/:id",
  asyncRoute(async (req, res) => {
    const doc = await getDB().collection("uploads").findOne({ _id: toObjectId(req.params.id, "upload ID") });
    if (!doc || !doc.data) throw new HttpError(404, "Uploaded file not found");

    const buffer = Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data);
    res.setHeader("Content-Type", doc.mimeType || "application/octet-stream");
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(buffer);
  })
);

export default router;
