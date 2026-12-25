import { ObjectId } from "mongodb";

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

export function isValidObjectId(id) {
  return typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
}

export function toObjectId(id, label = "ID") {
  if (!isValidObjectId(id)) {
    throw new HttpError(400, `Invalid ${label}`);
  }
  return new ObjectId(id);
}

export function parsePagination(query, defaultLimit = 12, maxLimit = 60) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const rawLimit = Number.parseInt(query.limit, 10) || defaultLimit;
  const limit = Math.min(Math.max(1, rawLimit), maxLimit);
  return { page, limit, skip: (page - 1) * limit };
}

export function paginationMeta(total, page, limit) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    total,
    page,
    limit,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

export function escapeRegex(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseNumber(value, fallback = null) {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function pickDefined(source, keys) {
  const result = {};
  for (const key of keys) {
    if (source[key] !== undefined) result[key] = source[key];
  }
  return result;
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ""));
}

export function isValidImageUrl(value) {
  if (typeof value !== "string") return false;
  if (value.startsWith("/uploads/") || value.startsWith("/api/uploads/")) return true;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Public-safe projection of a user document. Never returns password/account data. */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user._id?.toString?.() || user.id,
    name: user.name,
    email: user.email,
    profileImage: user.image || null,
    role: user.role || "user",
    sellerStatus: user.sellerStatus || null,
    phone: user.phone || "",
    address: user.address || "",
    businessName: user.businessName || "",
    businessDescription: user.businessDescription || "",
    isBanned: Boolean(user.isBanned),
    createdAt: user.createdAt,
  };
}

/** Public-safe seller card embedded in listings and order details. */
export function publicSeller(user) {
  if (!user) return null;
  return {
    id: user._id?.toString?.() || user.id,
    name: user.businessName || user.name,
    ownerName: user.name,
    profileImage: user.image || null,
    businessName: user.businessName || "",
    businessDescription: user.businessDescription || "",
    sellerStatus: user.sellerStatus || null,
    createdAt: user.createdAt,
  };
}

export function cleanString(value, maxLength = 500) {
  return String(value ?? "").trim().slice(0, maxLength);
}
