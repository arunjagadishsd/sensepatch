import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRESET_ID,
  PRESETS,
  getPresetById,
} from "@/lib/presets";

const EXPECTED_IDS = ["municipal-aid", "transit-pass", "event-checkout"] as const;

const EXTERNAL_URL_RE = /https?:\/\/[^\s"'<>)]+/i;
const MEDICAL_KEYWORD_RE =
  /\b(medical|clinical|patient|patients|doctor|doctors|hospital|hospitals|health|healthcare|diagnosis|diagnose|prescription|prescriptions|therapy|therapist|symptom|symptoms|clinic|clinics|medication|medications|pharmacy|insurance\s+claim|telehealth)\b/i;

describe("PRESETS", () => {
  it("contains all 3 required presets with municipal-aid as default", () => {
    expect(DEFAULT_PRESET_ID).toBe("municipal-aid");
    expect(PRESETS).toHaveLength(3);

    const ids = PRESETS.map((p) => p.id);
    for (const id of EXPECTED_IDS) {
      expect(ids).toContain(id);
      const found = getPresetById(id);
      expect(found).toBeDefined();
      expect(found?.html.length).toBeGreaterThan(200);
    }
    expect(getPresetById("non-existent-preset")).toBeUndefined();
  });

  it("contains zero external image or CDN URLs", () => {
    for (const preset of PRESETS) {
      expect(preset.html).not.toMatch(EXTERNAL_URL_RE);
      expect(preset.summary).not.toMatch(EXTERNAL_URL_RE);
    }
  });

  it("contains zero medical or clinical keywords anywhere", () => {
    for (const preset of PRESETS) {
      const combined = [
        preset.name,
        preset.shortName,
        preset.category,
        preset.summary,
        preset.deadlineNote,
        preset.html,
        ...preset.expectedDeterministicBugs,
        ...preset.expectedSemanticBugs,
      ].join("\n");

      expect(combined).not.toMatch(MEDICAL_KEYWORD_RE);
    }
  });

  it("includes expected deterministic and semantic bug markers in every preset", () => {
    for (const preset of PRESETS) {
      const html = preset.html;

      // Missing lang attribute on <html>
      const htmlTagMatch = html.match(/<html\b[^>]*>/i);
      expect(htmlTagMatch).not.toBeNull();
      expect(htmlTagMatch?.[0]).not.toMatch(/\blang\s*=/i);

      // Ambiguous link text ("Click here" or "Read more")
      expect(html).toMatch(/<a\b[^>]*>[^<]*(click here|read more|learn more)[^<]*<\/a>/i);

      // Non-focusable modal close <div> (e.g. <div>×</div> or <div>x</div>)
      expect(html).toMatch(/<div\b[^>]*>\s*(×|&times;|x)\s*<\/div>/i);

      // Filename-style alt text on an inline SVG data URI image
      expect(html).toMatch(/<img\b[^>]*alt\s*=\s*["'][^"']+\.(png|jpg|jpeg|gif|svg|webp)["'][^>]*>/i);
    }
  });
});
