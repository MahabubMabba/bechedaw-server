import { z } from "zod";
import { getDB } from "../../config/db.js";
import {
  HttpError,
  isValidImageUrl,
  publicUser,
} from "../../utils/helpers.js";

const profileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(60, "Name is too long"),
  phone: z
    .string()
    .trim()
    .max(30, "Phone number is too long")
    .regex(/^[0-9+\-\s()]*$/, "Phone number contains invalid characters")
    .optional()
    .default(""),
  address: z.string().trim().max(250, "Address is too long").optional().default(""),
  image: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default("")
    .refine((value) => value === "" || isValidImageUrl(value), "Profile image must be a valid image URL"),
  businessName: z.string().trim().max(80, "Business name is too long").optional(),
  businessDescription: z.string().trim().max(1000, "Business description is too long").optional(),
});

export async function getMe(req, res) {
  const user = await getDB().collection("users").findOne({ _id: req.user._id });
  if (!user) throw new HttpError(404, "User not found");
  res.json({ user: publicUser(user) });
}

export async function updateMe(req, res) {
  const data = profileSchema.parse(req.body || {});
  const update = {
    name: data.name,
    phone: data.phone,
    address: data.address,
    image: data.image || null,
    updatedAt: new Date(),
  };

  // Business details belong to approved sellers only.
  if (req.user.role === "seller" && req.user.sellerStatus === "approved") {
    if (data.businessName !== undefined) {
      if (data.businessName.length < 2) throw new HttpError(400, "Business name must be at least 2 characters");
      update.businessName = data.businessName;
    }
    if (data.businessDescription !== undefined) update.businessDescription = data.businessDescription;
  }

  const result = await getDB()
    .collection("users")
    .findOneAndUpdate({ _id: req.user._id }, { $set: update }, { returnDocument: "after" });
  if (!result) throw new HttpError(404, "User not found");
  res.json({ message: "Profile updated", user: publicUser(result) });
}
