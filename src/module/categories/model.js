import { getDB } from "../../config/db.js";

/** Shape a category document for API responses. Mirrors the `id` convention used by every other endpoint. */
export function formatCategory(category, listingCount = 0) {
  if (!category) return null;
  return {
    id: category._id.toString(),
    name: category.name,
    description: category.description,
    image: category.image || "",
    isActive: Boolean(category.isActive),
    listingCount,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

/** Public category list: only active categories, counted by publicly visible listings. */
export function listPublicCategories() {
  return getDB()
    .collection("categories")
    .aggregate([
      { $match: { isActive: true } },
      {
        $lookup: {
          from: "listings",
          let: { categoryId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$categoryId", "$$categoryId"] },
                status: "approved",
                isActive: true,
              },
            },
            { $count: "count" },
          ],
          as: "listingStats",
        },
      },
      {
        $addFields: {
          listingCount: { $ifNull: [{ $arrayElemAt: ["$listingStats.count", 0] }, 0] },
        },
      },
      { $addFields: { id: { $toString: "$_id" } } },
      { $project: { _id: 0, listingStats: 0, nameKey: 0 } },
      { $sort: { listingCount: -1, name: 1 } },
    ])
    .toArray();
}

/** Admin category list: includes inactive categories and counts every listing. */
export function listAllCategories() {
  return getDB()
    .collection("categories")
    .aggregate([
      {
        $lookup: {
          from: "listings",
          let: { categoryId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$categoryId", "$$categoryId"] } } },
            { $count: "count" },
          ],
          as: "listingStats",
        },
      },
      {
        $addFields: {
          listingCount: { $ifNull: [{ $arrayElemAt: ["$listingStats.count", 0] }, 0] },
        },
      },
      { $addFields: { id: { $toString: "$_id" } } },
      { $project: { _id: 0, listingStats: 0, nameKey: 0 } },
      { $sort: { name: 1 } },
    ])
    .toArray();
}
