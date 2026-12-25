import { MongoClient } from "mongodb";

let client;
let database;
let connectionPromise;

const DATABASE_NAME = process.env.DB_NAME || "bechedaw";

/**
 * Create the MongoDB indexes used by the application collections.
 * Safe to call on every start: createIndexes is idempotent.
 */
async function ensureIndexes(db) {
  await Promise.all([
    db.collection("users").createIndexes([
      { key: { role: 1 }, name: "users_role_idx" },
      { key: { sellerStatus: 1 }, name: "users_sellerStatus_idx" },
    ]),
    db.collection("categories").createIndexes([
      { key: { nameKey: 1 }, name: "categories_nameKey_unique", unique: true },
      { key: { isActive: 1 }, name: "categories_isActive_idx" },
    ]),
    db.collection("listings").createIndexes([
      { key: { status: 1, isActive: 1, createdAt: -1 }, name: "listings_public_browse_idx" },
      { key: { sellerId: 1, createdAt: -1 }, name: "listings_seller_idx" },
      { key: { categoryId: 1, status: 1, isActive: 1 }, name: "listings_category_idx" },
      { key: { price: 1 }, name: "listings_price_idx" },
      { key: { views: -1 }, name: "listings_views_idx" },
      { key: { isFeatured: 1, status: 1, createdAt: -1 }, name: "listings_featured_idx" },
      { key: { title: "text", description: "text" }, name: "listings_text_search", weights: { title: 5, description: 1 } },
    ]),
    db.collection("orders").createIndexes([
      { key: { buyerId: 1, createdAt: -1 }, name: "orders_buyer_idx" },
      { key: { sellerId: 1, createdAt: -1 }, name: "orders_seller_idx" },
      { key: { listingId: 1, paymentStatus: 1 }, name: "orders_listing_payment_idx" },
      { key: { status: 1 }, name: "orders_status_idx" },
      { key: { paymentStatus: 1 }, name: "orders_paymentStatus_idx" },
      { key: { stripeSessionId: 1 }, name: "orders_stripeSession_idx" },
      { key: { createdAt: -1 }, name: "orders_createdAt_idx" },
    ]),
    db.collection("payments").createIndexes([
      { key: { orderId: 1 }, name: "payments_orderId_unique", unique: true },
      { key: { transactionId: 1 }, name: "payments_transactionId_unique", unique: true },
      { key: { paymentIntentId: 1 }, name: "payments_paymentIntent_idx", sparse: true },
      { key: { status: 1 }, name: "payments_status_idx" },
      { key: { buyerId: 1, createdAt: -1 }, name: "payments_buyer_idx" },
      { key: { sellerId: 1, createdAt: -1 }, name: "payments_seller_idx" },
    ]),
    db.collection("reviews").createIndexes([
      { key: { orderId: 1 }, name: "reviews_orderId_unique", unique: true },
      { key: { reviewerId: 1, createdAt: -1 }, name: "reviews_reviewer_idx" },
      { key: { sellerId: 1, createdAt: -1 }, name: "reviews_seller_idx" },
      { key: { listingId: 1 }, name: "reviews_listing_idx" },
    ]),
    db.collection("sellerApplications").createIndexes([
      {
        key: { userId: 1 },
        name: "sellerApplications_one_pending_per_user",
        unique: true,
        partialFilterExpression: { status: "pending" },
      },
      { key: { status: 1, createdAt: -1 }, name: "sellerApplications_status_idx" },
      { key: { userId: 1, createdAt: -1 }, name: "sellerApplications_user_idx" },
    ]),
    db.collection("notifications").createIndexes([
      { key: { userId: 1, createdAt: -1 }, name: "notifications_user_idx" },
      { key: { userId: 1, isRead: 1 }, name: "notifications_unread_idx" },
    ]),
  ]);
}

export async function connectDB() {
  if (database) return database;
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not configured");
  }

  if (!connectionPromise) {
    client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
    connectionPromise = client
      .connect()
      .then(async () => {
        database = client.db(DATABASE_NAME);
        await ensureIndexes(database);
        console.log(`Connected to MongoDB database "${DATABASE_NAME}"`);
        return database;
      })
      .catch((error) => {
        client = undefined;
        database = undefined;
        connectionPromise = undefined;
        throw error;
      });
  }

  return connectionPromise;
}

export function getDB() {
  if (!database) {
    throw new Error("Database is not connected. Call connectDB() first.");
  }
  return database;
}

export async function closeDB() {
  if (client) await client.close();
  client = undefined;
  database = undefined;
  connectionPromise = undefined;
}
