/**
 * Create the first admin account safely.
 *
 * Usage (run from the bechedaw-server folder):
 *   npm run seed:admin -- --email admin@example.com --password "Str0ngPass!" --name "Site Admin"
 *
 * You can also provide ADMIN_EMAIL, ADMIN_PASSWORD and ADMIN_NAME through the
 * environment instead of command line flags. Credentials are never hard-coded,
 * never printed, and never sent to the browser.
 */
import "dotenv/config";
import { ObjectId } from "mongodb";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { connectDB, getDB, closeDB } from "../config/db.js";

const scryptAsync = promisify(crypto.scrypt);

/**
 * Hash a password in the exact format Better Auth's credential provider expects
 * (scrypt, N=16384, r=16, p=1, 64-byte key, stored as "<salt>:<hexKey>").
 */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = await scryptAsync(password.normalize("NFKC"), salt, 64, {
    N: 16384,
    r: 16,
    p: 1,
    maxmem: 128 * 16384 * 16 * 2,
  });
  return `${salt}:${key.toString("hex")}`;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith("--")) continue;
    const [key, inlineValue] = item.slice(2).split("=");
    args[key] = inlineValue !== undefined ? inlineValue : argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
  }
  return args;
}

function validatePassword(password) {
  if (typeof password !== "string" || password.length < 8) return "Admin password must be at least 8 characters long.";
  if (password.length > 128) return "Admin password is too long.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Admin password must include uppercase, lowercase and numeric characters.";
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const email = String(args.email || process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = String(args.password || process.env.ADMIN_PASSWORD || "");
  const name = String(args.name || process.env.ADMIN_NAME || "Bechedaw Admin").trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Missing or invalid email. Example: npm run seed:admin -- --email admin@example.com --password "Str0ngPass!" --name "Site Admin"');
    process.exitCode = 1;
    return;
  }
  const passwordProblem = validatePassword(password);
  if (passwordProblem) {
    console.error(passwordProblem);
    process.exitCode = 1;
    return;
  }
  if (name.length < 2) {
    console.error("Admin name must be at least 2 characters.");
    process.exitCode = 1;
    return;
  }

  await connectDB();
  const db = getDB();
  const existing = await db.collection("users").findOne({ email });

  if (existing) {
    if (existing.role === "admin") {
      console.log(`An admin account already exists for ${email}. Nothing was changed.`);
      return;
    }
    console.error(`The email ${email} already belongs to a non-admin account. Use a different email.`);
    process.exitCode = 1;
    return;
  }

  const now = new Date();
  const userId = new ObjectId();
  const passwordHash = await hashPassword(password);

  await db.collection("users").insertOne({
    _id: userId,
    name,
    email,
    emailVerified: true,
    image: null,
    role: "admin",
    sellerStatus: null,
    phone: "",
    address: "",
    businessName: "",
    businessDescription: "",
    isBanned: false,
    wishlist: [],
    createdAt: now,
    updatedAt: now,
  });

  await db.collection("accounts").insertOne({
    userId,
    accountId: userId.toString(),
    providerId: "credential",
    password: passwordHash,
    createdAt: now,
    updatedAt: now,
  });

  console.log(`Admin account created for ${email}. Sign in at /login with the password you supplied.`);
}

main()
  .catch((error) => {
    console.error("Failed to seed admin:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDB().catch(() => {});
  });
