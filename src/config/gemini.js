import { GoogleGenAI } from "@google/genai";

// Gemini model used by the shopping assistant. Override with GEMINI_MODEL if needed.
export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

let aiClient;

export function isAiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

export function getAiClient() {
  if (!process.env.GEMINI_API_KEY) {
    const error = new Error("The AI assistant is not configured on the server");
    error.status = 503;
    throw error;
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return aiClient;
}
