import { ZodError } from "zod";
import multer from "multer";
import { HttpError } from "../utils/helpers.js";

export function notFoundHandler(req, res) {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof HttpError) {
    return res.status(error.status).json({
      message: error.message,
      ...(error.details ? { errors: error.details } : {}),
    });
  }

  if (error instanceof ZodError) {
    return res.status(400).json({
      message: error.issues[0]?.message || "Invalid request data",
      errors: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }

  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE" ? "File is too large (max 5 MB)" : error.message;
    return res.status(400).json({ message });
  }

  // MongoDB duplicate key error
  if (error?.code === 11000) {
    const field = Object.keys(error.keyPattern || error.keyValue || {})[0] || "value";
    return res.status(409).json({ message: `That ${field} is already in use.` });
  }

  // Stripe SDK errors
  if (error?.type && String(error.type).startsWith("Stripe")) {
    console.error("Stripe error:", error.message);
    return res.status(error.statusCode && error.statusCode < 500 ? error.statusCode : 502).json({
      message: error.message || "Payment provider error",
    });
  }

  console.error("Unhandled API error:", error);
  res.status(500).json({ message: "Something went wrong on the server." });
}
