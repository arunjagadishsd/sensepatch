import { ADVISORY_SCORE_GATE_IDS } from "@/lib/wcag-gates";
import type {
  DeterministicEvidenceSummary,
  SemanticGateItem,
} from "@/types/audit";

export interface ReconcileResult {
  gates: SemanticGateItem[];
  actionableFailingGateIds: string[];
  advisoryGateIds: string[];
  reconciledGateCount: number;
}

const MULTIMODAL_ESSENTIAL_GATES = new Set<string>([
  "color_only_form_error",
  "color_only_deadline_urgency",
  "color_only_status_cue",
  "icon_no_deceptive_affordance",
]);

function reconcilePass(
  gate: SemanticGateItem,
  note: string,
  evidence: string,
): SemanticGateItem {
  return {
    ...gate,
    passed: true,
    rawModelPassed: false,
    verificationSource: "reconciled_by_dom",
    reconciliationNote: note,
    evidence,
    reason: `Verified by browser check — ${note}`,
  };
}

/**
 * Reconciles probabilistic semantic gate outputs against deterministic DOM and
 * behavioral probe evidence. Prevents unsupported failures on clean or already
 * repaired pages without suppressing multimodal-essential color/affordance checks.
 */
export function reconcileSemanticGates(
  gates: SemanticGateItem[],
  facts?: DeterministicEvidenceSummary,
): ReconcileResult {
  let reconciledGateCount = 0;
  const axeSet = new Set(facts?.axeViolationIds ?? []);

  const reconciled = gates.map((gate): SemanticGateItem => {
    const isAdvisory = ADVISORY_SCORE_GATE_IDS.has(gate.id);

    // Passing gates keep passed=true and carry provenance metadata,
    // except when deterministic DOM evidence explicitly proves a defect.
    if (gate.passed) {
      if (
        facts &&
        facts.focusTrapCount > 0 &&
        (gate.id === "focus_no_modal_trap" || gate.id === "focus_logical_order")
      ) {
        return {
          ...gate,
          passed: false,
          rawModelPassed: true,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: deterministic keyboard probe detected ${facts.focusTrapCount} focus trap(s)`,
          reason:
            "Browser keyboard probe detected a focus trap blocking Tab or dialog exit.",
        };
      }
      if (
        facts &&
        gate.id === "focus_escape_dismissal" &&
        facts.modalCount > 0 &&
        facts.modalVerification.some((m) => !m.escapeCloses)
      ) {
        const failed = facts.modalVerification.find((m) => !m.escapeCloses);
        return {
          ...gate,
          passed: false,
          rawModelPassed: true,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: Escape did not dismiss ${failed?.selector ?? "dialog"}`,
          reason:
            "Browser keyboard probe confirmed pressing Escape does not dismiss the dialog.",
        };
      }
      if (
        facts &&
        gate.id === "focus_close_control_focusable" &&
        facts.modalCount > 0 &&
        facts.modalVerification.some((m) => !m.hasFocusableClose)
      ) {
        const failed = facts.modalVerification.find((m) => !m.hasFocusableClose);
        return {
          ...gate,
          passed: false,
          rawModelPassed: true,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${failed?.selector ?? "dialog"} lacks a keyboard-focusable close button`,
          reason:
            "Browser keyboard probe confirmed the dialog close control is not keyboard-focusable.",
        };
      }
      if (
        facts &&
        gate.id === "color_only_status_cue" &&
        facts.emptyColorDotCount > 0
      ) {
        return {
          ...gate,
          passed: false,
          rawModelPassed: true,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.emptyColorDotCount} color-only status indicator(s) with no text or accessible label`,
          reason:
            "At least one status indicator relies purely on color with no text or accessible label.",
        };
      }
      return {
        ...gate,
        advisory: isAdvisory ? true : gate.advisory,
        verificationSource: isAdvisory
          ? "advisory_rubric"
          : MULTIMODAL_ESSENTIAL_GATES.has(gate.id)
            ? "multimodal_ai"
            : gate.verificationSource ?? "multimodal_ai",
      };
    }

    // Advisory subjective score rubrics are separated from actionable defects.
    if (isAdvisory) {
      if (
        facts &&
        gate.id === "hierarchy_action_affordance" &&
        facts.axeViolationIds.length === 0 &&
        facts.focusTrapCount === 0 &&
        facts.nonSemanticClickables.length === 0 &&
        facts.namelessControls.length === 0
      ) {
        reconciledGateCount += 1;
        return reconcilePass(
          gate,
          "All visible controls use native semantics with accessible names and passing contrast.",
          "Verified by DOM: 0 non-semantic controls, 0 nameless controls, 0 contrast violations",
        );
      }
      return {
        ...gate,
        advisory: true,
        verificationSource: "advisory_rubric",
      };
    }

    // Without deterministicFacts, keep model output as-is.
    if (!facts) {
      return {
        ...gate,
        advisory: false,
        verificationSource: "multimodal_ai",
      };
    }

    // Multimodal-essential gates are NEVER suppressed when failing.
    if (MULTIMODAL_ESSENTIAL_GATES.has(gate.id)) {
      if (gate.id === "color_only_status_cue" && facts.emptyColorDotCount > 0) {
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.emptyColorDotCount} empty color-only status dot(s)`,
        };
      }
      if (
        gate.id === "color_muted_hint_legibility" &&
        axeSet.has("color-contrast")
      ) {
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: gate.evidence ?? "Observed: axe color-contrast violation",
        };
      }
      return {
        ...gate,
        advisory: false,
        verificationSource: "multimodal_ai",
      };
    }

    // Tier A deterministically verifiable gates: reconcile failing model claims
    // when concrete browser/DOM evidence proves compliance.
    switch (gate.id) {
      case "color_muted_hint_legibility":
        if (!axeSet.has("color-contrast")) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Browser contrast audit verified 0 WCAG AA color-contrast violations.",
            "Verified by axe-core: 0 color-contrast violations",
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: gate.evidence ?? "Observed: axe color-contrast violation",
        };

      case "focus_no_modal_trap":
        if (
          facts.modalCount > 0 &&
          facts.focusTrapCount === 0 &&
          facts.modalVerification.length > 0 &&
          facts.modalVerification.every(
            (m) => m.noEscapeTrap && m.hasFocusableClose,
          )
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Browser keyboard probe verified no modal trap.",
            `Verified by probe: 0 focus traps across ${facts.modalVerification.length} dialog(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            facts.focusTrapCount > 0 ? "deterministic_dom" : "multimodal_ai",
        };

      case "focus_escape_dismissal":
        if (
          facts.modalCount > 0 &&
          facts.modalVerification.length > 0 &&
          facts.modalVerification.every((m) => m.escapeCloses)
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Browser keyboard probe verified Escape dismisses every dialog.",
            `Verified by probe: escapeCloses=true across ${facts.modalVerification.length} dialog(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            facts.modalVerification.some((m) => !m.escapeCloses)
              ? "deterministic_dom"
              : "multimodal_ai",
        };

      case "focus_close_control_focusable":
        if (
          facts.modalCount > 0 &&
          facts.modalVerification.length > 0 &&
          facts.modalVerification.every((m) => m.hasFocusableClose)
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Every dialog exposes a keyboard-focusable button close control.",
            `Verified by probe: hasFocusableClose=true across ${facts.modalVerification.length} dialog(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            facts.modalVerification.some((m) => !m.hasFocusableClose)
              ? "deterministic_dom"
              : "multimodal_ai",
        };

      case "icon_close_control_unambiguous":
        if (
          facts.modalCount > 0 &&
          facts.modalBareGlyphCloseCount === 0 &&
          facts.modalVerification.length > 0 &&
          facts.modalVerification.every((m) => m.hasFocusableClose)
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Dialog close controls have explicit accessible names.",
            `Verified by DOM: 0 bare-glyph close controls across ${facts.modalCount} dialog(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            facts.modalBareGlyphCloseCount > 0
              ? "deterministic_dom"
              : "multimodal_ai",
        };

      case "icon_interactive_semantics":
        if (facts.nonSemanticClickables.length === 0) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "0 mouse-only clickable div/span/li controls detected in DOM.",
            "Verified by DOM: 0 non-semantic clickable elements",
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.nonSemanticClickables[0]}`,
        };

      case "icon_controls_named":
        if (
          facts.namelessControls.length === 0 &&
          !axeSet.has("button-name") &&
          !axeSet.has("link-name")
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "All visible interactive controls have non-empty accessible names.",
            "Verified by DOM: 0 nameless interactive controls",
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence:
            facts.namelessControls[0] !== undefined
              ? `Observed: ${facts.namelessControls[0]}`
              : gate.evidence,
        };

      case "link_ambiguous_text":
        if (facts.ambiguousLinks.length === 0) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "All visible links use descriptive text.",
            `Verified by DOM: 0 ambiguous links across ${facts.linkCount} link(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.ambiguousLinks[0]}`,
        };

      case "link_generic_learn_more":
        if (facts.duplicateGenericLinks.length === 0) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "No duplicate generic link labels detected.",
            `Verified by DOM: 0 duplicate generic links across ${facts.linkCount} link(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.duplicateGenericLinks[0]}`,
        };

      case "link_raw_url_label":
        if (facts.rawUrlLinks.length === 0) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "No raw URL link labels detected.",
            `Verified by DOM: 0 raw URL links across ${facts.linkCount} link(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.rawUrlLinks[0]}`,
        };

      case "alt_no_filename_text":
        if (facts.filenameAltImages.length === 0) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "No filename-based alt text detected.",
            `Verified by DOM: 0 filename alt strings across ${facts.imageCount} image(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.filenameAltImages[0]}`,
        };

      case "alt_no_generic_placeholder":
        if (facts.genericAltImages.length === 0) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "No generic placeholder alt text detected.",
            `Verified by DOM: 0 generic alt strings across ${facts.imageCount} image(s)`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.genericAltImages[0]}`,
        };

      case "alt_decorative_silenced":
        if (facts.unhiddenDecorativeCount === 0) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "All decorative graphics are silenced with aria-hidden.",
            "Verified by DOM: 0 unhidden decorative SVGs",
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
          evidence: `Observed: ${facts.unhiddenDecorativeCount} decorative SVG(s) without aria-hidden`,
        };

      case "alt_meaningful_visual_info":
        if (
          facts.imageCount > 0 &&
          facts.missingAltImages.length === 0 &&
          facts.filenameAltImages.length === 0 &&
          facts.genericAltImages.length === 0 &&
          facts.descriptiveAltImages.length === facts.imageCount &&
          (facts.hasFigureCaptionOrDataTable ||
            facts.descriptiveAltImages.every((alt) => alt.length >= 24)) &&
          (gate.probability >= 0.15 || facts.hasFigureCaptionOrDataTable)
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            facts.hasFigureCaptionOrDataTable
              ? "Informative image has descriptive alt text paired with a caption or data table."
              : "Informative image has descriptive accessible alt text.",
            `Verified by DOM: alt="${facts.descriptiveAltImages[0].slice(0, 96)}"${facts.hasFigureCaptionOrDataTable ? " + caption/data table" : ""}`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            facts.missingAltImages.length > 0 ||
            facts.filenameAltImages.length > 0 ||
            facts.genericAltImages.length > 0
              ? "deterministic_dom"
              : "multimodal_ai",
        };

      case "hierarchy_landmark_coherence":
        if (
          facts.hasMainLandmark &&
          !axeSet.has("landmark-one-main") &&
          !axeSet.has("region")
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Verified main landmark with 0 landmark violations.",
            `Verified by DOM: landmarks: ${facts.landmarks.join(", ")}`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            !facts.hasMainLandmark ||
            axeSet.has("landmark-one-main") ||
            axeSet.has("region")
              ? "deterministic_dom"
              : "multimodal_ai",
        };

      case "hierarchy_heading_semantics":
        if (
          facts.hasH1 &&
          facts.headingSkipCount === 0 &&
          !axeSet.has("heading-order") &&
          !axeSet.has("page-has-heading-one")
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Verified logical heading hierarchy starting at main heading.",
            `Verified by DOM: ${facts.headingCount} heading(s), 0 skipped levels`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            !facts.hasH1 ||
            facts.headingSkipCount > 0 ||
            axeSet.has("heading-order") ||
            axeSet.has("page-has-heading-one")
              ? "deterministic_dom"
              : "multimodal_ai",
        };

      case "cognitive_label_comprehension":
        if (
          facts.inputCount > 0 &&
          facts.unlabeledInputs.length === 0 &&
          facts.placeholderOnlyInputs.length === 0 &&
          !axeSet.has("label")
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            `All ${facts.labeledInputCount} form controls have persistent programmatic labels.`,
            `Verified by DOM: ${facts.labeledInputCount}/${facts.inputCount} inputs labeled`,
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource:
            facts.unlabeledInputs.length > 0 ||
            facts.placeholderOnlyInputs.length > 0 ||
            axeSet.has("label")
              ? "deterministic_dom"
              : "multimodal_ai",
        };

      case "focus_logical_order":
        if (
          facts.positiveTabindexCount === 0 &&
          facts.visualOrderMismatchCount === 0 &&
          facts.focusTrapCount === 0
        ) {
          reconciledGateCount += 1;
          return reconcilePass(
            gate,
            "Natural DOM focus order with no positive tabindex or reversed layout.",
            "Verified by DOM: 0 positive tabindex, 0 reversed layouts, 0 traps",
          );
        }
        return {
          ...gate,
          advisory: false,
          verificationSource: "deterministic_dom",
        };

      default:
        return {
          ...gate,
          advisory: false,
          verificationSource: "multimodal_ai",
        };
    }
  });

  const actionableFailingGateIds = reconciled
    .filter((g) => !g.passed && !g.advisory)
    .map((g) => g.id);
  const advisoryGateIds = reconciled
    .filter((g) => !g.passed && Boolean(g.advisory))
    .map((g) => g.id);

  return {
    gates: reconciled,
    actionableFailingGateIds,
    advisoryGateIds,
    reconciledGateCount,
  };
}
