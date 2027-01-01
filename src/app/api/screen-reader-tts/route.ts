import { NextResponse } from "next/server";
import { z } from "zod";
import { corsPreflight, withCors } from "@/lib/cors";
import { getGeminiClient, isGeminiConfigured, MODELS } from "@/lib/gemini/client";
import {
  getCachedValue,
  hashContent,
  setCachedValue,
} from "@/lib/gemini/cascade";
import type { ScreenReaderTtsResponse } from "@/types/audit";

const ScreenReaderTtsRequestSchema = z.object({
  text: z.string().min(1).max(2000),
  voice: z.string().max(64).optional(),
});

const TTS_TIMEOUT_MS = 9000;
const ttsModelCooldowns = new Map<string, { until: number; reason: string }>();

export function resetTtsCooldown(): void {
  ttsModelCooldowns.clear();
}

function getTtsCandidateModels(): readonly string[] {
  const cascade = (MODELS as { TTS_CASCADE?: readonly string[] }).TTS_CASCADE;
  if (Array.isArray(cascade) && cascade.length > 0) {
    return cascade;
  }
  return [MODELS.TTS];
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : "TTS synthesis failed.";
  return raw.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]").slice(0, 240);
}

interface ExtractedAudio {
  audioBase64: string;
  mimeType: string;
}

function extractAudioFromInteraction(interaction: unknown): ExtractedAudio | null {
  if (!interaction || typeof interaction !== "object") return null;
  const record = interaction as Record<string, unknown>;

  // Official @google/genai v3.12+ Interactions API convenience field
  if (record.output_audio && typeof record.output_audio === "object") {
    const audio = record.output_audio as Record<string, unknown>;
    if (typeof audio.data === "string" && audio.data.length > 0) {
      return {
        audioBase64: audio.data,
        mimeType:
          typeof audio.mime_type === "string"
            ? audio.mime_type
            : typeof audio.mimeType === "string"
              ? audio.mimeType
              : "audio/wav",
      };
    }
  }

  // Official @google/genai v3.12+ Interactions API `steps` array
  if (Array.isArray(record.steps)) {
    for (const step of record.steps) {
      if (!step || typeof step !== "object") continue;
      const s = step as Record<string, unknown>;
      if (s.type !== "model_output" || !Array.isArray(s.content)) continue;
      for (const item of s.content) {
        if (!item || typeof item !== "object") continue;
        const c = item as Record<string, unknown>;
        if (c.type === "audio" && typeof c.data === "string" && c.data.length > 0) {
          return {
            audioBase64: c.data,
            mimeType:
              typeof c.mime_type === "string"
                ? c.mime_type
                : typeof c.mimeType === "string"
                  ? c.mimeType
                  : "audio/wav",
          };
        }
      }
    }
  }

  // Direct audio object on interaction
  if (record.audio && typeof record.audio === "object") {
    const audio = record.audio as Record<string, unknown>;
    if (typeof audio.data === "string" && audio.data.length > 0) {
      return {
        audioBase64: audio.data,
        mimeType:
          typeof audio.mime_type === "string"
            ? audio.mime_type
            : typeof audio.mimeType === "string"
              ? audio.mimeType
              : "audio/wav",
      };
    }
  }

  // Standard Interactions API `outputs` array
  if (Array.isArray(record.outputs)) {
    for (const item of record.outputs) {
      if (!item || typeof item !== "object") continue;
      const out = item as Record<string, unknown>;
      if (out.type === "audio" && typeof out.data === "string" && out.data.length > 0) {
        return {
          audioBase64: out.data,
          mimeType:
            typeof out.mime_type === "string"
              ? out.mime_type
              : typeof out.mimeType === "string"
                ? out.mimeType
                : "audio/wav",
        };
      }
      if (out.inline_data && typeof out.inline_data === "object") {
        const inline = out.inline_data as Record<string, unknown>;
        if (typeof inline.data === "string" && inline.data.length > 0) {
          return {
            audioBase64: inline.data,
            mimeType:
              typeof inline.mime_type === "string"
                ? inline.mime_type
                : "audio/wav",
          };
        }
      }
    }
  }

  // Fallback candidates -> content -> parts -> inlineData / inline_data
  if (Array.isArray(record.candidates)) {
    for (const cand of record.candidates) {
      if (!cand || typeof cand !== "object") continue;
      const content = (cand as Record<string, unknown>).content;
      if (!content || typeof content !== "object") continue;
      const parts = (content as Record<string, unknown>).parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (!part || typeof part !== "object") continue;
        const p = part as Record<string, unknown>;
        const inline = (p.inlineData ?? p.inline_data) as
          | Record<string, unknown>
          | undefined;
        if (inline && typeof inline.data === "string" && inline.data.length > 0) {
          return {
            audioBase64: inline.data,
            mimeType:
              typeof inline.mimeType === "string"
                ? inline.mimeType
                : typeof inline.mime_type === "string"
                  ? inline.mime_type
                  : "audio/wav",
          };
        }
      }
    }
  }

  return null;
}

export function ensureBrowserPlayableAudio(
  audioBase64: string,
  mimeType: string,
): ExtractedAudio {
  const normalizedMime = (mimeType || "audio/wav").trim();
  const buffer = Buffer.from(audioBase64, "base64");

  // Leave already-framed container formats untouched.
  if (buffer.length >= 4) {
    const magic4 = buffer.subarray(0, 4).toString("ascii");
    if (
      magic4 === "RIFF" ||
      magic4 === "OggS" ||
      magic4 === "fLaC" ||
      magic4.startsWith("ID3") ||
      (buffer[0] === 0xff &&
        (buffer[1] === 0xfb || buffer[1] === 0xf3 || buffer[1] === 0xf2))
    ) {
      return {
        audioBase64,
        mimeType: normalizedMime,
      };
    }
  }

  // Wrap raw linear PCM (e.g. audio/L16;codec=pcm;rate=24000) in a 44-byte RIFF/WAVE header.
  const rateMatch = normalizedMime.match(/rate\s*=\s*(\d+)/i);
  const sampleRate = rateMatch ? Number.parseInt(rateMatch[1], 10) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = buffer.length;

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // Audio format = PCM (1)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);

  return {
    audioBase64: Buffer.concat([header, buffer]).toString("base64"),
    mimeType: "audio/wav",
  };
}

export async function OPTIONS(): Promise<NextResponse> {
  return corsPreflight();
}

export async function POST(
  request: Request,
): Promise<NextResponse<ScreenReaderTtsResponse | { error: string }>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return withCors(NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }));
  }

  const parsed = ScreenReaderTtsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return withCors(NextResponse.json(
      { error: "Invalid request payload for screen reader TTS." },
      { status: 400 },
    ));
  }

  if (!isGeminiConfigured()) {
    return withCors(NextResponse.json(
      {
        configured: false,
        model: MODELS.TTS,
        latencyMs: 0,
        fallback: "web_speech",
        reason: "GEMINI_API_KEY is not configured.",
      },
      { status: 200 },
    ));
  }

  const client = getGeminiClient();
  if (!client) {
    return withCors(NextResponse.json(
      {
        configured: false,
        model: MODELS.TTS,
        latencyMs: 0,
        fallback: "web_speech",
        reason: "GEMINI_API_KEY is not configured.",
      },
      { status: 200 },
    ));
  }

  const { text, voice } = parsed.data;
  const cacheKey = hashContent({
    v: 2,
    voice: voice ?? null,
    text,
  });

  const cached = getCachedValue<ScreenReaderTtsResponse>(cacheKey);
  if (cached) {
    return withCors(NextResponse.json(
      {
        ...cached,
        model: cached.model ?? MODELS.TTS,
        latencyMs: 1,
      },
      { status: 200 },
    ));
  }

  const candidateModels = getTtsCandidateModels();
  const startedAt = Date.now();
  let lastAttemptedModel = candidateModels[0] ?? MODELS.TTS;
  let lastReason =
    "Gemini TTS quota cooldown active; using instant browser speech.";

  for (const model of candidateModels) {
    const cooldown = ttsModelCooldowns.get(model);
    if (cooldown && Date.now() < cooldown.until) {
      lastAttemptedModel = model;
      lastReason = cooldown.reason || lastReason;
      continue;
    }

    lastAttemptedModel = model;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const createPromise = client.interactions.create(
        {
          model,
          input: text,
          response_modalities: ["audio"],
          ...(voice
            ? {
                generation_config: {
                  speech_config: [{ voice }],
                },
              }
            : {}),
        },
        {
          maxRetries: 0,
          retries: { strategy: "attempt-count-backoff", maxRetries: 0 },
          timeout_ms: TTS_TIMEOUT_MS,
        },
      );

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(`Gemini TTS timed out after ${TTS_TIMEOUT_MS}ms`));
        }, TTS_TIMEOUT_MS);
      });

      const interaction = await Promise.race([createPromise, timeoutPromise]);
      if (timeoutId !== undefined) clearTimeout(timeoutId);

      const latencyMs = Math.max(1, Date.now() - startedAt);
      const extracted = extractAudioFromInteraction(interaction);

      if (!extracted) {
        lastReason = "No audio payload returned by Gemini TTS; falling back to Web Speech.";
        continue;
      }

      const playable = ensureBrowserPlayableAudio(
        extracted.audioBase64,
        extracted.mimeType,
      );

      const responsePayload: ScreenReaderTtsResponse = {
        configured: true,
        model,
        audioBase64: playable.audioBase64,
        mimeType: playable.mimeType,
        latencyMs,
      };

      setCachedValue(cacheKey, responsePayload);
      return withCors(NextResponse.json(responsePayload, { status: 200 }));
    } catch (err) {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      const reason = sanitizeErrorMessage(err);
      lastReason = reason;
      const statusCode =
        err && typeof err === "object" && "status" in err
          ? (err as { status?: number }).status
          : undefined;
      const isQuotaOrRateLimit =
        statusCode === 429 || /429|rate limit|quota/i.test(reason);
      const isTimeout = /timed out/i.test(reason);
      if (isQuotaOrRateLimit || isTimeout) {
        const isDailyQuota = /per day|daily/i.test(reason);
        ttsModelCooldowns.set(model, {
          until: Date.now() + (isDailyQuota ? 10 * 60_000 : 60_000),
          reason,
        });
      }
    }
  }

  return withCors(NextResponse.json(
    {
      configured: true,
      model: lastAttemptedModel,
      latencyMs: Math.max(1, Date.now() - startedAt),
      fallback: "web_speech",
      reason: lastReason,
    },
    { status: 200 },
  ));
}
