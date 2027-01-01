import { NextResponse } from "next/server";
import { z } from "zod";
import { createTwoFilesPatch } from "diff";
import { corsPreflight, withCors } from "@/lib/cors";
import { getGeminiClient, isGeminiConfigured, MODELS } from "@/lib/gemini/client";
import { runWithModelCascade, trimForGemma } from "@/lib/gemini/cascade";
import type { PatchCompileTurn } from "@/types/audit";

const CompilePatchRequestSchema = z.object({
  html: z.string().min(1).max(200_000),
  violations: z
    .array(
      z.object({
        id: z.string(),
        impact: z.string().nullable().optional(),
        description: z.string().optional(),
        help: z.string().optional(),
        nodes: z
          .array(
            z.object({
              target: z.array(z.string()).optional(),
              html: z.string().optional(),
              failureSummary: z.string().optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
  focusTraps: z
    .array(
      z.object({
        id: z.string(),
        selector: z.string(),
        title: z.string(),
        description: z.string(),
        blocksEscape: z.boolean().optional(),
        blocksTabEscape: z.boolean().optional(),
        hasFocusableClose: z.boolean().optional(),
      }),
    )
    .optional(),
  semanticGateIds: z.array(z.string()).optional(),
  failingSemanticDetails: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        reason: z.string(),
      }),
    )
    .optional(),
  compactA11yTree: z.string().max(20_000).optional(),
  previousInteractionId: z.string().max(256).optional(),
  turn: z.number().int().min(1).max(5).optional(),
  failureReport: z.string().max(12_000).optional(),
});

const FAST_TURN1_CASCADE = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-helium",
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
] as const;

const PatchOutputSchema = z.object({
  summary: z.string().min(1),
  rationale: z.array(z.string()).default([]),
  needsHumanReview: z
    .array(
      z.object({
        target: z.string(),
        suggestion: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
  patchedHtml: z.string().min(1),
});

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : "Patch compilation failed.";
  return raw.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]").slice(0, 300);
}

function buildPatchPrompt(input: z.infer<typeof CompilePatchRequestSchema>): string {
  const turn = input.turn ?? 1;
  const violationSummary =
    input.violations && input.violations.length > 0
      ? input.violations
          .slice(0, 15)
          .map((v) => {
            const firstTarget = v.nodes?.[0]?.target?.join(" ") ?? "unknown";
            return `- [${v.impact ?? "moderate"}] ${v.id}: ${v.help ?? v.description ?? ""} (target: ${firstTarget})`;
          })
          .join("\n")
      : "- None reported";

  const focusTrapSummary =
    input.focusTraps && input.focusTraps.length > 0
      ? input.focusTraps
          .map(
            (t) =>
              `- ${t.title} (${t.selector}): ${t.description} [blocksEscape=${String(t.blocksEscape)}, blocksTabEscape=${String(t.blocksTabEscape)}, hasFocusableClose=${String(t.hasFocusableClose)}]`,
          )
          .join("\n")
      : "- None reported";

  const semanticSummary =
    input.failingSemanticDetails && input.failingSemanticDetails.length > 0
      ? input.failingSemanticDetails
          .slice(0, 28)
          .map((g) => `- ${g.id} (${g.label}): ${g.reason}`)
          .join("\n")
      : input.semanticGateIds && input.semanticGateIds.length > 0
        ? input.semanticGateIds.join(", ")
        : "None reported";

  const repairSection =
    turn > 1 || input.failureReport
      ? `\nSELF-REPAIR TURN ${turn}:\nThe previous patch did NOT fully pass verification. Fix every remaining issue below while keeping previously fixed items intact:\n${input.failureReport ?? "Resolve all remaining accessibility violations and semantic failures."}\n`
      : "";

  return [
    "You are SensePatch, an expert WCAG 2.2 AA accessibility compiler.",
    "Rewrite the provided HTML document/fragment so it passes axe-core deterministic checks and eliminates keyboard focus traps WITHOUT altering visual branding, core task flow, or inventing facts.",
    repairSection,
    "STRICT ZERO-INVENTION RULE (CRITICAL):",
    "- ONLY modify accessibility structure, ARIA attributes, color contrast, semantic landmarks, labels derived directly from existing text, and minimal modal Escape/focus-return JS.",
    "- NEVER invent business policies, deadlines, consequences (e.g. '30-day delay', 'no data is lost'), bill locations, new JS functions (e.g. go()), or descriptions of unseen/broken images.",
    "- If image content cannot be read from the HTML/SVG itself, set alt=\"[Needs human review: describe image]\" and add a needsHumanReview entry.",
    "- Record any inferred or added link, heading, status, image alt, form label, or button wording in needsHumanReview for human confirmation.",
    "- Every wording change or addition — replaced vague links ('Click here', 'Read more'), added form labels, image alt text, icon button labels, headings, or status words next to color dots (e.g. 'Passed', 'Not passed', 'Open', 'Detour', 'Available', 'Full') — MUST have a needsHumanReview entry.",
    "- When replacing vague link text ('Click here', 'Read more', 'Learn more'), read the surrounding sentence and avoid duplicating the preceding phrase (e.g. never produce \"Need proof of address examples? Review proof of address examples before uploading your bill.\" — prefer natural phrasing like \"Need proof of address examples? View sample documents before uploading your bill.\").",
    "- Write summary, rationale, and needsHumanReview (target, suggestion, reason) in plain English for non-technical readers. Do NOT include code jargon such as lang=\"en\", aria-label, aria-hidden, <main>, <h1>, <header>, <footer>, inline SVG, raw CSS selectors (e.g. a[href='#guidelines'] or label[for='acct-number']), or hyphenated axe rule IDs (e.g. page-has-heading-one, color-contrast, link-name, button-name, image-alt).",
    "- Use plain-English needsHumanReview targets (e.g. 'Guidelines link', 'Proof of address link', 'Account number field', 'Status labels', 'Print button') and explain why a human editor should confirm the wording or status.",
    "- Only add a new <h1>[Needs human review: add page heading]</h1> when page-has-heading-one is reported and the source HTML has no existing heading/title text to reuse.",
    "",
    "REQUIREMENTS:",
    "1. Ensure <html lang=\"en\"> and a concise <title> derived from existing headings if a full HTML document is supplied.",
    "2. Fix color-only cues by adding explicit short status text strictly matching existing meaning (never invent new claims).",
    "3. Name all icon-only buttons/controls.",
    "4. Give every modal/dialog full WCAG APG keyboard behavior: Tab on the last focusable control wraps to the first, Shift+Tab on the first wraps to the last, Escape closes the dialog and restores focus to the previously focused opener, and the close control is a real <button type=\"button\">. Add minimal inline JS only for this keyboard and close behavior.",
    "4b. Remove any non-modal keydown/onkeydown handler that calls event.preventDefault() on Tab or Shift+Tab and traps keyboard focus on an input, button, or link, while preserving all non-Tab behavior (such as Enter submission or form logic).",
    "5. Use clear semantic landmarks (<header>, <main>, <section>, <footer>) and logical heading order (h1 -> h2 -> h3).",
    "6. Mark decorative SVGs with aria-hidden=\"true\".",
    "7. Preserve the original visual design, existing scripts, and existing copy faithfully.",
    "8. Keep all existing <form>, <input>, <select>, <textarea>, <button>, <a>, modal opener scripts, and event handlers intact so functionality never regresses.",
    "",
    "DETERMINISTIC AXE VIOLATIONS:",
    violationSummary,
    "",
    "FOCUS TRAPS:",
    focusTrapSummary,
    "",
    "FAILING SEMANTIC GATES:",
    semanticSummary,
    input.compactA11yTree
      ? `\nCOMPACT A11Y TREE:\n${input.compactA11yTree.slice(0, 2000)}`
      : "",
    "",
    "SOURCE HTML:",
    "```html",
    input.html,
    "```",
    "",
    "Respond ONLY with a valid JSON object matching this exact schema (no markdown commentary outside JSON):",
    `{"summary":"concise 1-sentence plain-English summary with no HTML tags, attributes, selectors, or rule IDs","rationale":["plain-English explanation"],"needsHumanReview":[{"target":"plain-English element name","suggestion":"inferred text","reason":"plain-English reason human confirmation is needed"}],"patchedHtml":"full repaired HTML string"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function extractTextFromInteraction(interaction: unknown): string {
  if (!interaction || typeof interaction !== "object") return "";
  const record = interaction as Record<string, unknown>;

  // Official @google/genai v3.12+ Interactions API convenience field
  if (typeof record.output_text === "string" && record.output_text.trim()) {
    return record.output_text;
  }

  // Official @google/genai v3.12+ Interactions API `steps` array
  if (Array.isArray(record.steps)) {
    const chunks: string[] = [];
    for (const step of record.steps) {
      if (!step || typeof step !== "object") continue;
      const s = step as Record<string, unknown>;
      if (s.type !== "model_output" || !Array.isArray(s.content)) continue;
      for (const item of s.content) {
        if (!item || typeof item !== "object") continue;
        const c = item as Record<string, unknown>;
        if (typeof c.text === "string" && c.text.length > 0) {
          chunks.push(c.text);
        }
      }
    }
    if (chunks.length > 0) return chunks.join("\n");
  }

  if (typeof record.text === "string" && record.text.trim()) {
    return record.text;
  }

  if (Array.isArray(record.outputs)) {
    const chunks: string[] = [];
    for (const item of record.outputs) {
      if (typeof item === "string") {
        chunks.push(item);
      } else if (item && typeof item === "object") {
        const out = item as Record<string, unknown>;
        if (out.type === "text" && typeof out.text === "string") {
          chunks.push(out.text);
        } else if (typeof out.text === "string") {
          chunks.push(out.text);
        }
      }
    }
    if (chunks.length > 0) return chunks.join("\n");
  }

  if (Array.isArray(record.candidates)) {
    const chunks: string[] = [];
    for (const cand of record.candidates) {
      if (!cand || typeof cand !== "object") continue;
      const content = (cand as Record<string, unknown>).content;
      if (!content || typeof content !== "object") continue;
      const parts = (content as Record<string, unknown>).parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string") {
          chunks.push((part as Record<string, unknown>).text as string);
        }
      }
    }
    if (chunks.length > 0) return chunks.join("\n");
  }

  return "";
}

function parsePatchJson(rawText: string): z.infer<typeof PatchOutputSchema> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const candidates: string[] = [trimmed];

  // Unwrap fenced ```json ... ``` blocks if present.
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    candidates.unshift(fencedMatch[1].trim());
  }

  // Fallback slice from first { to last }.
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const json = JSON.parse(candidate);
      const validated = PatchOutputSchema.safeParse(json);
      if (validated.success) {
        return validated.data;
      }
    } catch {
      // Try next candidate.
    }
  }

  return null;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function slugToPlainLabel(href: string): string {
  const clean = href.replace(/^#/, "").replace(/[-_]+/g, " ").trim();
  if (!clean) return "Link";
  return `${clean.charAt(0).toUpperCase()}${clean.slice(1)} link`;
}

const AXE_RULE_PLAIN_NAMES: Record<string, string> = {
  "html-has-lang": "page language",
  "html-lang-valid": "page language",
  "document-title": "page title",
  "page-has-heading-one": "main page heading",
  "heading-order": "heading order",
  "landmark-one-main": "main content region",
  "landmark-no-duplicate-banner": "page header region",
  "landmark-no-duplicate-contentinfo": "page footer region",
  "landmark-unique": "region labels",
  "region": "page sections",
  "color-contrast": "text contrast",
  "link-name": "link labels",
  "button-name": "button labels",
  "image-alt": "image descriptions",
  "input-button-name": "button labels",
  "label-title-only": "field labels",
  "aria-required-attr": "accessibility details",
  "aria-valid-attr": "accessibility details",
  "aria-valid-attr-value": "accessibility details",
  "aria-hidden-focus": "hidden focusable elements",
  "svg-img-alt": "graphic descriptions",
  "tabindex": "keyboard tab order",
  "meta-viewport": "mobile zoom",
  "nested-interactive": "nested controls",
  "duplicate-id": "duplicate element IDs",
  "duplicate-id-active": "duplicate element IDs",
  "duplicate-id-aria": "duplicate element IDs",
  "form-field-multiple-labels": "duplicate field labels",
  "select-name": "dropdown label",
  "frame-title": "embedded frame label",
};

const HTML_TAG_PLAIN_NAMES: Record<string, string> = {
  html: "page",
  main: "main content area",
  header: "page header",
  footer: "page footer",
  nav: "navigation area",
  section: "section",
  article: "article",
  aside: "sidebar",
  h1: "main heading",
  h2: "subheading",
  h3: "section heading",
  h4: "heading",
  h5: "heading",
  h6: "heading",
  button: "button",
  a: "link",
  img: "image",
  svg: "graphic",
  label: "field label",
  input: "input field",
  title: "page title",
  dialog: "popup dialog",
};

function sanitizePlainEnglish(text: string): string {
  let out = text;

  // Replace common attribute assignments and names.
  out = out.replace(/\blang\s*=\s*["']?en["']?/gi, "page language set to English");
  out = out.replace(/\bhtml-has-lang\b/gi, "page language");
  out = out.replace(/\baria-hidden\s*=\s*["']?true["']?/gi, "hidden from screen readers");
  out = out.replace(/\baria-label\s*=\s*["']([^"']+)["']/gi, 'label "$1"');
  out = out.replace(/\baria-label\b/gi, "accessible label");
  out = out.replace(/\baria-labelledby\b/gi, "accessible label");
  out = out.replace(/\baria-describedby\b/gi, "helper description");
  out = out.replace(/\baria-live\b/gi, "live announcement");
  out = out.replace(/\baria-hidden\b/gi, "hidden from screen readers");
  out = out.replace(/\btype\s*=\s*["']button["']/gi, "button");
  out = out.replace(/\brole\s*=\s*["']([^"']+)["']/gi, "$1 role");
  out = out.replace(/\binline\s+SVGs?\b/gi, "decorative graphics");

  // Replace raw CSS attribute selectors like a[href='#guidelines'] or label[for='acct-number'].
  out = out.replace(
    /\b([a-z0-9-]+)\[([a-z-]+)\s*=\s*["']?#?([^"'\]]+)["']?\]/gi,
    (_m, tag: string, _attr: string, val: string) => {
      const cleanVal = val.replace(/[-_]+/g, " ").trim();
      const plainTag = HTML_TAG_PLAIN_NAMES[tag.toLowerCase()] ?? tag.toLowerCase();
      return `${cleanVal} ${plainTag}`;
    },
  );

  // Replace raw HTML tags like <main>, <h1>, <header>, <footer>.
  out = out.replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (_m, tag: string) => {
    const key = tag.toLowerCase();
    return HTML_TAG_PLAIN_NAMES[key] ?? key;
  });

  // Replace known hyphenated axe rule IDs with plain-English phrases.
  for (const [ruleId, plain] of Object.entries(AXE_RULE_PLAIN_NAMES)) {
    const re = new RegExp(`\\b${ruleId}\\b`, "gi");
    out = out.replace(re, plain);
  }

  return out.replace(/\s{2,}/g, " ").trim();
}

function ensureWordingChangesReviewed(
  originalHtml: string,
  patchedHtml: string,
  items: z.infer<typeof PatchOutputSchema>["needsHumanReview"],
): z.infer<typeof PatchOutputSchema>["needsHumanReview"] {
  const result = items.map((item) => ({
    target: sanitizePlainEnglish(item.target),
    suggestion: sanitizePlainEnglish(item.suggestion),
    reason: sanitizePlainEnglish(item.reason),
  }));
  const combinedText = result
    .map((item) => `${item.target} ${item.suggestion} ${item.reason}`.toLowerCase())
    .join(" ");

  // 1. Detect replaced vague links ("Click here", "Read more") not already listed.
  const origLinkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const vagueMap = new Map<string, string>();
  let origMatch: RegExpExecArray | null;
  while ((origMatch = origLinkRe.exec(originalHtml)) !== null) {
    const href = origMatch[1].trim();
    const text = stripTags(origMatch[2]);
    if (/^(click here|read more|learn more|more|here)$/i.test(text)) {
      vagueMap.set(href, text);
    }
  }

  if (vagueMap.size > 0) {
    const patchedLinkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let patchedMatch: RegExpExecArray | null;
    while ((patchedMatch = patchedLinkRe.exec(patchedHtml)) !== null) {
      const href = patchedMatch[1].trim();
      const origText = vagueMap.get(href);
      if (!origText) continue;
      const newText = stripTags(patchedMatch[2]);
      if (!newText || newText.toLowerCase() === origText.toLowerCase()) continue;
      const hrefToken = href.replace(/^#/, "").toLowerCase();
      if (
        !combinedText.includes(newText.toLowerCase()) &&
        (!hrefToken || !combinedText.includes(hrefToken))
      ) {
        result.push({
          target: slugToPlainLabel(href),
          suggestion: newText,
          reason: `Replaced vague "${origText}" wording; confirm this matches the destination.`,
        });
      }
    }
  }

  // 2. Detect added status words next to color-only dots not already listed.
  const origHasDotCards = /class=["'][^"']*(?:status-card|line-card|seat-card)[^"']*["']/i.test(originalHtml);
  const patchedHasStatusWords = /\((?:passed|not passed|complete|incomplete|missing|pending|open|closed|detour|available|full|active|inactive)\)/i.test(
    patchedHtml,
  );
  if (
    origHasDotCards &&
    patchedHasStatusWords &&
    !/\b(status|badge|dot|passed|not passed|open|detour|available|full)\b/i.test(combinedText)
  ) {
    result.push({
      target: "Status labels",
      suggestion: "Added text next to colored dots",
      reason: "Confirm these status words accurately reflect what each dot color means.",
    });
  }

  return result;
}

export async function OPTIONS(): Promise<NextResponse> {
  return corsPreflight();
}

export async function POST(
  request: Request,
): Promise<NextResponse<PatchCompileTurn | { error: string }>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return withCors(NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }));
  }

  const parsedRequest = CompilePatchRequestSchema.safeParse(body);
  if (!parsedRequest.success) {
    return withCors(NextResponse.json(
      { error: "Invalid request payload for patch compilation." },
      { status: 400 },
    ));
  }

  const payload = parsedRequest.data;
  const turn = payload.turn ?? 1;

  if (!isGeminiConfigured()) {
    return withCors(NextResponse.json(
      {
        turn,
        model: MODELS.PATCH_PRIMARY,
        latencyMs: 0,
        summary: "GEMINI_API_KEY is not configured.",
        rationale: [],
        patchedHtml: payload.html,
        status: "unconfigured",
      },
      { status: 200 },
    ));
  }

  const client = getGeminiClient();
  if (!client) {
    return withCors(NextResponse.json(
      {
        turn,
        model: MODELS.PATCH_PRIMARY,
        latencyMs: 0,
        summary: "GEMINI_API_KEY is not configured.",
        rationale: [],
        patchedHtml: payload.html,
        status: "unconfigured",
      },
      { status: 200 },
    ));
  }

  const prompt = buildPatchPrompt(payload);
  const startedAt = Date.now();
  const tierCascade = turn === 1 ? FAST_TURN1_CASCADE : MODELS.PATCH_CASCADE;

  try {
    const runAttempt = async (promptText: string) =>
      runWithModelCascade({
        models: tierCascade,
        execute: async ({ model, isGemma, tierIndex }) => {
          const modelInput = isGemma ? trimForGemma(promptText) : promptText;
          const interaction = await client.interactions.create({
            model,
            input: modelInput,
            store: true,
            ...(tierIndex === 0 && payload.previousInteractionId
              ? { previous_interaction_id: payload.previousInteractionId }
              : {}),
            ...(!isGemma
              ? { generation_config: { thinking_level: "low" as const } }
              : {}),
          });
          return interaction;
        },
      });

    let cascade = await runAttempt(prompt);
    let rawText = extractTextFromInteraction(cascade.result);
    let patchOutput = parsePatchJson(rawText);

    // Retry once with a stricter JSON schema reminder on malformed output.
    if (!patchOutput) {
      const repairPrompt = `${prompt}\n\nIMPORTANT: Your previous output could not be parsed as valid JSON. Return ONLY a single valid JSON object with keys "summary" (string), "rationale" (string[]), and "patchedHtml" (string). Do NOT wrap in markdown fences.`;
      cascade = await runAttempt(repairPrompt);
      rawText = extractTextFromInteraction(cascade.result);
      patchOutput = parsePatchJson(rawText);
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    const interactionRecord = cascade.result as
      | {
          id?: string;
          usage?: { total_output_tokens?: number };
        }
      | undefined;
    const interactionId =
      typeof interactionRecord?.id === "string"
        ? interactionRecord.id
        : undefined;
    const outputTokens =
      typeof interactionRecord?.usage?.total_output_tokens === "number"
        ? interactionRecord.usage.total_output_tokens
        : undefined;

    if (!patchOutput) {
      return withCors(NextResponse.json(
        {
          turn,
          interactionId,
          previousInteractionId: payload.previousInteractionId,
          model: cascade.model,
          fallbackTier: cascade.fallbackTier,
          latencyMs,
          summary: "Model returned an invalid patch schema after retry.",
          rationale: [],
          patchedHtml: payload.html,
          status: "failed",
          error: "Schema validation failed for compiled patch JSON.",
        },
        { status: 502 },
      ));
    }

    const unifiedDiff = createTwoFilesPatch(
      "original.html",
      "patched.html",
      payload.html,
      patchOutput.patchedHtml,
      "before",
      "after",
    );

    const needsHumanReview = ensureWordingChangesReviewed(
      payload.html,
      patchOutput.patchedHtml,
      patchOutput.needsHumanReview,
    );

    const result: PatchCompileTurn = {
      turn,
      interactionId,
      previousInteractionId: payload.previousInteractionId,
      model: cascade.model,
      fallbackTier: cascade.fallbackTier,
      latencyMs,
      outputTokens,
      summary: sanitizePlainEnglish(patchOutput.summary),
      rationale: patchOutput.rationale.map(sanitizePlainEnglish),
      needsHumanReview,
      patchedHtml: patchOutput.patchedHtml,
      unifiedDiff,
      status: "applied",
    };

    return withCors(NextResponse.json(result, { status: 200 }));
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    return withCors(NextResponse.json(
      {
        turn,
        previousInteractionId: payload.previousInteractionId,
        model: MODELS.PATCH_PRIMARY,
        latencyMs,
        summary: "Patch compilation failed.",
        rationale: [],
        patchedHtml: payload.html,
        status: "failed",
        error: sanitizeErrorMessage(err),
      },
      { status: 502 },
    ));
  }
}
