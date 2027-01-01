import { GoogleGenAI } from "@google/genai";

export const MODELS = {
  DECISION: "gemini-decision-2",
  PATCH_PRIMARY: "gemini-helium",
  PATCH_CASCADE: [
    "gemini-helium",
    "gemini-4-hydrogen",
    "gemini-3.5-flash-lite",
    "gemma-4-31b-it",
    "gemma-4-26b-a4b-it",
  ] as const,
  TTS: "gemini-3.8-flash-lite-tts",
  TTS_CASCADE: [
    "gemini-3.8-flash-lite-tts",
    "gemini-3.8-flash-tts",
  ] as const,
} as const;

export type PatchModel = (typeof MODELS.PATCH_CASCADE)[number];

export const ALLOWED_MODELS = new Set<string>([
  MODELS.DECISION,
  ...MODELS.PATCH_CASCADE,
  MODELS.TTS,
  ...MODELS.TTS_CASCADE,
]);

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

function readApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY;
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Returns true when a non-empty GEMINI_API_KEY is present in the server environment.
 * Never exposes the key value, length, or prefix.
 */
export function isGeminiConfigured(): boolean {
  return readApiKey() !== null;
}

/**
 * Returns a configured GoogleGenAI v1beta client singleton, or null when unconfigured.
 * Server-side only.
 */
export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = readApiKey();
  if (!apiKey) {
    cachedClient = null;
    cachedApiKey = null;
    return null;
  }

  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }

  cachedApiKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      apiVersion: "v1beta",
    },
  });

  return cachedClient;
}
