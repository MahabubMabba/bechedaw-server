import { z } from "zod";
import { getDB } from "../../config/db.js";
import { GEMINI_MODEL, getAiClient, isAiConfigured } from "../../config/gemini.js";
import { HttpError } from "../../utils/helpers.js";
import { hydrateListings } from "../listings/model.js";

const assistantSchema = z.object({
  message: z.string().trim().min(1, "Type a message first").max(500, "Message is too long (max 500 characters)"),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().max(2000),
      })
    )
    .max(10)
    .optional()
    .default([]),
});

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "under", "over", "need", "want", "looking", "find", "show", "have", "from",
  "that", "this", "some", "good", "best", "cheap", "budget", "please", "near", "around", "about", "into",
  "can", "you", "are", "any", "what", "where", "which", "how", "does", "available", "buy", "sell", "used",
  "new", "price", "less", "than", "more", "between", "within", "there", "give", "recommend", "suggest",
]);

function extractKeywords(message) {
  return [
    ...new Set(
      String(message)
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((word) => word.length >= 3 && !STOP_WORDS.has(word) && !/^\d+$/.test(word))
    ),
  ].slice(0, 8);
}

async function getCandidateListings(message) {
  const db = getDB();
  const keywords = extractKeywords(message);
  const base = { status: "approved", isActive: true };

  const queries = [db.collection("listings").find(base).sort({ createdAt: -1 }).limit(25).toArray()];
  if (keywords.length) {
    const regex = new RegExp(keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
    queries.push(
      db.collection("listings").find({ ...base, $or: [{ title: regex }, { description: regex }, { location: regex }] })
        .sort({ views: -1 })
        .limit(40)
        .toArray()
    );
  }
  const results = await Promise.all(queries);
  const unique = new Map();
  for (const doc of results.flat()) unique.set(doc._id.toString(), doc);
  return [...unique.values()].slice(0, 60);
}

function safeParseJson(text) {
  if (!text) return null;
  const cleaned = String(text).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * POST /api/ai/assistant
 * Sends only public, approved listing data to Gemini and validates every
 * recommended listing ID against the real database records before replying.
 */
export async function askAssistant(req, res) {
  const { message, history } = assistantSchema.parse(req.body || {});
  if (!isAiConfigured()) throw new HttpError(503, "The AI assistant is not configured on the server");

  const db = getDB();
  const [categories, candidates] = await Promise.all([
    db.collection("categories").find({ isActive: true }, { projection: { name: 1 } }).sort({ name: 1 }).toArray(),
    getCandidateListings(message),
  ]);

  if (!candidates.length) {
    return res.json({
      reply: "There are no approved listings available right now. Try checking back soon, or explore the categories page to see what is coming in.",
      listings: [],
      categories: [],
      suggestedSearch: "",
    });
  }

  const catalog = candidates.map((listing) => ({
    id: listing._id.toString(),
    title: listing.title,
    price: listing.price,
    currency: "USD",
    condition: listing.condition,
    category: categories.find((c) => c._id.equals(listing.categoryId))?.name || "Uncategorized",
    location: listing.location,
    description: String(listing.description || "").slice(0, 220),
    views: listing.views || 0,
    url: `/listings/${listing._id.toString()}`,
  }));

  const systemInstruction = [
    "You are Bechedaw Assistant, the shopping assistant for Bechedaw.com, a community marketplace for pre-owned goods.",
    "Rules you must never break:",
    "1. Recommend ONLY listings that appear in the CATALOG provided in the user message. Use their exact id values.",
    "2. Never invent products, prices, sellers, availability, ratings, or listing details. If the catalog has no suitable item, say so honestly and suggest a broader search or another category.",
    "3. Prices in the catalog are in USD. Only state prices that appear in the catalog.",
    "4. Help with platform questions: buyers click Buy Now, sign in, confirm shipping details and pay through Stripe Checkout. Order statuses are pending, confirmed (paid), shipped, delivered, cancelled, refunded. Buyers confirm delivery, then can leave one review per delivered order.",
    "5. Sellers need admin approval before creating listings; every new or edited listing is reviewed by an admin before it appears publicly.",
    "6. Be concise (at most 120 words), warm and practical. Mention price, condition and location for top picks.",
    'Return ONLY valid JSON with this exact shape: {"reply":"string","recommendedListingIds":["id"],"suggestedCategories":["category name"],"suggestedSearch":"short search phrase"}.',
    "recommendedListingIds may contain at most 4 ids from the catalog. suggestedCategories must only use category names from the catalog.",
  ].join("\n");

  const contents = history.slice(-8).map((item) => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: [{ text: item.content }],
  }));
  contents.push({
    role: "user",
    parts: [
      {
        text: [
          `CATALOG (${catalog.length} real approved listings):`,
          JSON.stringify(catalog),
          `Available categories: ${categories.map((c) => c.name).join(", ")}`,
          `USER REQUEST: ${message}`,
        ].join("\n"),
      },
    ],
  });

  let response;
  try {
    const ai = getAiClient();
    response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents,
      config: {
        systemInstruction,
        temperature: 0.35,
        maxOutputTokens: 900,
        responseMimeType: "application/json",
      },
    });
  } catch (error) {
    console.error("Gemini assistant error:", String(error?.message || error).slice(0, 300));
    const status = error?.status || error?.code;
    if (status === 429) throw new HttpError(429, "The assistant is handling a lot of requests right now. Please try again in a moment.");
    throw new HttpError(502, "The AI assistant could not answer right now. Please try again shortly.");
  }

  const parsed = safeParseJson(response.text);
  const candidateMap = new Map(candidates.map((listing) => [listing._id.toString(), listing]));
  const categoryNames = categories.map((c) => c.name);
  const lowerCategoryMap = new Map(categoryNames.map((name) => [name.toLowerCase(), name]));

  let reply = typeof parsed?.reply === "string" ? parsed.reply.trim().slice(0, 1500) : "";
  if (!reply) reply = "I could not put together a confident answer. Try rephrasing your request, for example: \"a used laptop under $500\".";

  const recommendedIds = Array.isArray(parsed?.recommendedListingIds)
    ? [...new Set(parsed.recommendedListingIds.map(String))].filter((id) => candidateMap.has(id)).slice(0, 4)
    : [];
  const recommendedDocs = recommendedIds.map((id) => candidateMap.get(id));
  const listings = await hydrateListings(recommendedDocs);

  const suggestedCategories = Array.isArray(parsed?.suggestedCategories)
    ? [...new Set(parsed.suggestedCategories.map(String).map((name) => lowerCategoryMap.get(name.toLowerCase())).filter(Boolean))].slice(0, 4)
    : [];
  const suggestedSearch = typeof parsed?.suggestedSearch === "string" ? parsed.suggestedSearch.trim().slice(0, 80) : "";

  res.json({ reply, listings, categories: suggestedCategories, suggestedSearch });
}
