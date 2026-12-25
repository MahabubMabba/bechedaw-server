import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import multer from "multer";
import { HttpError } from "../utils/helpers.js";

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
const isServerless = process.env.VERCEL === "1";

const IMAGE_TYPES = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};
const DOCUMENT_TYPES = { ...IMAGE_TYPES, "application/pdf": ".pdf" };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(req, file, cb) {
    const allowed = req.query.type === "document" ? DOCUMENT_TYPES : IMAGE_TYPES;
    if (!allowed[file.mimetype]) {
      return cb(new HttpError(400, req.query.type === "document" ? "Upload a JPG, PNG, WEBP, GIF or PDF file" : "Only JPG, PNG, WEBP or GIF images are allowed"));
    }
    cb(null, true);
  },
});

export const uploadSingle = upload.single("file");

export async function saveUploadedFile(req, res) {
  if (!req.file) throw new HttpError(400, "No file was uploaded");
  if (isServerless) {
    throw new HttpError(
      503,
      "Direct file upload is not available on this serverless deployment. Please paste a public image URL instead."
    );
  }

  const allowed = req.query.type === "document" ? DOCUMENT_TYPES : IMAGE_TYPES;
  const extension = allowed[req.file.mimetype];
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${extension}`;

  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(UPLOAD_DIR, filename), req.file.buffer);

  const baseUrl = `${req.protocol}://${req.get("host")}`;
  res.status(201).json({
    url: `${baseUrl}/uploads/${filename}`,
    path: `/uploads/${filename}`,
    name: req.file.originalname,
    size: req.file.size,
    type: req.file.mimetype,
  });
}
