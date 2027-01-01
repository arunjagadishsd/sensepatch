import { connection, NextResponse } from "next/server";
import { corsPreflight, withCors } from "@/lib/cors";
import { isGeminiConfigured } from "@/lib/gemini/client";
import type { HealthResponse } from "@/types/audit";

export async function OPTIONS(): Promise<NextResponse> {
  return corsPreflight();
}

/**
 * Returns only whether GEMINI_API_KEY is configured server-side.
 * Never exposes key length, prefix, or environment variable contents.
 */
export async function GET(): Promise<NextResponse<HealthResponse>> {
  try {
    await connection();
  } catch {
    // Allows direct unit testing outside a Next.js request context.
  }

  return withCors(
    NextResponse.json({ configured: isGeminiConfigured() }, { status: 200 }),
  );
}
