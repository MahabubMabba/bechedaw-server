import { connectDB } from "../config/db.js";

/**
 * Guarantees a cached MongoDB connection before any API route runs.
 * Useful on serverless hosts where the process starts per request.
 */
export async function databaseMiddleware(req, res, next) {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error("MongoDB connection error:", error.message);
    res.status(500).json({ message: "Database connection failed" });
  }
}
