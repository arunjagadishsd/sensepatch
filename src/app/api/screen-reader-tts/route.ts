import { NextResponse } from "next/server";
import { z } from "zod";
import { getGeminiClient, isGeminiConfigured, MODELS } from "@/lib/gemini/client";
import type { ScreenReaderTtsResponse } from "@/types/audit";

const ScreenReaderTtsRequestSchema = z.object({
  text: z.string().min(1).max(2000),
  voice: z.string().max(64).optional(),
});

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

export async function POST(
  request: Request,
): Promise<NextResponse<ScreenReaderTtsResponse | { error: string }>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = ScreenReaderTtsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload for screen reader TTS." },
      { status: 400 },
    );
  }

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        fallback: "web_speech",
        reason: "GEMINI_API_KEY is not configured.",
      },
      { status: 200 },
    );
  }

  const client = getGeminiClient();
  if (!client) {
    return NextResponse.json(
      {
        configured: false,
        fallback: "web_speech",
        reason: "GEMINI_API_KEY is not configured.",
      },
      { status: 200 },
    );
  }

  const { text, voice } = parsed.data;
  const startedAt = Date.now();

  try {
    const interaction = await client.interactions.create({
      model: MODELS.TTS,
      input: text,
      response_modalities: ["AUDIO"],
      ...(voice
        ? {
            generation_config: {
              speech_config: [{ voice }],
            },
          }
        : {}),
    });

    const latencyMs = Math.max(1, Date.now() - startedAt);
    const extracted = extractAudioFromInteraction(interaction);

    if (!extracted) {
      return NextResponse.json(
        {
          configured: true,
          model: MODELS.TTS,
          latencyMs,
          fallback: "web_speech",
          reason: "No audio payload returned by Gemini TTS; falling back to Web Speech.",
        },
        { status: 200 },
      );
    }

    return NextResponse.json(
      {
        configured: true,
        model: MODELS.TTS,
        audioBase64: extracted.audioBase64,
        mimeType: extracted.mimeType,
        latencyMs,
      },
      { status: 200 },
    );
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    return NextResponse.json(
      {
        configured: true,
        model: MODELS.TTS,
        latencyMs,
        fallback: "web_speech",
        reason: sanitizeErrorMessage(err),
      },
      { status: 200 },
    );
  }
}
