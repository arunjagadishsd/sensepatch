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
  estimateTokens,
  ESTIMATED_IMAGE_TOKENS,
  ESTIMATED_QUESTIONS_TOKENS,
  MAX_DECISION_INPUT_TOKENS,
  getApplicableGates,
  WCAG_GATES,
  type WcagGateDefinition,
} from "@/lib/wcag-gates";
import { reconcileSemanticGates } from "@/lib/semantic-reconciler";
import type { SemanticGateItem, SemanticGateResult } from "@/types/audit";

const ModalVerificationSchema = z.object({
  selector: z.string(),
  hasFocusableClose: z.boolean(),
  escapeCloses: z.boolean(),
  focusContainment: z.boolean(),
  noEscapeTrap: z.boolean(),
});

const DeterministicFactsSchema = z.object({
  axeViolationIds: z.array(z.string()),
  hasMainLandmark: z.boolean(),
  landmarks: z.array(z.string()),
  hasH1: z.boolean(),
  headingCount: z.number(),
  headingSkipCount: z.number(),
  linkCount: z.number(),
  ambiguousLinks: z.array(z.string()),
  duplicateGenericLinks: z.array(z.string()),
  rawUrlLinks: z.array(z.string()),
  inputCount: z.number(),
  labeledInputCount: z.number(),
  unlabeledInputs: z.array(z.string()),
  placeholderOnlyInputs: z.array(z.string()),
  imageCount: z.number(),
  missingAltImages: z.array(z.string()),
  filenameAltImages: z.array(z.string()),
  genericAltImages: z.array(z.string()),
  descriptiveAltImages: z.array(z.string()),
  hasFigureCaptionOrDataTable: z.boolean(),
  nonSemanticClickables: z.array(z.string()),
  namelessControls: z.array(z.string()),
  unhiddenDecorativeCount: z.number(),
  emptyColorDotCount: z.number(),
  positiveTabindexCount: z.number(),
  visualOrderMismatchCount: z.number(),
  modalCount: z.number(),
  modalBareGlyphCloseCount: z.number(),
  focusTrapCount: z.number(),
  modalVerification: z.array(ModalVerificationSchema),
});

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
      hasInteractiveControls: z.boolean().optional(),
      hasActionControls: z.boolean().optional(),
      hasExternalOrDownloadLinks: z.boolean().optional(),
      hasDecorativeGraphics: z.boolean().optional(),
      hasIconControls: z.boolean().optional(),
      hasImagePlaceholder: z.boolean().optional(),
      hasHeadingPlaceholder: z.boolean().optional(),
      hasLinkPlaceholder: z.boolean().optional(),
      hasButtonPlaceholder: z.boolean().optional(),
      hasElementFocusTrap: z.boolean().optional(),
      hasConstrainedInputsOrErrors: z.boolean().optional(),
    })
    .optional(),
  deterministicFacts: DeterministicFactsSchema.optional(),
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

interface TreeSignals {
  landmarksLine?: string;
  ambiguousLinks: string[];
  namelessControls: string[];
  colorOnlyStatus?: string;
  noAltImages: string[];
  filenameAltImages: string[];
  genericAltImages: string[];
  modalTraps: string[];
  modalEscapeBlocks: string[];
  modalNonfocusableClose: string[];
  placeholderOnlyFields: string[];
  labeledFields: string[];
  nonSemanticClickables: string[];
  rawUrlLinks: string[];
  duplicateGenericLink?: string;
}

function normalizeSignalLine(line: string): string {
  return line.replace(/\s+/g, " ").trim().slice(0, 120);
}

function extractTreeSignals(tree: string): TreeSignals {
  const signals: TreeSignals = {
    ambiguousLinks: [],
    namelessControls: [],
    noAltImages: [],
    filenameAltImages: [],
    genericAltImages: [],
    modalTraps: [],
    modalEscapeBlocks: [],
    modalNonfocusableClose: [],
    placeholderOnlyFields: [],
    labeledFields: [],
    nonSemanticClickables: [],
    rawUrlLinks: [],
  };

  const genericLabels = new Map<string, string>();
  const lines = tree
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const rawLine of lines) {
    const line = normalizeSignalLine(rawLine);
    const landmarkMatch = rawLine.match(/^landmarks:\s*(.*)$/i);
    if (landmarkMatch) {
      const value = landmarkMatch[1].trim();
      signals.landmarksLine =
        !value || /^(none|\[?\]?|\(none\))$/i.test(value)
          ? "landmarks: NONE"
          : `landmarks: ${value}`;
      continue;
    }

    if (/\[ambiguous\]/i.test(rawLine)) {
      signals.ambiguousLinks.push(line);
    }
    if (/\[nameless\]/i.test(rawLine)) {
      signals.namelessControls.push(line);
    }
    if (/\[color-only\]/i.test(rawLine)) {
      signals.colorOnlyStatus = "status-dots [COLOR-ONLY]";
    }
    if (/\[labeled\]/i.test(rawLine)) {
      signals.labeledFields.push(line);
    }
    if (/\[placeholder-only\]/i.test(rawLine)) {
      signals.placeholderOnlyFields.push(line);
    }
    if (/\[non-semantic-clickable\]/i.test(rawLine)) {
      signals.nonSemanticClickables.push(line);
    }
    if (/^img\b/i.test(rawLine)) {
      if (/\[no-alt\]/i.test(rawLine)) signals.noAltImages.push(line);
      if (/\[filename-alt\]/i.test(rawLine)) signals.filenameAltImages.push(line);
      const altMatch = rawLine.match(/alt="([^"]*)"/i);
      const alt = altMatch?.[1]?.trim() ?? "";
      if (/^(image|photo|graphic|icon|logo|picture|banner)$/i.test(alt)) {
        signals.genericAltImages.push(line);
      }
    }
    if (/^modal\b/i.test(rawLine)) {
      if (/\[tab-trap\]/i.test(rawLine)) signals.modalTraps.push(line);
      if (/\[blocks-esc\]/i.test(rawLine)) {
        signals.modalEscapeBlocks.push(line);
        signals.modalTraps.push(line);
      }
      if (/\[nonfocusable-close\]/i.test(rawLine)) {
        signals.modalNonfocusableClose.push(line);
      }
    }
    if (/^element\b/i.test(rawLine) && /\[tab-trap\]/i.test(rawLine)) {
      signals.modalTraps.push(line);
    }

    const linkMatch = rawLine.match(/^link\b(?:\s+"([^"]*)")?/i);
    if (linkMatch) {
      const label = (linkMatch[1] ?? "").trim();
      if (/^(https?:\/\/|www\.|\/)/i.test(label)) {
        signals.rawUrlLinks.push(line);
      }
      if (label && /^(click here|read more|learn more|more|here|view|details|info)$/i.test(label)) {
        const key = label.toLowerCase();
        if (genericLabels.has(key) && !signals.duplicateGenericLink) {
          signals.duplicateGenericLink = line;
        } else {
          genericLabels.set(key, line);
        }
      }
    }
  }

  return signals;
}

function attachGateEvidence(
  item: SemanticGateItem,
  signals: TreeSignals,
): SemanticGateItem {
  if (item.passed) return item;
  const observed = (line: string | undefined): string | undefined =>
    line ? `Observed: ${normalizeSignalLine(line)}` : undefined;

  let evidence: string | undefined;
  switch (item.id) {
    case "link_ambiguous_text":
      evidence = observed(signals.ambiguousLinks[0]);
      break;
    case "link_generic_learn_more":
      evidence = observed(signals.duplicateGenericLink);
      break;
    case "link_raw_url_label":
      evidence = observed(signals.rawUrlLinks[0]);
      break;
    case "color_only_status_cue":
      evidence = observed(signals.colorOnlyStatus);
      break;
    case "alt_no_filename_text":
      evidence = observed(signals.filenameAltImages[0]);
      break;
    case "alt_no_generic_placeholder":
      evidence = observed(signals.genericAltImages[0]);
      break;
    case "icon_controls_named":
      evidence = observed(signals.namelessControls[0]);
      break;
    case "icon_interactive_semantics":
      evidence = observed(signals.nonSemanticClickables[0]);
      break;
    case "focus_no_modal_trap":
      evidence = observed(signals.modalTraps[0]);
      break;
    case "focus_escape_dismissal":
      evidence = observed(signals.modalEscapeBlocks[0]);
      break;
    case "focus_close_control_focusable":
      evidence = observed(signals.modalNonfocusableClose[0]);
      break;
    case "hierarchy_landmark_coherence":
      evidence = observed(signals.landmarksLine);
      break;
    case "cognitive_label_comprehension":
      evidence = observed(signals.placeholderOnlyFields[0]);
      break;
    default:
      evidence = undefined;
  }

  return evidence ? { ...item, evidence } : item;
}

function parseGateAnswer(
  gate: WcagGateDefinition,
  rawAnswer: unknown,
  signals: TreeSignals,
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

    return attachGateEvidence(
      {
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
      },
      signals,
    );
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

  return attachGateEvidence(
    {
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
    },
    signals,
  );
}

function fitDecisionPromptText(
  prefix: string,
  tree: string,
  maxTokens: number,
): { tree: string; text: string } {
  let candidate = tree;
  let text = `${prefix}${candidate}`;
  while (estimateTokens(text) > maxTokens && candidate.length > 0) {
    const overflowTokens = estimateTokens(text) - maxTokens;
    const nextLength = Math.max(0, candidate.length - overflowTokens * 4 - 4);
    candidate = nextLength > 0 ? `${candidate.slice(0, nextLength)}...` : "";
    text = `${prefix}${candidate}`;
  }
  return { tree: candidate, text };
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

  const {
    compactA11yTree,
    imageBase64,
    imageMimeType,
    presetId,
    htmlHash,
    features,
    deterministicFacts,
  } = parsed.data;

  const strippedImage = imageBase64 ? stripDataUrlPrefix(imageBase64) : null;
  const hasImage = Boolean(strippedImage && strippedImage.data.length > 0);
  const mode: SemanticGateResult["mode"] = hasImage
    ? "multimodal"
    : "a11y-tree-only";

  const budget = enforceTokenBudget(compactA11yTree, hasImage);
  const treeSignals = extractTreeSignals(budget.trimmedTree);
  const treeGuidance =
    "Trust explicit tree signals: landmarks: lines list existing landmarks; [labeled] means a control already has a label; [placeholder-only] means no persistent label; [ESC-OK], [CLOSE-OK], and [TAB-WRAP-OK] mean browser keyboard probing verified the dialog; [has-figcaption] and [has-data-table] mean text equivalents accompany the image; full img alt=\"...\" text describes the image. Do not report existing landmarks, verified modals, or labeled controls as missing. On simple informational pages, landmarks: main alone is sufficient for landmark coherence, and clean heading+paragraph structure passes visual hierarchy.";
  const promptPrefix = `Audit this UI snapshot for WCAG 2.2 AA semantic accessibility.\nMode: ${mode}\n${treeGuidance}\nCompact A11y Tree:\n`;
  const maxPromptTokens =
    MAX_DECISION_INPUT_TOKENS -
    (hasImage ? ESTIMATED_IMAGE_TOKENS : 0) -
    ESTIMATED_QUESTIONS_TOKENS;
  const fittedPrompt = fitDecisionPromptText(
    promptPrefix,
    budget.trimmedTree,
    maxPromptTokens,
  );
  const applicableGates = getApplicableGates(features);
  const skippedGateCount = WCAG_GATES.length - applicableGates.length;

  const cacheKey = hashContent({
    v: 3,
    model: MODELS.DECISION,
    presetId: presetId ?? null,
    htmlHash: htmlHash ?? null,
    mode,
    trimmedTree: budget.trimmedTree,
    imageHash: strippedImage ? hashContent(strippedImage.data) : null,
    features: features ?? null,
    deterministicFacts: deterministicFacts ?? null,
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
    text: fittedPrompt.text,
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

    const rawGates: SemanticGateItem[] = applicableGates.map((gate) =>
      parseGateAnswer(gate, answers[gate.id], treeSignals),
    );
    const reconciled = reconcileSemanticGates(rawGates, deterministicFacts);
    const gates = reconciled.gates;
    const failingGateIds = reconciled.actionableFailingGateIds;

    const overallScore =
      gates.length > 0
        ? Math.round(
            (gates.reduce(
              (sum, gate) =>
                sum +
                (gate.verificationSource === "reconciled_by_dom" && gate.passed
                  ? 1
                  : gate.probability),
              0,
            ) /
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
      actionableFailingGateIds: reconciled.actionableFailingGateIds,
      advisoryGateIds: reconciled.advisoryGateIds,
      reconciledGateCount: reconciled.reconciledGateCount,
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
