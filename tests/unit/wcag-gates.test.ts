import { describe, expect, it } from "vitest";
import {
  MAX_A11Y_TREE_TOKENS,
  MAX_DECISION_INPUT_TOKENS,
  WCAG_GATES,
  buildDecisionQuestions,
  enforceTokenBudget,
  getApplicableGates,
} from "@/lib/wcag-gates";
import { estimateTokens } from "@/lib/iframe-harness";

describe("WCAG 2.2 AA semantic gates", () => {
  it("defines exactly 28 atomic gates with unique IDs", () => {
    expect(WCAG_GATES).toHaveLength(28);
    expect(MAX_DECISION_INPUT_TOKENS).toBe(950);
    expect(MAX_A11Y_TREE_TOKENS).toBe(270);

    const uniqueIds = new Set(WCAG_GATES.map((g) => g.id));
    expect(uniqueIds.size).toBe(28);
  });

  it("buildDecisionQuestions includes both noul and score question types", () => {
    const questions = buildDecisionQuestions();
    const entries = Object.entries(questions);
    expect(entries).toHaveLength(28);

    const types = new Set(entries.map(([, q]) => q.type));
    expect(types.has("noul")).toBe(true);
    expect(types.has("score")).toBe(true);

    for (const [id, q] of entries) {
      expect(id.length).toBeGreaterThan(0);
      expect(q.instructions.length).toBeGreaterThan(5);
      if (q.type === "score") {
        expect(Array.isArray(q.criteria)).toBe(true);
        expect(q.criteria.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("enforceTokenBudget caps compact a11y tree to <= 270 tokens and total input to <= 950 tokens", () => {
    const oversizedTree = Array.from(
      { length: 200 },
      (_, i) => `div#node-${i} > button[aria-label="Action item number ${i} with extra descriptive text"]`
    ).join("\n");

    const multimodalBudget = enforceTokenBudget(oversizedTree, true);
    expect(estimateTokens(multimodalBudget.trimmedTree)).toBeLessThanOrEqual(
      MAX_A11Y_TREE_TOKENS
    );
    expect(multimodalBudget.treeTokens).toBeLessThanOrEqual(MAX_A11Y_TREE_TOKENS);
    expect(multimodalBudget.estimatedTotalTokens).toBeLessThanOrEqual(
      MAX_DECISION_INPUT_TOKENS
    );
    expect(multimodalBudget.truncated).toBe(true);

    const textOnlyBudget = enforceTokenBudget(oversizedTree, false);
    expect(estimateTokens(textOnlyBudget.trimmedTree)).toBeLessThanOrEqual(
      MAX_A11Y_TREE_TOKENS
    );
    expect(textOnlyBudget.treeTokens).toBeLessThanOrEqual(MAX_A11Y_TREE_TOKENS);
    expect(textOnlyBudget.estimatedTotalTokens).toBeLessThanOrEqual(
      MAX_DECISION_INPUT_TOKENS
    );
  });

  it("getApplicableGates skips cognitive_error_recovery without constraints and includes focus_no_modal_trap for element traps", () => {
    const gates = getApplicableGates({
      hasForms: true,
      hasModals: false,
      hasImages: false,
      hasLinks: false,
      hasDeadlines: false,
      hasColorDots: false,
      hasElementFocusTrap: true,
      hasConstrainedInputsOrErrors: false,
    });
    const ids = new Set(gates.map((g) => g.id));
    expect(ids.has("cognitive_error_recovery")).toBe(false);
    expect(ids.has("focus_no_modal_trap")).toBe(true);
    expect(ids.has("focus_escape_dismissal")).toBe(false);
  });
});
