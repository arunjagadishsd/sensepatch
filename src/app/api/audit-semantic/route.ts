import { NextResponse } from "next/server";
import { z } from "zod";
import { corsPreflight, withCors } from "@/lib/cors";
import type { Decisions } from "@google/genai";
import { getGeminiClient, isGeminiConfigured, MODELS } from "@/lib/gemini/client";
import {
  getCachedValue,
  hashContent,
  setCachedValue,
} from "@/lib/gemini/cascade";
import {
  buildDecisionQuestions,
  enforceTokenBudget,
  getApplicableGates,
  WCAG_GATES,
  type WcagGateDefinition,
} from "@/lib/wcag-gates";
import type { SemanticGateItem, SemanticGateResult } from "@/types/audit";

const AuditSemanticRequestSchema = z.object({
  compactA11yTree: z.string().min(1).max(20000),
  imageBase64: z.string().min(1).max(6_000_000).optional(),
  imageMimeType: z
    .enum(["image/png", "image/jpeg", "image/webp", "image/gif"])
    .optional(),
  presetId: z.string().max(64).optional(),
  htmlHash: z.string().max(128).optional(),
  features: z
    .object({
      hasForms: z.boolean(),
      hasModals: z.boolean(),
      hasImages: z.boolean(),
      hasLinks: z.boolean(),
      hasDeadlines: z.boolean(),
      hasColorDots: z.boolean(),
      hasImagePlaceholder: z.boolean().optional(),
      hasHeadingPlaceholder: z.boolean().optional(),
      hasLinkPlaceholder: z.boolean().optional(),
      hasButtonPlaceholder: z.boolean().optional(),
    })
    .optional(),
});

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : "Semantic audit failed.";
  // Scrub anything that looks like an API key just in case.
  return raw.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]").slice(0, 300);
}

function stripDataUrlPrefix(base64: string): {
  data: string;
  mimeType?: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
} {
  const match = base64.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([\s\S]+)$/i);
  if (!match) return { data: base64.trim() };
  return {
    mimeType: match[1].toLowerCase() as
      | "image/png"
      | "image/jpeg"
      | "image/webp"
      | "image/gif",
    data: match[2].trim(),
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function parseGateAnswer(
  gate: WcagGateDefinition,
  rawAnswer: unknown,
): SemanticGateItem {
  const answer =
    rawAnswer && typeof rawAnswer === "object"
      ? (rawAnswer as Record<string, unknown>)
      : {};

  if (gate.type === "noul") {
    const rawProb =
      typeof answer.noul === "number"
        ? answer.noul
        : typeof answer.noul === "boolean"
          ? answer.noul
            ? 1
            : 0
          : typeof answer.probability === "number"
            ? answer.probability
            : 0.5;
    const probability = clamp01(rawProb);
    const passed = probability >= 0.5;
    const pct = Math.round(probability * 100);
    const confidence =
      typeof answer.confidence === "number"
        ? Math.round(clamp01(answer.confidence) * 100)
        : null;

    return {
      id: gate.id,
      wcagCriterion: gate.wcagCriterion,
      label: gate.label,
      category: gate.category,
      type: "noul",
      probability,
      passed,
      severity: gate.severity,
      reason: passed
        ? `Passed (${pct}% compliant${confidence !== null ? `, ${confidence}% confidence` : ""})`
        : `${gate.falseDescription ?? "Accessibility issue detected."} (${pct}% compliant)`,
    };
  }

  // Score rubric (0..3)
  let rawScore = 1.5;
  if (typeof answer.score === "number" && Number.isFinite(answer.score)) {
    rawScore = answer.score;
  } else if (
    Array.isArray(answer.probabilities) &&
    answer.probabilities.length > 0
  ) {
    // Expected value across rubric levels if only probabilities are present.
    let expected = 0;
    let totalP = 0;
    for (let i = 0; i < answer.probabilities.length; i++) {
      const p = Number(answer.probabilities[i]);
      if (Number.isFinite(p)) {
        expected += i * p;
        totalP += p;
      }
    }
    rawScore = totalP > 0 ? expected / totalP : 1.5;
  }

  const clampedScore = Math.min(3, Math.max(0, rawScore));
  const roundedScore = Math.round(clampedScore * 100) / 100;
  const probability = clamp01(clampedScore / 3);
  const passed = clampedScore >= 2;
  const levelIndex = passed
    ? Math.min(3, Math.max(2, Math.round(clampedScore)))
    : Math.min(1, Math.max(0, Math.floor(clampedScore)));
  const legendText =
    gate.scoreCriteria?.[levelIndex] ??
    `Score ${roundedScore.toFixed(1)}/3`;

  return {
    id: gate.id,
    wcagCriterion: gate.wcagCriterion,
    label: gate.label,
    category: gate.category,
    type: "score",
    probability,
    score: roundedScore,
    passed,
    severity: gate.severity,
    reason: `Score ${roundedScore.toFixed(1)}/3 — ${legendText}`,
  };
}

export async function OPTIONS(): Promise<NextResponse> {
  return corsPreflight();
}

export async function POST(
  request: Request,
): Promise<NextResponse<SemanticGateResult | { error: string }>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return withCors(NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }));
  }

  const parsed = AuditSemanticRequestSchema.safeParse(body);
  if (!parsed.success) {
    return withCors(NextResponse.json(
      { error: "Invalid request payload for semantic audit." },
      { status: 400 },
    ));
  }

  if (!isGeminiConfigured()) {
    return withCors(NextResponse.json(
      {
        configured: false,
        model: MODELS.DECISION,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        mode: "unconfigured",
        cacheHit: false,
        gates: [],
        failingGateIds: [],
        overallScore: 0,
      },
      { status: 200 },
    ));
  }

  const client = getGeminiClient();
  if (!client) {
    return withCors(NextResponse.json(
      {
        configured: false,
        model: MODELS.DECISION,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        mode: "unconfigured",
        cacheHit: false,
        gates: [],
        failingGateIds: [],
        overallScore: 0,
      },
      { status: 200 },
    ));
  }

  const { compactA11yTree, imageBase64, imageMimeType, presetId, htmlHash, features } =
    parsed.data;

  const strippedImage = imageBase64 ? stripDataUrlPrefix(imageBase64) : null;
  const hasImage = Boolean(strippedImage && strippedImage.data.length > 0);
  const mode: SemanticGateResult["mode"] = hasImage
    ? "multimodal"
    : "a11y-tree-only";

  const budget = enforceTokenBudget(compactA11yTree, hasImage);
  const applicableGates = getApplicableGates(features);
  const skippedGateCount = WCAG_GATES.length - applicableGates.length;

  const cacheKey = hashContent({
    v: 2,
    model: MODELS.DECISION,
    presetId: presetId ?? null,
    htmlHash: htmlHash ?? null,
    mode,
    trimmedTree: budget.trimmedTree,
    imageHash: strippedImage ? hashContent(strippedImage.data) : null,
    features: features ?? null,
  });

  const cached = getCachedValue<SemanticGateResult>(cacheKey);
  if (cached) {
    return withCors(NextResponse.json(
      {
        ...cached,
        cacheHit: true,
      },
      { status: 200 },
    ));
  }

  const input: Array<Decisions.DecisionInputContent> = [];
  if (strippedImage && strippedImage.data.length > 0) {
    input.push({
      type: "image",
      data: strippedImage.data,
      mime_type: strippedImage.mimeType ?? imageMimeType ?? "image/png",
      resolution: "low",
    });
  }
  input.push({
    type: "text",
    text: `Audit this UI snapshot for WCAG 2.2 AA semantic accessibility.\nMode: ${mode}\nCompact A11y Tree:\n${budget.trimmedTree}`,
  });

  const questions = buildDecisionQuestions(applicableGates);
  const startedAt = Date.now();

  try {
    const response = await client.decisions.create({
      model: MODELS.DECISION,
      input,
      questions,
    });
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const answers = response.answers ?? {};

    const gates: SemanticGateItem[] = applicableGates.map((gate) =>
      parseGateAnswer(gate, answers[gate.id]),
    );
    const failingGateIds = gates
      .filter((gate) => !gate.passed)
      .map((gate) => gate.id);

    const overallScore =
      gates.length > 0
        ? Math.round(
            (gates.reduce((sum, gate) => sum + gate.probability, 0) /
              gates.length) *
              100,
          )
        : 0;

    const usage = response.usage as
      | {
          total_input_tokens?: number;
          total_output_tokens?: number;
        }
      | undefined;

    const result: SemanticGateResult = {
      configured: true,
      model: MODELS.DECISION,
      latencyMs,
      inputTokens:
        typeof usage?.total_input_tokens === "number"
          ? usage.total_input_tokens
          : budget.estimatedTotalTokens,
      outputTokens:
        typeof usage?.total_output_tokens === "number"
          ? usage.total_output_tokens
          : 0,
      mode,
      cacheHit: false,
      gates,
      failingGateIds,
      overallScore,
      skippedGateCount,
    };

    setCachedValue(cacheKey, result);
    return withCors(NextResponse.json(result, { status: 200 }));
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    return withCors(NextResponse.json(
      {
        configured: true,
        model: MODELS.DECISION,
        latencyMs,
        inputTokens: budget.estimatedTotalTokens,
        outputTokens: 0,
        mode,
        cacheHit: false,
        gates: [],
        failingGateIds: [],
        overallScore: 0,
        error: sanitizeErrorMessage(err),
      },
      { status: 502 },
    ));
  }
}
