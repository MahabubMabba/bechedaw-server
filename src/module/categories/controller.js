import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { listPublicCategories, formatCategory } from "./model.js";
import { HttpError, isValidObjectId } from "../../utils/helpers.js";

export async function getPublicCategories(req, res) {
  res.json({ categories: await listPublicCategories() });
}

export async function getPublicCategory(req, res) {
  const { id } = req.params;
  if (!isValidObjectId(id)) throw new HttpError(400, "Invalid category ID");
  const category = await getDB()
    .collection("categories")
    .findOne({ _id: new ObjectId(id), isActive: true }, { projection: { nameKey: 0 } });
  if (!category) throw new HttpError(404, "Category not found");

  const listingCount = await getDB()
    .collection("listings")
    .countDocuments({ categoryId: category._id, status: "approved", isActive: true });

  res.json({ category: formatCategory(category, listingCount) });
}
