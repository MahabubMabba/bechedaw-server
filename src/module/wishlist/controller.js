import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { HttpError, toObjectId } from "../../utils/helpers.js";
import { hydrateListings } from "../listings/model.js";

async function getWishlistItems(userId) {
  const db = getDB();
  const user = await db.collection("users").findOne({ _id: userId }, { projection: { wishlist: 1 } });
  const ids = (user?.wishlist || []).filter(Boolean);
  if (!ids.length) return [];
  const docs = await db.collection("listings").find({ _id: { $in: ids } }).toArray();
  const hydrated = await hydrateListings(docs);
  // Keep newest saved items first.
  const order = new Map(ids.map((id, index) => [id.toString(), index]));
  return hydrated.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export async function getWishlist(req, res) {
  res.json({ items: await getWishlistItems(req.user._id) });
}

export async function addToWishlist(req, res) {
  const listingId = toObjectId(req.params.listingId, "listing ID");
  const db = getDB();
  const listing = await db.collection("listings").findOne({
    _id: listingId,
    status: "approved",
    isActive: true,
  });
  if (!listing) throw new HttpError(404, "Listing is not available");

  await db.collection("users").updateOne(
    { _id: req.user._id },
    { $addToSet: { wishlist: listingId }, $set: { updatedAt: new Date() } }
  );
  res.status(201).json({ message: "Saved to your wishlist", items: await getWishlistItems(req.user._id) });
}

export async function removeFromWishlist(req, res) {
  const listingId = toObjectId(req.params.listingId, "listing ID");
  await getDB().collection("users").updateOne(
    { _id: req.user._id },
    { $pull: { wishlist: listingId }, $set: { updatedAt: new Date() } }
  );
  res.json({ message: "Removed from your wishlist", items: await getWishlistItems(req.user._id) });
}
