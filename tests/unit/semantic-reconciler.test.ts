import { describe, expect, it } from "vitest";
import { reconcileSemanticGates } from "@/lib/semantic-reconciler";
import { buildFunctionalRegressionCheck } from "@/lib/functional-check";
import type {
  DeterministicEvidenceSummary,
  FunctionalSnapshot,
  SemanticGateItem,
} from "@/types/audit";

function baseFacts(
  overrides: Partial<DeterministicEvidenceSummary> = {},
): DeterministicEvidenceSummary {
  return {
    axeViolationIds: [],
    hasMainLandmark: true,
    landmarks: ["header", "main", "footer"],
    hasH1: true,
    headingCount: 3,
    headingSkipCount: 0,
    linkCount: 2,
    ambiguousLinks: [],
    duplicateGenericLinks: [],
    rawUrlLinks: [],
    inputCount: 2,
    labeledInputCount: 2,
    unlabeledInputs: [],
    placeholderOnlyInputs: [],
    imageCount: 1,
    missingAltImages: [],
    filenameAltImages: [],
    genericAltImages: [],
    descriptiveAltImages: [
      "Bar chart of monthly library visits showing 900 in March, 1500 in April, and 2100 in May",
    ],
    hasFigureCaptionOrDataTable: true,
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
        selector: "#hours-dialog",
        hasFocusableClose: true,
        escapeCloses: true,
        focusContainment: true,
        noEscapeTrap: true,
      },
    ],
    ...overrides,
  };
}

function gate(
  id: string,
  overrides: Partial<SemanticGateItem> = {},
): SemanticGateItem {
  return {
    id,
    wcagCriterion: "1.1.1",
    label: id,
    category: "alt-text",
    type: "noul",
    probability: 0.25,
    passed: false,
    severity: "serious",
    reason: "Model flagged issue",
    ...overrides,
  };
}

describe("reconcileSemanticGates", () => {
  it("reconciles noisy model failures on clean pages down to 0 actionable failures", () => {
    const noisyGates: SemanticGateItem[] = [
      gate("hierarchy_landmark_coherence", { type: "score", score: 1, category: "hierarchy" }),
      gate("hierarchy_heading_semantics", { type: "score", score: 1, category: "hierarchy" }),
      gate("cognitive_label_comprehension", { type: "score", score: 1, category: "cognitive" }),
      gate("focus_no_modal_trap", { category: "focus" }),
      gate("focus_escape_dismissal", { category: "focus" }),
      gate("focus_close_control_focusable", { category: "focus" }),
      gate("focus_logical_order", { category: "focus" }),
      gate("icon_close_control_unambiguous", { category: "icons" }),
      gate("icon_interactive_semantics", { category: "icons" }),
      gate("icon_controls_named", { category: "icons" }),
      gate("link_ambiguous_text", { category: "links" }),
      gate("link_generic_learn_more", { category: "links" }),
      gate("link_raw_url_label", { category: "links" }),
      gate("alt_no_filename_text", { category: "alt-text" }),
      gate("alt_no_generic_placeholder", { category: "alt-text" }),
      gate("alt_decorative_silenced", { category: "alt-text" }),
      gate("alt_meaningful_visual_info", { category: "alt-text", probability: 0.2 }),
      gate("hierarchy_visual_clarity", { type: "score", score: 1, category: "hierarchy" }),
    ];

    const result = reconcileSemanticGates(noisyGates, baseFacts());
    expect(result.actionableFailingGateIds).toEqual([]);
    expect(result.advisoryGateIds).toEqual(["hierarchy_visual_clarity"]);
    expect(result.reconciledGateCount).toBe(17);

    const modalGate = result.gates.find((g) => g.id === "focus_escape_dismissal");
    expect(modalGate?.passed).toBe(true);
    expect(modalGate?.rawModelPassed).toBe(false);
    expect(modalGate?.verificationSource).toBe("reconciled_by_dom");
    expect(modalGate?.reconciliationNote).toContain("Escape dismisses");
  });

  it("never suppresses multimodal-essential color barriers and keeps DOM defects failing", () => {
    const facts = baseFacts({
      nonSemanticClickables: [".plan-card \"Basic plan\""],
      emptyColorDotCount: 3,
      modalVerification: [
        {
          selector: "#broken-modal",
          hasFocusableClose: true,
          escapeCloses: false,
          focusContainment: false,
          noEscapeTrap: false,
        },
      ],
      focusTrapCount: 1,
    });
    const gates: SemanticGateItem[] = [
      gate("color_only_form_error", { category: "color", probability: 0.03 }),
      gate("color_only_deadline_urgency", { category: "color", probability: 0.05 }),
      gate("color_only_status_cue", { category: "color", probability: 0.01 }),
      gate("icon_interactive_semantics", { category: "icons", probability: 0.01 }),
      gate("focus_escape_dismissal", { category: "focus", probability: 0.02 }),
    ];

    const result = reconcileSemanticGates(gates, facts);
    expect(result.reconciledGateCount).toBe(0);
    expect(result.actionableFailingGateIds).toEqual([
      "color_only_form_error",
      "color_only_deadline_urgency",
      "color_only_status_cue",
      "icon_interactive_semantics",
      "focus_escape_dismissal",
    ]);
    expect(
      result.gates.find((g) => g.id === "color_only_status_cue")?.verificationSource,
    ).toBe("deterministic_dom");
    expect(
      result.gates.find((g) => g.id === "color_only_form_error")?.verificationSource,
    ).toBe("multimodal_ai");
  });

  it("keeps alt_meaningful_visual_info failing when model strongly suspects mismatch without caption/table", () => {
    const facts = baseFacts({
      hasFigureCaptionOrDataTable: false,
      descriptiveAltImages: ["Picture of a sunny park bench next to a lake"],
    });
    const result = reconcileSemanticGates(
      [gate("alt_meaningful_visual_info", { probability: 0.05 })],
      facts,
    );
    expect(result.actionableFailingGateIds).toEqual(["alt_meaningful_visual_info"]);
    expect(result.reconciledGateCount).toBe(0);
  });

  it("overrides a mistaken model pass on color_only_status_cue when DOM finds color-only indicators", () => {
    const facts = baseFacts({ emptyColorDotCount: 1 });
    const result = reconcileSemanticGates(
      [gate("color_only_status_cue", { category: "color", passed: true, probability: 0.91 })],
      facts,
    );
    expect(result.actionableFailingGateIds).toEqual(["color_only_status_cue"]);
    expect(result.gates[0]).toMatchObject({
      passed: false,
      rawModelPassed: true,
      verificationSource: "deterministic_dom",
    });
    expect(result.gates[0].evidence).toContain("1 color-only status indicator");
  });

  it("reconciles color_muted_hint_legibility against axe color-contrast violations", () => {
    const cleanContrast = reconcileSemanticGates(
      [gate("color_muted_hint_legibility", { category: "color", passed: false, probability: 0.25 })],
      baseFacts({ axeViolationIds: [] }),
    );
    expect(cleanContrast.reconciledGateCount).toBe(1);
    expect(cleanContrast.actionableFailingGateIds).toEqual([]);
    expect(cleanContrast.gates[0].verificationSource).toBe("reconciled_by_dom");

    const failingContrast = reconcileSemanticGates(
      [gate("color_muted_hint_legibility", { category: "color", passed: false, probability: 0.25 })],
      baseFacts({ axeViolationIds: ["color-contrast"] }),
    );
    expect(failingContrast.reconciledGateCount).toBe(0);
    expect(failingContrast.actionableFailingGateIds).toEqual(["color_muted_hint_legibility"]);
    expect(failingContrast.gates[0].verificationSource).toBe("deterministic_dom");
  });

  it("deterministically overrides mistaken model passes on focus gates when focusTrapCount > 0", () => {
    const facts = baseFacts({ focusTrapCount: 1 });
    const result = reconcileSemanticGates(
      [
        gate("focus_no_modal_trap", { category: "focus", passed: true, probability: 0.94 }),
        gate("focus_logical_order", { category: "focus", passed: true, probability: 0.88 }),
      ],
      facts,
    );
    expect(result.actionableFailingGateIds).toEqual([
      "focus_no_modal_trap",
      "focus_logical_order",
    ]);
    for (const g of result.gates) {
      expect(g.passed).toBe(false);
      expect(g.rawModelPassed).toBe(true);
      expect(g.verificationSource).toBe("deterministic_dom");
    }
  });

  it("deterministically overrides mistaken model passes on modal escape and close-control gates", () => {
    const facts = baseFacts({
      modalCount: 1,
      focusTrapCount: 1,
      modalVerification: [
        {
          selector: "#utility-modal",
          hasFocusableClose: false,
          escapeCloses: false,
          focusContainment: false,
          noEscapeTrap: false,
        },
      ],
    });
    const result = reconcileSemanticGates(
      [
        gate("focus_escape_dismissal", { category: "focus", passed: true, probability: 0.75 }),
        gate("focus_close_control_focusable", { category: "focus", passed: true, probability: 0.88 }),
      ],
      facts,
    );
    expect(result.actionableFailingGateIds).toEqual([
      "focus_escape_dismissal",
      "focus_close_control_focusable",
    ]);
    for (const g of result.gates) {
      expect(g.passed).toBe(false);
      expect(g.rawModelPassed).toBe(true);
      expect(g.verificationSource).toBe("deterministic_dom");
      expect(g.evidence).toContain("#utility-modal");
    }
  });

  it("reconciles hierarchy_action_affordance to passed when all controls are native, named, and contrast-passing", () => {
    const result = reconcileSemanticGates(
      [gate("hierarchy_action_affordance", { type: "score", score: 1, category: "hierarchy", passed: false })],
      baseFacts({
        axeViolationIds: [],
        focusTrapCount: 0,
        nonSemanticClickables: [],
        namelessControls: [],
      }),
    );
    expect(result.reconciledGateCount).toBe(1);
    expect(result.gates[0].passed).toBe(true);
    expect(result.gates[0].verificationSource).toBe("reconciled_by_dom");
    expect(result.advisoryGateIds).toEqual([]);
  });
});

describe("buildFunctionalRegressionCheck", () => {
  const baseSnapshot: FunctionalSnapshot = {
    formCount: 1,
    inputCount: 2,
    buttonCount: 2,
    linkCount: 1,
    modalCount: 1,
    headingCount: 2,
    visibleWordCount: 80,
    runtimeErrorCount: 0,
    runtimeErrors: [],
    modalTriggerOpensModal: true,
    modalEscapeDismisses: false,
    modalFocusContained: false,
  };

  it("passes when controls, modal trigger, visible text, and runtime errors stay healthy", () => {
    const result = buildFunctionalRegressionCheck(baseSnapshot, {
      ...baseSnapshot,
      modalEscapeDismisses: true,
      modalFocusContained: true,
    });
    expect(result.passed).toBe(true);
    expect(result.evidence).toHaveLength(5);
    expect(result.evidence?.every((e) => e.passed)).toBe(true);
    expect(result.scopeNote).toContain("Does not verify custom application business logic");
  });

  it("fails when inputs drop, modal trigger breaks, or runtime errors appear", () => {
    const result = buildFunctionalRegressionCheck(baseSnapshot, {
      ...baseSnapshot,
      inputCount: 1,
      linkCount: 0,
      modalTriggerOpensModal: false,
      runtimeErrorCount: 1,
      runtimeErrors: ["TypeError: undefined handler"],
    });
    expect(result.passed).toBe(false);
    expect(result.checks.inputCountPreserved).toBe(false);
    expect(result.checks.linkCountPreserved).toBe(false);
    expect(result.checks.modalTriggerPreserved).toBe(false);
    expect(result.checks.runtimeErrorsClear).toBe(false);
  });
});
