import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { HttpError } from "../utils/helpers.js";

let remoteJwks;
let jwksUrl;

function getJwks() {
  const baseUrl = (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
  const url = `${baseUrl}/api/auth/jwks`;
  if (!remoteJwks || jwksUrl !== url) {
    jwksUrl = url;
    // Caches keys and refreshes automatically when an unknown `kid` is seen.
    remoteJwks = createRemoteJWKSet(new URL(url));
  }
  return { jwks: remoteJwks, issuer: baseUrl };
}

/**
 * Verifies the Better Auth JWT against the JWKS endpoint, then loads the user
 * from MongoDB. Roles and seller status are always read from the database, so
 * a stale or tampered token claim can never grant privileges.
 */
export async function verifyToken(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) {
      throw new HttpError(401, "Authentication required. Send a Bearer token.");
    }

    const { jwks, issuer } = getJwks();
    let payload;
    try {
      const verified = await jwtVerify(token, jwks, { issuer, audience: issuer });
      payload = verified.payload;
    } catch (error) {
      console.warn("JWT verification failed:", error.code || error.message);
      throw new HttpError(401, "Your session token is invalid or has expired.");
    }

    const userId = payload.sub || payload.id;
    if (!userId || !/^[0-9a-fA-F]{24}$/.test(String(userId))) {
      throw new HttpError(401, "Invalid session token subject.");
    }

    const user = await getDB().collection("users").findOne({ _id: new ObjectId(String(userId)) });
    if (!user) throw new HttpError(401, "Account no longer exists.");
    if (user.isBanned) {
      throw new HttpError(403, "Your account has been suspended. Please contact support.");
    }

    req.user = {
      ...user,
      id: user._id.toString(),
      role: user.role || "user",
      sellerStatus: user.sellerStatus || null,
    };
    next();
  } catch (error) {
    next(error);
  }
}

/** Like verifyToken, but silently continues as a guest when no valid token is sent. */
export async function optionalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return next();
  verifyToken(req, res, (error) => {
    if (error) {
      req.user = null;
      return next();
    }
    next();
  });
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, "Authentication required."));
    if (!roles.includes(req.user.role)) {
      return next(new HttpError(403, "You do not have permission to perform this action."));
    }
    next();
  };
}

export function requireAdmin(req, res, next) {
  if (!req.user) return next(new HttpError(401, "Authentication required."));
  if (req.user.role !== "admin") {
    return next(new HttpError(403, "Admin access is required."));
  }
  next();
}

/** Sellers must be approved by an admin before they can use seller tools. */
export function requireApprovedSeller(req, res, next) {
  if (!req.user) return next(new HttpError(401, "Authentication required."));
  if (req.user.role !== "seller" || req.user.sellerStatus !== "approved") {
    return next(new HttpError(403, "Your seller account is not approved yet."));
  }
  next();
}
