import { createHash } from "node:crypto";
import { MODELS, type PatchModel } from "./client";

export const MAX_CACHE_ENTRIES = 64;
export const GEMMA_MAX_TOKENS = 2500;
export const GEMMA_MAX_CHARS = GEMMA_MAX_TOKENS * 4;
const MAX_RETRIES_PER_TIER = 2;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 2000;

const lruCache = new Map<string, unknown>();

/**
 * Produces a deterministic SHA-256 content hash for LRU cache keys.
 */
export function hashContent(input: unknown): string {
  const serialized =
    typeof input === "string" ? input : JSON.stringify(input ?? null);
  return createHash("sha256").update(serialized).digest("hex");
}

/**
 * Retrieves an entry from the bounded in-memory LRU cache and refreshes its recency.
 */
export function getCachedValue<T>(key: string): T | undefined {
  if (!lruCache.has(key)) return undefined;
  const value = lruCache.get(key) as T;
  // Refresh LRU order: delete and re-insert at tail.
  lruCache.delete(key);
  lruCache.set(key, value);
  return value;
}

/**
 * Stores an entry in the bounded in-memory LRU cache (max 64 entries).
 */
export function setCachedValue<T>(key: string, value: T): void {
  if (lruCache.has(key)) {
    lruCache.delete(key);
  }
  lruCache.set(key, value);

  while (lruCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = lruCache.keys().next().value;
    if (oldestKey === undefined) break;
    lruCache.delete(oldestKey);
  }
}

export function isGemmaModel(model: string): boolean {
  return model.startsWith("gemma-");
}

/**
 * Auto-trims prompts for Gemma 4 fallback tiers so they stay within <= 2,500 tokens (~10,000 chars).
 * Keeps the opening instructions and the trailing payload/schema requirements intact.
 */
export function trimForGemma(
  prompt: string,
  maxChars: number = GEMMA_MAX_CHARS,
): string {
  if (prompt.length <= maxChars) return prompt;

  const marker = "\n\n...[truncated for Gemma 4 context budget]...\n\n";
  const budget = Math.max(200, maxChars - marker.length);
  const headChars = Math.floor(budget * 0.65);
  const tailChars = budget - headChars;

  return `${prompt.slice(0, headChars)}${marker}${prompt.slice(-tailChars)}`;
}

function extractStatusCode(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const record = err as Record<string, unknown>;
  for (const key of ["status", "statusCode", "code"]) {
    const val = record[key];
    if (typeof val === "number") return val;
    if (typeof val === "string") {
      const parsed = Number.parseInt(val, 10);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  if (record.response && typeof record.response === "object") {
    const resp = record.response as Record<string, unknown>;
    if (typeof resp.status === "number") return resp.status;
  }
  return null;
}

export function isRetryableCascadeError(err: unknown): boolean {
  const status = extractStatusCode(err);
  if (status === 429 || status === 503) return true;

  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : String(err ?? "");
  const normalized = message.toLowerCase();

  return (
    normalized.includes("429") ||
    normalized.includes("503") ||
    normalized.includes("resource_exhausted") ||
    normalized.includes("unavailable") ||
    normalized.includes("rate limit") ||
    normalized.includes("quota") ||
    normalized.includes("overloaded") ||
    normalized.includes("too many requests")
  );
}

function computeJitteredBackoffMs(attempt: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempt));
  const jitter = Math.floor(Math.random() * Math.max(50, exp * 0.4));
  return Math.min(MAX_BACKOFF_MS, exp + jitter);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface CascadeContext {
  model: PatchModel;
  isGemma: boolean;
  tierIndex: number;
  attempt: number;
}

export interface CascadeOptions<T> {
  models?: readonly PatchModel[];
  maxRetriesPerTier?: number;
  execute: (ctx: CascadeContext) => Promise<T>;
}

export interface CascadeResult<T> {
  result: T;
  model: PatchModel;
  fallbackTier?: string;
  attempts: number;
}

/**
 * Executes a model call across the configured cascade on 429/503 with bounded jittered backoff.
 * Default order: gemini-helium -> gemini-4-hydrogen -> gemini-3.5-flash-lite -> gemma-4-31b-it -> gemma-4-26b-a4b-it.
 */
export async function runWithModelCascade<T>(
  options: CascadeOptions<T>,
): Promise<CascadeResult<T>> {
  const models = options.models ?? MODELS.PATCH_CASCADE;
  const maxRetries = options.maxRetriesPerTier ?? MAX_RETRIES_PER_TIER;
  let totalAttempts = 0;
  let lastError: unknown;

  for (let tierIndex = 0; tierIndex < models.length; tierIndex++) {
    const model = models[tierIndex];
    const isGemma = isGemmaModel(model);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      totalAttempts += 1;
      try {
        const result = await options.execute({
          model,
          isGemma,
          tierIndex,
          attempt,
        });
        return {
          result,
          model,
          fallbackTier: tierIndex > 0 ? `tier-${tierIndex + 1}:${model}` : undefined,
          attempts: totalAttempts,
        };
      } catch (err) {
        lastError = err;
        const retryable = isRetryableCascadeError(err);
        if (!retryable) {
          throw err;
        }
        if (attempt < maxRetries) {
          await sleep(computeJitteredBackoffMs(attempt));
          continue;
        }
        // Exhausted retries for this tier — fall through to next model tier.
        break;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All model cascade tiers failed.");
}
