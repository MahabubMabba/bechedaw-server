import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import multer from "multer";
import { Binary } from "mongodb";
import { getDB } from "../config/db.js";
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

function getCloudinaryConfig() {
  if (process.env.CLOUDINARY_URL) {
    try {
      const parsed = new URL(process.env.CLOUDINARY_URL);
      if (parsed.hostname && parsed.username && parsed.password) {
        return {
          cloudName: parsed.hostname,
          apiKey: decodeURIComponent(parsed.username),
          apiSecret: decodeURIComponent(parsed.password),
        };
      }
    } catch {
      // Ignore malformed CLOUDINARY_URL and fall back to discrete env vars.
    }
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (cloudName && apiKey && apiSecret) {
    return { cloudName, apiKey, apiSecret };
  }
  return null;
}

async function uploadToCloudinary(file, config) {
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = "bechedaw";
  const signaturePayload = `folder=${folder}&timestamp=${timestamp}${config.apiSecret}`;
  const signature = crypto.createHash("sha1").update(signaturePayload).digest("hex");

  const form = new FormData();
  form.append("file", new Blob([file.buffer], { type: file.mimetype }), file.originalname || "upload");
  form.append("api_key", config.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", folder);
  form.append("signature", signature);

  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/auto/upload`, {
    method: "POST",
    body: form,
  });
  const data = await response.json();
  if (!response.ok || !data?.secure_url) {
    throw new HttpError(502, data?.error?.message || "External image upload failed");
  }
  return data.secure_url;
}

async function uploadToImgBB(file, apiKey) {
  const form = new FormData();
  form.append("image", file.buffer.toString("base64"));

  const response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    body: form,
  });
  const data = await response.json();
  if (!response.ok || !data?.data?.url) {
    throw new HttpError(502, data?.error?.message || "External image upload failed");
  }
  return data.data.url;
}

function getRequestBaseUrl(req) {
  const proto = String(req.get("x-forwarded-proto") || req.protocol || "https").split(",")[0].trim();
  const host = req.get("x-forwarded-host") || req.get("host");
  return `${proto}://${host}`;
}

export async function saveUploadedFile(req, res) {
  if (!req.file) throw new HttpError(400, "No file was uploaded");

  const cloudinaryConfig = getCloudinaryConfig();
  if (cloudinaryConfig) {
    const url = await uploadToCloudinary(req.file, cloudinaryConfig);
    return res.status(201).json({
      url,
      path: url,
      name: req.file.originalname,
      size: req.file.size,
      type: req.file.mimetype,
    });
  }

  const imgbbKey = process.env.IMGBB_API_KEY?.trim();
  if (imgbbKey && req.file.mimetype !== "application/pdf") {
    const url = await uploadToImgBB(req.file, imgbbKey);
    return res.status(201).json({
      url,
      path: url,
      name: req.file.originalname,
      size: req.file.size,
      type: req.file.mimetype,
    });
  }

  const allowed = req.query.type === "document" ? DOCUMENT_TYPES : IMAGE_TYPES;
  const extension = allowed[req.file.mimetype];
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${extension}`;
  const baseUrl = getRequestBaseUrl(req);

  // On Vercel serverless, the local filesystem is ephemeral/read-only, so persist
  // uploaded files in MongoDB and serve them via GET /api/uploads/:id.
  if (isServerless) {
    const result = await getDB().collection("uploads").insertOne({
      filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      data: new Binary(req.file.buffer),
      uploadedBy: req.user?._id || null,
      createdAt: new Date(),
    });
    const filePath = `/api/uploads/${result.insertedId.toString()}`;
    return res.status(201).json({
      url: `${baseUrl}${filePath}`,
      path: filePath,
      name: req.file.originalname,
      size: req.file.size,
      type: req.file.mimetype,
    });
  }

  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(UPLOAD_DIR, filename), req.file.buffer);

  res.status(201).json({
    url: `${baseUrl}/uploads/${filename}`,
    path: `/uploads/${filename}`,
    name: req.file.originalname,
    size: req.file.size,
    type: req.file.mimetype,
  });
}
