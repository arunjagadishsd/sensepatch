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
    TTS: "gemini-3.8-flash-tts",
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
      expect(body.model).toBe("gemini-3.8-flash-tts");
      expect(body.audioBase64).toBe("UklGRiQAAABXQVZF");
      expect(body.mimeType).toBe("audio/wav");
      const ttsCallArgs = mockInteractionsCreate.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(ttsCallArgs.response_modalities).toEqual(["audio"]);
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
