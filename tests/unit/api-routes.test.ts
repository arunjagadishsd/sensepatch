import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDecisionsCreate, mockInteractionsCreate, mockState } = vi.hoisted(() => ({
  mockDecisionsCreate: vi.fn(),
  mockInteractionsCreate: vi.fn(),
  mockState: {
    configured: false,
  },
}));

vi.mock("@/lib/gemini/client", () => ({
  MODELS: {
    DECISION: "gemini-decision-2",
    PATCH_PRIMARY: "gemini-helium",
    PATCH_CASCADE: [
      "gemini-helium",
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
      "gemma-4-31b-it",
      "gemma-4-26b-a4b-it",
    ],
    TTS: "gemini-3.8-flash-lite-tts",
    TTS_CASCADE: [
      "gemini-3.8-flash-lite-tts",
      "gemini-3.8-flash-tts",
    ],
  },
  isGeminiConfigured: () => mockState.configured,
  getGeminiClient: () =>
    mockState.configured
      ? {
          decisions: { create: mockDecisionsCreate },
          interactions: { create: mockInteractionsCreate },
        }
      : null,
}));

import { GET as getHealth } from "@/app/api/health/route";
import { POST as postAuditSemantic } from "@/app/api/audit-semantic/route";
import { POST as postCompilePatch } from "@/app/api/compile-patch/route";
import {
  ensureBrowserPlayableAudio,
  POST as postScreenReaderTts,
  resetTtsCooldown,
} from "@/app/api/screen-reader-tts/route";
import { WCAG_GATES } from "@/lib/wcag-gates";

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function readJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe("API routes", () => {
  beforeEach(() => {
    mockState.configured = false;
    mockDecisionsCreate.mockReset();
    mockInteractionsCreate.mockReset();
    resetTtsCooldown();
  });

  describe("GET /api/health", () => {
    it("returns { configured: false } cleanly without leaking secrets", async () => {
      const res = await getHealth();
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body).toEqual({ configured: false });
      expect(Object.keys(body)).toEqual(["configured"]);
    });

    it("returns { configured: true } when configured", async () => {
      mockState.configured = true;
      const res = await getHealth();
      expect(res.status).toBe(200);
      expect(await readJson(res)).toEqual({ configured: true });
    });
  });

  describe("POST /api/audit-semantic", () => {
    it("returns honest unconfigured response without fabricated scores or latencies", async () => {
      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: "html > main > h1: Utility Aid",
          presetId: "municipal-aid",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.configured).toBe(false);
      expect(body.mode).toBe("unconfigured");
      expect(body.latencyMs).toBe(0);
      expect(body.outputTokens).toBe(0);
      expect(body.overallScore).toBe(0);
      expect(body.gates).toEqual([]);
      expect(mockDecisionsCreate).not.toHaveBeenCalled();
    });

    it("returns 400 on invalid Zod payload", async () => {
      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          // missing compactA11yTree
          presetId: "municipal-aid",
        })
      );
      expect(res.status).toBe(400);
    });

    it("returns parsed Decision 2 gates with outputTokens === 0 on mocked 200", async () => {
      mockState.configured = true;
      const answers: Record<string, unknown> = {};
      for (const gate of WCAG_GATES) {
        if (gate.type === "noul") {
          answers[gate.id] = { noul: true, confidence: 0.91 };
        } else {
          answers[gate.id] = {
            score: 2,
            confidence: 0.85,
            probabilities: [0.05, 0.1, 0.7, 0.15],
          };
        }
      }
      mockDecisionsCreate.mockResolvedValueOnce({
        answers,
        usage: { total_input_tokens: 612, total_output_tokens: 0 },
      });

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: "html[no-lang] > main > a: Click here",
          htmlHash: "unit-test-decision-unique-hash-1",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.configured).toBe(true);
      expect(body.model).toBe("gemini-decision-2");
      expect(body.outputTokens).toBe(0);
      expect(body.gates).toHaveLength(28);
      expect(body.mode).toBe("a11y-tree-only");
    });

    it("never shows passing scoreCriteria descriptions for failing score gates across boundary values", async () => {
      mockState.configured = true;
      const scoreGate = WCAG_GATES.find((g) => g.type === "score" && g.scoreCriteria);
      expect(scoreGate).toBeDefined();
      const criteria = scoreGate!.scoreCriteria!;

      const cases: Array<{ score: number; expectedPassed: boolean; expectedIndex: number }> = [
        { score: 0.0, expectedPassed: false, expectedIndex: 0 },
        { score: 1.0, expectedPassed: false, expectedIndex: 1 },
        { score: 1.6, expectedPassed: false, expectedIndex: 1 },
        { score: 1.8, expectedPassed: false, expectedIndex: 1 },
        { score: 1.99, expectedPassed: false, expectedIndex: 1 },
        { score: 2.0, expectedPassed: true, expectedIndex: 2 },
      ];

      for (const tc of cases) {
        const answers: Record<string, unknown> = {
          [scoreGate!.id]: { score: tc.score },
        };
        mockDecisionsCreate.mockResolvedValueOnce({
          answers,
          usage: { total_input_tokens: 400, total_output_tokens: 0 },
        });

        const res = await postAuditSemantic(
          jsonRequest("http://localhost:3000/api/audit-semantic", {
            compactA11yTree: `html > main > h1: Boundary ${tc.score}`,
            htmlHash: `unit-test-score-boundary-${tc.score}`,
          })
        );
        expect(res.status).toBe(200);
        const body = await readJson<{
          gates: Array<{ id: string; passed: boolean; score: number; reason: string }>;
        }>(res);
        const item = body.gates.find((g) => g.id === scoreGate!.id);
        expect(item).toBeDefined();
        expect(item!.passed).toBe(tc.expectedPassed);
        expect(item!.reason).toContain(criteria[tc.expectedIndex]);
        if (!tc.expectedPassed) {
          expect(item!.reason).not.toContain(criteria[2]);
          expect(item!.reason).not.toContain(criteria[3]);
        }
      }
    });

    it("handles boolean noul false without defaulting to passing 0.5", async () => {
      mockState.configured = true;
      const noulGate = WCAG_GATES.find((g) => g.type === "noul");
      expect(noulGate).toBeDefined();
      mockDecisionsCreate.mockResolvedValueOnce({
        answers: {
          [noulGate!.id]: { noul: false, confidence: 0.9 },
        },
        usage: { total_input_tokens: 350, total_output_tokens: 0 },
      });

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: "html > a: Click here",
          htmlHash: "unit-test-noul-boolean-false",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        gates: Array<{ id: string; passed: boolean; probability: number; reason: string }>;
      }>(res);
      const item = body.gates.find((g) => g.id === noulGate!.id);
      expect(item).toBeDefined();
      expect(item!.passed).toBe(false);
      expect(item!.probability).toBe(0);
      expect(item!.reason).toContain(noulGate!.falseDescription!);
    });
  });

  describe("POST /api/compile-patch", () => {
    it("returns honest unconfigured response without calling Gemini", async () => {
      const html = "<html><body><main><h1>Test</h1></main></body></html>";
      const res = await postCompilePatch(
        jsonRequest("http://localhost:3000/api/compile-patch", { html })
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.status).toBe("unconfigured");
      expect(body.patchedHtml).toBe(html);
      expect(body.latencyMs).toBe(0);
      expect(mockInteractionsCreate).not.toHaveBeenCalled();
    });

    it("returns 400 on invalid Zod JSON payload", async () => {
      const res = await postCompilePatch(
        jsonRequest("http://localhost:3000/api/compile-patch", {
          turn: "not-a-number",
        })
      );
      expect(res.status).toBe(400);
    });

    it("cascades to fallback model on HTTP 429 and returns valid diff patch", async () => {
      mockState.configured = true;
      const err429 = Object.assign(new Error("Rate limit exceeded"), { status: 429 });
      const patchedHtml =
        '<html lang="en"><body><main><h1>Test</h1></main></body></html>';

      mockInteractionsCreate
        .mockRejectedValueOnce(err429)
        .mockRejectedValueOnce(err429)
        .mockRejectedValueOnce(err429)
        .mockResolvedValueOnce({
          id: "interaction-fallback-1",
          output_text: JSON.stringify({
            summary: "Added lang=en to html element",
            rationale: ["Resolves WCAG 3.1.1 Language of Page"],
            patchedHtml,
          }),
        });

      const res = await postCompilePatch(
        jsonRequest("http://localhost:3000/api/compile-patch", {
          html: "<html><body><main><h1>Test</h1></main></body></html>",
          turn: 1,
        })
      );

      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.patchedHtml).toBe(patchedHtml);
      expect(body.model).toBe("gemini-3.5-flash-lite");
      expect(body.unifiedDiff).toContain('lang="en"');
      expect(mockInteractionsCreate.mock.calls.length).toBeGreaterThanOrEqual(2);
      const firstCallArgs = mockInteractionsCreate.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(firstCallArgs.thinking_level).toBeUndefined();
      expect(firstCallArgs.generation_config).toEqual({ thinking_level: "low" });
      expect(firstCallArgs.model).toBe("gemini-4-hydrogen");
      expect(body.needsHumanReview).toEqual([]);
    });

    it("requires full WCAG APG keyboard handling for patched modals", async () => {
      mockState.configured = true;
      const html =
        '<html lang="en"><body><main><h1>Test</h1><button type="button">Open</button></main></body></html>';
      mockInteractionsCreate.mockResolvedValueOnce({
        id: "interaction-dialog-prompt-1",
        output_text: JSON.stringify({
          summary: "Updated modal keyboard handling",
          rationale: [],
          patchedHtml: html,
        }),
      });

      const res = await postCompilePatch(
        jsonRequest("http://localhost:3000/api/compile-patch", {
          html,
          turn: 1,
          focusTraps: [
            {
              id: "modal-trap-0",
              selector: "#dialog",
              title: "Modal blocks Escape & traps focus",
              description: "Escape keydown is defaultPrevented.",
              blocksEscape: true,
              blocksTabEscape: true,
              hasFocusableClose: false,
            },
          ],
        })
      );
      expect(res.status).toBe(200);
      const sentPrompt = (mockInteractionsCreate.mock.calls[0]?.[0] as { input: string }).input;
      expect(sentPrompt).toContain("full WCAG APG keyboard behavior");
      expect(sentPrompt).toMatch(/Tab on the last focusable control wraps to the first/);
      expect(sentPrompt).toMatch(/Shift\+Tab on the first wraps to the last/);
      expect(sentPrompt).toContain("Escape closes the dialog and restores focus to the previously focused opener");
      expect(sentPrompt).toContain('<button type="button">');
    });

    it("instructs model to avoid duplicating preceding link phrases and strips code jargon in plain-English outputs", async () => {
      mockState.configured = true;
      const originalHtml =
        '<html lang="en"><body><p>Need proof of address examples? <a href="#proof">Click here</a> before uploading your bill.</p><div class="status-card"><span class="dot"></span><span>Residency</span></div></body></html>';
      const patchedHtml =
        '<html lang="en"><body><header></header><main><h1>Aid</h1><p>Need proof of address examples? <a href="#proof">View sample documents</a> before uploading your bill.</p><div class="status-card"><span class="dot"></span><span>Residency (Passed)</span></div></main><footer></footer></body></html>';

      mockInteractionsCreate.mockResolvedValueOnce({
        id: "interaction-jargon-1",
        output_text: JSON.stringify({
          summary:
            'Added lang="en", aria-label, <main>, <h1>, <header>, <footer>, and fixed inline SVG and page-has-heading-one.',
          rationale: [
            "Fixed a[href='#guidelines'] and color-contrast issues.",
          ],
          needsHumanReview: [
            {
              target: "label[for='acct-number']",
              suggestion: "Account number",
              reason: "Added aria-label to fix link-name rule.",
            },
          ],
          patchedHtml,
        }),
      });

      const res = await postCompilePatch(
        jsonRequest("http://localhost:3000/api/compile-patch", {
          html: originalHtml,
          turn: 1,
        })
      );

      expect(res.status).toBe(200);
      const sentPrompt = (mockInteractionsCreate.mock.calls[0]?.[0] as { input: string }).input;
      expect(sentPrompt).toContain("avoid duplicating the preceding phrase");
      expect(sentPrompt).toContain("View sample documents");
      expect(sentPrompt).toContain("plain English for non-technical readers");

      const body = await readJson<{
        summary: string;
        rationale: string[];
        needsHumanReview: Array<{ target: string; suggestion: string; reason: string }>;
      }>(res);

      const jargonTokens = [
        'lang="en"',
        "aria-label",
        "<main>",
        "<h1>",
        "<header>",
        "<footer>",
        "inline SVG",
        "a[href='#guidelines']",
        "label[for='acct-number']",
        "page-has-heading-one",
        "color-contrast",
        "link-name",
      ];
      for (const token of jargonTokens) {
        expect(body.summary).not.toContain(token);
        expect(body.rationale.join(" ")).not.toContain(token);
        for (const item of body.needsHumanReview) {
          expect(item.target).not.toContain(token);
          expect(item.reason).not.toContain(token);
        }
      }

      // Ensures replaced vague link and added status label are auto-added to needsHumanReview.
      expect(body.needsHumanReview.some((i) => i.suggestion === "View sample documents")).toBe(true);
      expect(body.needsHumanReview.some((i) => i.target === "Status labels")).toBe(true);
    });

    it("attaches concise backed evidence to failing semantic gates and trusts explicit tree signals in the prompt", async () => {
      mockState.configured = true;
      const answers: Record<string, unknown> = {};
      for (const gate of WCAG_GATES) {
        answers[gate.id] = gate.type === "noul" ? { noul: true } : { score: 2 };
      }
      answers.link_ambiguous_text = { noul: false, confidence: 0.95 };
      answers.color_only_status_cue = { noul: false, confidence: 0.93 };
      answers.hierarchy_landmark_coherence = { score: 1 };
      answers.cognitive_label_comprehension = { score: 1 };
      mockDecisionsCreate.mockResolvedValueOnce({
        answers,
        usage: { total_input_tokens: 400, total_output_tokens: 0 },
      });

      const tree = [
        "html[lang=en]",
        "landmarks: NONE",
        'link "Click here" [AMBIGUOUS]',
        "status-dots x1 [COLOR-ONLY]",
        'textbox "Email" [placeholder-only]',
        'textbox "Name" [labeled]',
      ].join("\n");

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: tree,
          htmlHash: "unit-test-evidence-signals-1",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        gates: Array<{ id: string; passed: boolean; evidence?: string }>;
      }>(res);
      const byId = new Map(body.gates.map((gate) => [gate.id, gate]));
      expect(byId.get("link_ambiguous_text")!.evidence).toBe(
        'Observed: link "Click here" [AMBIGUOUS]'
      );
      expect(byId.get("color_only_status_cue")!.evidence).toBe(
        "Observed: status-dots [COLOR-ONLY]"
      );
      expect(byId.get("hierarchy_landmark_coherence")!.evidence).toBe(
        "Observed: landmarks: NONE"
      );
      expect(byId.get("cognitive_label_comprehension")!.evidence).toBe(
        'Observed: textbox "Email" [placeholder-only]'
      );
      expect(body.gates.find((gate) => gate.passed)?.evidence).toBeUndefined();

      const call = mockDecisionsCreate.mock.calls[0]?.[0] as {
        input: Array<{ type: string; text?: string }>;
      };
      const textInput = call.input.find((entry) => entry.type === "text")?.text ?? "";
      expect(textInput).toContain("landmarks: lines list existing landmarks");
      expect(textInput).toContain("[labeled]");
      expect(textInput).toContain("[placeholder-only]");
      expect(textInput).toContain(tree);
    });

    it("filters out inapplicable semantic gates when document features omit forms, modals, images, and deadlines", async () => {
      mockState.configured = true;
      mockDecisionsCreate.mockResolvedValueOnce({
        answers: {},
        usage: { total_input_tokens: 320, total_output_tokens: 0 },
      });

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: "h1: Hello\na: Click here",
          htmlHash: "unit-test-feature-filter-hash-1",
          features: {
            hasForms: false,
            hasModals: false,
            hasImages: false,
            hasLinks: true,
            hasDeadlines: false,
            hasColorDots: false,
          },
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        gates: unknown[];
        skippedGateCount: number;
      }>(res);
      expect(body.skippedGateCount).toBe(13);
      expect(body.gates).toHaveLength(15);
    });

    it("skips placeholder-blocked semantic gates when [Needs human review] placeholders exist", async () => {
      mockState.configured = true;
      mockDecisionsCreate.mockResolvedValueOnce({
        answers: {},
        usage: { total_input_tokens: 300, total_output_tokens: 0 },
      });

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: 'h1: [Needs human review: add page heading]\nimg alt="[Needs human review: describe image]"',
          htmlHash: "unit-test-placeholder-filter-hash-1",
          features: {
            hasForms: false,
            hasModals: false,
            hasImages: true,
            hasLinks: true,
            hasDeadlines: false,
            hasColorDots: false,
            hasImagePlaceholder: true,
            hasHeadingPlaceholder: true,
            hasLinkPlaceholder: true,
            hasButtonPlaceholder: true,
          },
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        gates: { id: string }[];
        skippedGateCount: number;
      }>(res);
      const ids = body.gates.map((g) => g.id);
      expect(ids).not.toContain("alt_no_generic_placeholder");
      expect(ids).not.toContain("alt_meaningful_visual_info");
      expect(ids).not.toContain("hierarchy_heading_semantics");
      expect(ids).not.toContain("link_ambiguous_text");
      expect(ids).not.toContain("icon_controls_named");
      expect(body.skippedGateCount).toBeGreaterThanOrEqual(18);
    });

    it("skips action-affordance and icon gates on static pages and attaches clickable-div evidence", async () => {
      mockState.configured = true;
      mockDecisionsCreate.mockResolvedValueOnce({
        answers: {
          icon_interactive_semantics: { noul: 0.2, confidence: 0.9 },
        },
        usage: { total_input_tokens: 340, total_output_tokens: 0 },
      });

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: "landmarks: header, main, footer\nclickable-div x1 [NON-SEMANTIC-CLICKABLE]",
          htmlHash: "unit-test-static-and-clickable-hash-1",
          features: {
            hasForms: false,
            hasModals: false,
            hasImages: false,
            hasLinks: false,
            hasDeadlines: false,
            hasColorDots: false,
            hasInteractiveControls: false,
          },
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        gates: { id: string; evidence?: string }[];
      }>(res);
      const ids = body.gates.map((g) => g.id);
      expect(ids).not.toContain("hierarchy_action_affordance");
      expect(ids).not.toContain("icon_controls_named");
      expect(ids).not.toContain("icon_no_deceptive_affordance");
      const interactiveGate = body.gates.find((g) => g.id === "icon_interactive_semantics");
      expect(interactiveGate?.evidence).toContain("clickable-div x1 [NON-SEMANTIC-CLICKABLE]");
    });

    it("skips action-affordance and icon gates on link-only informational pages", async () => {
      mockState.configured = true;
      mockDecisionsCreate.mockResolvedValueOnce({
        answers: {},
        usage: { total_input_tokens: 320, total_output_tokens: 0 },
      });

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: 'html[lang=en]\nlandmarks: main\nh1 "Reading room hours"\nlink "Contact"',
          htmlHash: "unit-test-link-only-info-hash-1",
          features: {
            hasForms: false,
            hasModals: false,
            hasImages: false,
            hasLinks: true,
            hasDeadlines: false,
            hasColorDots: false,
            hasInteractiveControls: true,
            hasActionControls: false,
          },
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{ gates: { id: string }[] }>(res);
      const ids = body.gates.map((g) => g.id);
      expect(ids).not.toContain("hierarchy_action_affordance");
      expect(ids).not.toContain("icon_controls_named");
      expect(ids).not.toContain("icon_no_deceptive_affordance");
    });

    it("reconciles contradictory model failures when deterministicFacts proves compliance", async () => {
      mockState.configured = true;
      mockDecisionsCreate.mockResolvedValueOnce({
        answers: {
          focus_escape_dismissal: { noul: 0.05, confidence: 0.9 },
          icon_interactive_semantics: { noul: 0.1, confidence: 0.85 },
          hierarchy_landmark_coherence: { score: 1 },
          hierarchy_visual_clarity: { score: 1 },
          color_only_form_error: { noul: 0.04, confidence: 0.9 },
        },
        usage: { total_input_tokens: 450, total_output_tokens: 0 },
      });

      const res = await postAuditSemantic(
        jsonRequest("http://localhost:3000/api/audit-semantic", {
          compactA11yTree: "html[lang=en]\nlandmarks: main\nmodal #dlg [ESC-OK] [CLOSE-OK]",
          htmlHash: "unit-test-reconcile-deterministic-facts-1",
          deterministicFacts: {
            axeViolationIds: [],
            hasMainLandmark: true,
            landmarks: ["main"],
            hasH1: true,
            headingCount: 2,
            headingSkipCount: 0,
            linkCount: 0,
            ambiguousLinks: [],
            duplicateGenericLinks: [],
            rawUrlLinks: [],
            inputCount: 1,
            labeledInputCount: 1,
            unlabeledInputs: [],
            placeholderOnlyInputs: [],
            imageCount: 0,
            missingAltImages: [],
            filenameAltImages: [],
            genericAltImages: [],
            descriptiveAltImages: [],
            hasFigureCaptionOrDataTable: false,
            nonSemanticClickables: [],
            namelessControls: [],
            unhiddenDecorativeCount: 0,
            emptyColorDotCount: 0,
            positiveTabindexCount: 0,
            visualOrderMismatchCount: 0,
            modalCount: 1,
            modalBareGlyphCloseCount: 0,
            focusTrapCount: 0,
            modalVerification: [
              {
                selector: "#dlg",
                hasFocusableClose: true,
                escapeCloses: true,
                focusContainment: true,
                noEscapeTrap: true,
              },
            ],
          },
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        failingGateIds: string[];
        actionableFailingGateIds: string[];
        advisoryGateIds: string[];
        reconciledGateCount: number;
      }>(res);
      expect(body.reconciledGateCount).toBeGreaterThanOrEqual(3);
      expect(body.actionableFailingGateIds).not.toContain("focus_escape_dismissal");
      expect(body.actionableFailingGateIds).not.toContain("icon_interactive_semantics");
      expect(body.actionableFailingGateIds).not.toContain("hierarchy_landmark_coherence");
      expect(body.actionableFailingGateIds).toContain("color_only_form_error");
      expect(body.advisoryGateIds).toContain("hierarchy_visual_clarity");
    });
  });

  describe("POST /api/screen-reader-tts", () => {
    it("returns honest unconfigured fallback to web_speech", async () => {
      const res = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {
          text: "Button, unnamed control",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.configured).toBe(false);
      expect(body.fallback).toBe("web_speech");
      expect(mockInteractionsCreate).not.toHaveBeenCalled();
    });

    it("returns 400 when text is missing", async () => {
      const res = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {})
      );
      expect(res.status).toBe(400);
    });

    it("enters cooldown after 429 so subsequent TTS calls fail over immediately without calling Gemini again", async () => {
      mockState.configured = true;
      mockInteractionsCreate.mockRejectedValueOnce(
        Object.assign(new Error("429 Rate limit exceeded per day"), { status: 429 })
      );

      const res1 = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {
          text: "First phrase triggers 429 cooldown",
        })
      );
      const body1 = await readJson<{ fallback?: string; configured: boolean }>(res1);
      expect(body1.configured).toBe(true);
      expect(body1.fallback).toBe("web_speech");
      // Tries primary (lite) once, then cascades once to fallback TTS model
      expect(mockInteractionsCreate).toHaveBeenCalledTimes(2);

      mockInteractionsCreate.mockRejectedValueOnce(
        Object.assign(new Error("429 Rate limit exceeded per day"), { status: 429 })
      );
      const start = Date.now();
      const res2 = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {
          text: "Second phrase skips primary on cooldown",
        })
      );
      const elapsed = Date.now() - start;
      const body2 = await readJson<{ fallback?: string; latencyMs?: number }>(res2);
      expect(body2.fallback).toBe("web_speech");
      expect(mockInteractionsCreate).toHaveBeenCalledTimes(3);
      expect(elapsed).toBeLessThan(100);
    });

    it("cascades from primary gemini-3.8-flash-lite-tts to gemini-3.8-flash-tts on 429", async () => {
      mockState.configured = true;
      mockInteractionsCreate
        .mockRejectedValueOnce(
          Object.assign(new Error("429 Rate limit exceeded per day"), { status: 429 })
        )
        .mockResolvedValueOnce({
          id: "v1_tts_cascade_ok",
          output_audio: {
            type: "audio",
            data: "UklGRiQAAABXQVZF",
            mime_type: "audio/wav",
          },
        });

      const res = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {
          text: "Cascade fallback audio test phrase",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        configured: boolean;
        model?: string;
        audioBase64?: string;
        fallback?: string;
      }>(res);
      expect(body.configured).toBe(true);
      expect(body.model).toBe("gemini-3.8-flash-tts");
      expect(body.audioBase64).toBe("UklGRiQAAABXQVZF");
      expect(body.fallback).toBeUndefined();
      expect(mockInteractionsCreate).toHaveBeenCalledTimes(2);
    });

    it("returns base64 audio on mocked 200 success", async () => {
      mockState.configured = true;
      mockInteractionsCreate.mockResolvedValueOnce({
        id: "v1_tts_test",
        output_audio: {
          type: "audio",
          data: "UklGRiQAAABXQVZF",
          mime_type: "audio/wav",
        },
      });

      const res = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {
          text: "Link, Click here, ambiguous",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.configured).toBe(true);
      expect(body.model).toBe("gemini-3.8-flash-lite-tts");
      expect(body.audioBase64).toBe("UklGRiQAAABXQVZF");
      expect(body.mimeType).toBe("audio/wav");
      const ttsCallArgs = mockInteractionsCreate.mock.calls[0]?.[0] as Record<string, unknown>;
      const ttsCallOpts = mockInteractionsCreate.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(ttsCallArgs.response_modalities).toEqual(["audio"]);
      expect(ttsCallOpts).toMatchObject({
        maxRetries: 0,
        retries: { strategy: "attempt-count-backoff", maxRetries: 0 },
      });
    });

    it("wraps raw PCM audio in a 44-byte RIFF/WAVE header", () => {
      const pcm = Buffer.alloc(160, 0);
      const wrapped = ensureBrowserPlayableAudio(
        pcm.toString("base64"),
        "audio/L16;codec=pcm;rate=24000"
      );
      expect(wrapped.mimeType).toBe("audio/wav");
      const out = Buffer.from(wrapped.audioBase64, "base64");
      expect(out.length).toBe(44 + pcm.length);
      expect(out.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(out.subarray(8, 12).toString("ascii")).toBe("WAVE");
      expect(out.readUInt32LE(24)).toBe(24000);
    });

    it("leaves existing RIFF/WAVE audio untouched", () => {
      const wavBase64 = "UklGRiQAAABXQVZF";
      const unchanged = ensureBrowserPlayableAudio(wavBase64, "audio/wav");
      expect(unchanged).toEqual({ audioBase64: wavBase64, mimeType: "audio/wav" });
    });

    it("consistently includes model and latencyMs on fresh, cached, and unconfigured responses", async () => {
      const unconfiguredRes = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {
          text: "Unconfigured metadata phrase",
        })
      );
      const unconfigured = await readJson<{
        configured: boolean;
        model?: string;
        latencyMs?: number;
        fallback?: string;
        reason?: string;
      }>(unconfiguredRes);
      expect(unconfigured.configured).toBe(false);
      expect(unconfigured.model).toBe("gemini-3.8-flash-lite-tts");
      expect(unconfigured.latencyMs).toBe(0);
      expect(unconfigured.fallback).toBe("web_speech");
      expect(unconfigured.reason).toContain("GEMINI_API_KEY");

      mockState.configured = true;
      mockInteractionsCreate.mockResolvedValueOnce({
        id: "v1_tts_metadata_test",
        output_audio: {
          type: "audio",
          data: "UklGRiQAAABXQVZF",
          mime_type: "audio/wav",
        },
      });

      const text = "Metadata consistency phrase unique for cache test";
      const freshRes = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", { text })
      );
      const fresh = await readJson<{
        model?: string;
        latencyMs?: number;
        audioBase64?: string;
      }>(freshRes);
      expect(freshRes.status).toBe(200);
      expect(fresh.model).toBe("gemini-3.8-flash-lite-tts");
      expect(typeof fresh.latencyMs).toBe("number");
      expect(fresh.latencyMs!).toBeGreaterThanOrEqual(1);
      expect(fresh.audioBase64).toBe("UklGRiQAAABXQVZF");

      const cachedRes = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", { text })
      );
      const cached = await readJson<{
        model?: string;
        latencyMs?: number;
        audioBase64?: string;
      }>(cachedRes);
      expect(cachedRes.status).toBe(200);
      expect(cached.model).toBe("gemini-3.8-flash-lite-tts");
      expect(cached.latencyMs).toBe(1);
      expect(cached.audioBase64).toBe("UklGRiQAAABXQVZF");
      expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);
    });

    it("falls back cleanly to web_speech on 429", async () => {
      mockState.configured = true;
      mockInteractionsCreate.mockRejectedValueOnce(
        Object.assign(new Error("Too Many Requests"), { status: 429 })
      );

      const res = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", {
          text: "Dialog close control",
        })
      );
      expect(res.status).toBe(200);
      const body = await readJson(res);
      expect(body.configured).toBe(true);
      expect(body.fallback).toBe("web_speech");
    });

    it("serves repeated identical TTS requests from the LRU cache without re-calling Gemini", async () => {
      mockState.configured = true;
      mockInteractionsCreate.mockResolvedValueOnce({
        id: "v1_tts_cached_test",
        output_audio: {
          type: "audio",
          data: "UklGRiQAAABXQVZF",
          mime_type: "audio/wav",
        },
      });

      const text = "Unique cached screen-reader phrase for LRU test";
      const res1 = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", { text })
      );
      const body1 = await readJson(res1);
      expect(res1.status).toBe(200);
      expect(body1.audioBase64).toBe("UklGRiQAAABXQVZF");

      const res2 = await postScreenReaderTts(
        jsonRequest("http://localhost:3000/api/screen-reader-tts", { text })
      );
      const body2 = await readJson(res2);
      expect(res2.status).toBe(200);
      expect(body2.audioBase64).toBe("UklGRiQAAABXQVZF");
      expect(body2.latencyMs).toBe(1);
      expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);
    });
  });
});
