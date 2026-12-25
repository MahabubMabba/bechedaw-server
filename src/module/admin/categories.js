import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDB } from "../../config/db.js";
import { HttpError, isValidImageUrl, toObjectId } from "../../utils/helpers.js";
import { formatCategory, listAllCategories } from "../categories/model.js";

const categorySchema = z.object({
  name: z.string().trim().min(2, "Category name must be at least 2 characters").max(40, "Category name is too long"),
  description: z.string().trim().min(5, "Description must be at least 5 characters").max(300, "Description is too long"),
  image: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default("")
    .refine((value) => value === "" || isValidImageUrl(value), "Image must be a valid URL"),
  isActive: z.boolean().optional().default(true),
});

const categoryUpdateSchema = z
  .object({
    name: categorySchema.shape.name.optional(),
    description: categorySchema.shape.description.optional(),
    image: z.string().trim().max(500).refine((value) => value === "" || isValidImageUrl(value), "Image must be a valid URL").optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, "At least one field is required");

export async function getAdminCategories(req, res) {
  res.json({ categories: await listAllCategories() });
}

export async function createCategory(req, res) {
  const data = categorySchema.parse(req.body || {});
  const db = getDB();
  const nameKey = data.name.toLowerCase();
  const existing = await db.collection("categories").findOne({ nameKey });
  if (existing) throw new HttpError(409, "A category with this name already exists");

  const now = new Date();
  const doc = {
    name: data.name,
    nameKey,
    description: data.description,
    image: data.image || "",
    isActive: data.isActive,
    createdAt: now,
    updatedAt: now,
  };
  const result = await db.collection("categories").insertOne(doc);
  res.status(201).json({
    message: "Category created",
    category: formatCategory({ ...doc, _id: result.insertedId }, 0),
  });
}

export async function updateCategory(req, res) {
  const id = toObjectId(req.params.id, "category ID");
  const data = categoryUpdateSchema.parse(req.body || {});
  const db = getDB();
  const category = await db.collection("categories").findOne({ _id: id });
  if (!category) throw new HttpError(404, "Category not found");

  const update = { ...data, updatedAt: new Date() };
  if (data.name) {
    const nameKey = data.name.toLowerCase();
    const duplicate = await db.collection("categories").findOne({ nameKey, _id: { $ne: id } });
    if (duplicate) throw new HttpError(409, "A category with this name already exists");
    update.nameKey = nameKey;
  }

  const updated = await db.collection("categories").findOneAndUpdate({ _id: id }, { $set: update }, { returnDocument: "after" });
  const listingCount = await db.collection("listings").countDocuments({ categoryId: id });
  res.json({ message: "Category updated", category: formatCategory(updated, listingCount) });
}

export async function deleteCategory(req, res) {
  const id = toObjectId(req.params.id, "category ID");
  const db = getDB();
  const category = await db.collection("categories").findOne({ _id: id });
  if (!category) throw new HttpError(404, "Category not found");

  const listingCount = await db.collection("listings").countDocuments({ categoryId: id });
  if (listingCount > 0) {
    throw new HttpError(409, `Cannot delete "${category.name}" because ${listingCount} listing(s) still belong to it. Reassign or remove those listings first.`);
  }

  await db.collection("categories").deleteOne({ _id: id });
  res.json({ message: "Category deleted" });
}
