import { z } from "zod";
import { getDB } from "../../config/db.js";
import { HttpError, isValidImageUrl } from "../../utils/helpers.js";
import { notify, notifyAdmins } from "../../utils/notify.js";

const applicationSchema = z.object({
  businessName: z.string().trim().min(2, "Business name must be at least 2 characters").max(80, "Business name is too long"),
  businessDescription: z
    .string()
    .trim()
    .min(20, "Tell us a little more about what you sell (at least 20 characters)")
    .max(1000, "Business description is too long"),
  nidOrDocument: z
    .string()
    .trim()
    .min(1, "Upload an ID or verification document")
    .refine((value) => isValidImageUrl(value), "Verification document must be an uploaded file"),
});

function formatApplication(app) {
  if (!app) return null;
  return {
    id: app._id.toString(),
    userId: app.userId?.toString?.() || app.userId,
    origin: app.origin || "upgrade",
    businessName: app.businessName,
    businessDescription: app.businessDescription,
    nidOrDocument: app.nidOrDocument,
    status: app.status,
    reviewNote: app.reviewNote || "",
    reviewedBy: app.reviewedBy?.toString?.() || null,
    reviewedAt: app.reviewedAt || null,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
  };
}

export async function getMyApplication(req, res) {
  const application = await getDB()
    .collection("sellerApplications")
    .find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .limit(1)
    .next();
  res.json({
    application: formatApplication(application),
    sellerStatus: req.user.sellerStatus || null,
    role: req.user.role,
  });
}

export async function submitApplication(req, res) {
  const user = req.user;
  if (user.role === "admin") throw new HttpError(400, "Admins cannot apply as sellers");
  if (user.role === "seller" && user.sellerStatus === "approved") {
    throw new HttpError(400, "You are already an approved seller");
  }
  if (user.role === "seller" && user.sellerStatus === "pending") {
    throw new HttpError(409, "Your seller application is already pending review");
  }

  const data = applicationSchema.parse(req.body || {});
  const db = getDB();
  const pending = await db.collection("sellerApplications").findOne({ userId: user._id, status: "pending" });
  if (pending) throw new HttpError(409, "You already have a seller application pending review");

  const now = new Date();
  const origin = user.role === "seller" ? "signup" : "upgrade";
  const application = {
    userId: user._id,
    origin,
    businessName: data.businessName,
    businessDescription: data.businessDescription,
    nidOrDocument: data.nidOrDocument,
    status: "pending",
    reviewNote: "",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await db.collection("sellerApplications").insertOne(application);
    application._id = result.insertedId;
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "You already have a seller application pending review");
    throw error;
  }

  if (user.role === "seller" && user.sellerStatus === "rejected") {
    await db.collection("users").updateOne(
      { _id: user._id },
      { $set: { sellerStatus: "pending", updatedAt: now } }
    );
  }

  await notifyAdmins({
    type: "seller_application_submitted",
    title: "New seller application",
    message: `${user.name} (${user.email}) applied to become a seller.`,
    link: "/dashboard/admin/sellers",
    metadata: { applicationId: application._id.toString() },
  });

  res.status(201).json({ message: "Seller application submitted for review", application: formatApplication(application) });
}

export { formatApplication };
