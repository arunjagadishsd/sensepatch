import type {
  FunctionalRegressionCheck,
  FunctionalSnapshot,
} from "@/types/audit";

export function buildFunctionalRegressionCheck(
  baseline: FunctionalSnapshot,
  after: FunctionalSnapshot,
): FunctionalRegressionCheck {
  const baselineInputs = baseline.inputCount ?? 0;
  const afterInputs = after.inputCount ?? 0;
  const minVisibleWords = Math.floor(baseline.visibleWordCount * 0.7);

  const checks = {
    runtimeErrorsClear: after.runtimeErrorCount === 0,
    formCountPreserved: after.formCount >= baseline.formCount,
    inputCountPreserved: afterInputs >= baselineInputs,
    buttonCountPreserved: after.buttonCount >= baseline.buttonCount,
    linkCountPreserved: after.linkCount >= baseline.linkCount,
    modalCountPreserved: after.modalCount >= baseline.modalCount,
    modalTriggerPreserved:
      !baseline.modalTriggerOpensModal || after.modalTriggerOpensModal,
    visibleWordCountPreserved: after.visibleWordCount >= minVisibleWords,
  };

  const modalDetail =
    baseline.modalCount === 0 && after.modalCount === 0
      ? "No modals in document"
      : !baseline.modalTriggerOpensModal && after.modalTriggerOpensModal
        ? `Modal opener now works (${after.modalCount} modal${after.modalCount === 1 ? "" : "s"})`
        : checks.modalTriggerPreserved
          ? `Modal opener verified (${baseline.modalCount} -> ${after.modalCount} modal${after.modalCount === 1 ? "" : "s"})`
          : `Modal trigger stopped opening dialog (${baseline.modalCount} -> ${after.modalCount} modal${after.modalCount === 1 ? "" : "s"})`;

  const evidence: NonNullable<FunctionalRegressionCheck["evidence"]> = [
    {
      check: "Runtime JS errors",
      passed: checks.runtimeErrorsClear,
      detail: checks.runtimeErrorsClear
        ? "0 runtime errors after patch"
        : after.runtimeErrors.join("; ") || `${after.runtimeErrorCount} runtime error(s)`,
    },
    {
      check: "Forms & inputs",
      passed: checks.formCountPreserved && checks.inputCountPreserved,
      detail: `Forms ${baseline.formCount} -> ${after.formCount}, inputs ${baselineInputs} -> ${afterInputs}`,
    },
    {
      check: "Buttons & links",
      passed: checks.buttonCountPreserved && checks.linkCountPreserved,
      detail: `Buttons ${baseline.buttonCount} -> ${after.buttonCount}, links ${baseline.linkCount} -> ${after.linkCount}`,
    },
    {
      check: "Modal trigger",
      passed: checks.modalCountPreserved && checks.modalTriggerPreserved,
      detail: modalDetail,
    },
    {
      check: "Visible content",
      passed: checks.visibleWordCountPreserved,
      detail: `Words ${baseline.visibleWordCount} -> ${after.visibleWordCount} (min ${minVisibleWords})`,
    },
  ];

  return {
    passed: Object.values(checks).every(Boolean),
    runtimeErrors: after.runtimeErrors ?? [],
    baseline,
    after,
    checks,
    scopeNote:
      "Automated structural and smoke checks (0 runtime JS errors, preserved forms/inputs/buttons/links/modals/text, and modal opener probe). Does not verify custom application business logic.",
    evidence,
  };
}
