/**
 * Seed categories plus realistic demo users, listings, orders and reviews.
 *
 *   npm run seed:demo            -> create demo data if it is not there yet
 *   npm run seed:demo -- --force -> wipe previous demo data and recreate it
 *
 * Demo accounts all use the password Demo@1234:
 *   buyer@bechedaw.test, seller@bechedaw.test, seller2@bechedaw.test, pending@bechedaw.test
 * The admin account is created separately with `npm run seed:admin`.
 */
import "dotenv/config";
import { closeDB } from "../config/db.js";
import { runSeed } from "./seed.js";

const force = process.argv.slice(2).includes("--force");

runSeed({ demo: true, force })
  .catch((error) => {
    console.error("Demo seeding failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDB().catch(() => {});
  });
