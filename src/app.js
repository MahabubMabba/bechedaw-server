import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { databaseMiddleware } from "./middleware/databaseMiddleware.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { handleStripeWebhook } from "./module/payments/controller.js";

import listingsRoutes from "./module/listings/route.js";
import categoriesRoutes from "./module/categories/route.js";
import usersRoutes from "./module/users/route.js";
import wishlistRoutes from "./module/wishlist/route.js";
import sellerApplicationsRoutes from "./module/sellerApplications/route.js";
import ordersRoutes from "./module/orders/route.js";
import paymentsRoutes from "./module/payments/route.js";
import reviewsRoutes from "./module/reviews/route.js";
import notificationsRoutes from "./module/notifications/route.js";
import uploadsRoutes from "./module/uploads/route.js";
import sellerRoutes from "./module/seller/route.js";
import adminRoutes from "./module/admin/route.js";
import aiRoutes from "./module/ai/route.js";
import contactRoutes from "./module/contact/route.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set("trust proxy", 1);

const allowedOrigins = new Set(
  [
    process.env.CLIENT_URL,
    ...(process.env.CLIENT_URLS || "").split(","),
    "https://bechedaw-client-dusky.vercel.app",
    ...(process.env.NODE_ENV !== "production" ? ["http://localhost:3000", "http://127.0.0.1:3000"] : []),
  ]
    .map((value) => (value || "").trim().replace(/\/+$/, ""))
    .filter(Boolean)
);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: false,
  })
);

app.use(
  cors({
    origin(origin, callback) {
      // Allow server-to-server tools (curl/Stripe) and configured client origins.
      if (!origin || allowedOrigins.has(origin.replace(/\/+$/, ""))) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    optionsSuccessStatus: 204,
  })
);

// Stripe webhooks need the exact raw request body, so this route is registered
// BEFORE express.json(). Signature verification happens inside the handler.
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// Uploaded files are stored locally and served read-only.
app.use("/uploads", express.static(path.resolve(__dirname, "../uploads"), { maxAge: "7d", fallthrough: true }));

app.use(databaseMiddleware);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests. Please slow down and try again shortly." },
});
const aiLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 25,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "You have reached the assistant limit for now. Please try again in a few minutes." },
});
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many messages sent. Please try again later." },
});

app.get("/", (req, res) => {
  res.json({ name: "Bechedaw.com API", status: "ok", docs: "/api/health" });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: "bechedaw-server",
    time: new Date().toISOString(),
    integrations: {
      stripe: Boolean(process.env.STRIPE_SECRET_KEY),
      stripeWebhook: Boolean(process.env.STRIPE_WEBHOOK_SECRET),
      gemini: Boolean(process.env.GEMINI_API_KEY),
    },
  });
});

app.use("/api", apiLimiter);

app.use("/api/listings", listingsRoutes);
app.use("/api/categories", categoriesRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/seller-applications", sellerApplicationsRoutes);
app.use("/api/orders", ordersRoutes);
app.use("/api/payments", paymentsRoutes);
app.use("/api/reviews", reviewsRoutes);
app.use("/api/notifications", notificationsRoutes);
app.use("/api/uploads", uploadsRoutes);
app.use("/api/seller", sellerRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/ai", aiLimiter, aiRoutes);
app.use("/api/contact", contactLimiter, contactRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
