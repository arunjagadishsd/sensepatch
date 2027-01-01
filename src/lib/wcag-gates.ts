import type { Decisions } from "@google/genai";
import type {
  DocumentFeatureFlags,
  SemanticGateItem,
  SemanticGateType,
} from "@/types/audit";

export const MAX_DECISION_INPUT_TOKENS = 950;
export const MAX_A11Y_TREE_TOKENS = 270;
export const ESTIMATED_IMAGE_TOKENS = 280;
export const ESTIMATED_QUESTIONS_TOKENS = 400;

export interface WcagGateDefinition {
  id: string;
  wcagCriterion: string;
  label: string;
  category: SemanticGateItem["category"];
  type: SemanticGateType;
  severity: SemanticGateItem["severity"];
  instructions: string;
  /** Skip this gate when the audited document lacks the corresponding DOM feature. */
  requiresFeature?: keyof DocumentFeatureFlags;
  /** Used for `noul` binary checks: true = compliant/pass, false = violation/fail. */
  trueDescription?: string;
  falseDescription?: string;
  /** Used for `score` 0..3 rubrics (index 0 = failing/poor, index 3 = exemplary). */
  scoreCriteria?: [string, string, string, string];
}

/**
 * Exactly 28 atomic WCAG 2.2 AA semantic gates evaluated in a single
 * gemini-decision-2 forward pass (20 binary noul checks + 8 score 0..3 rubrics).
 */
export const WCAG_GATES: readonly WcagGateDefinition[] = [
  // Links (4 noul)
  {
    id: "link_ambiguous_text",
    wcagCriterion: "2.4.4",
    label: "Descriptive link purpose",
    category: "links",
    type: "noul",
    severity: "serious",
    instructions: "Are all links understandable out of context without vague labels like 'click here', 'here', or 'read more'?",
    trueDescription: "All links clearly describe their destination or action.",
    falseDescription: "One or more links use vague, ambiguous text out of context.",
  },
  {
    id: "link_generic_learn_more",
    wcagCriterion: "2.4.4",
    label: "No duplicate generic action links",
    category: "links",
    type: "noul",
    severity: "serious",
    instructions: "Do multiple links pointing to different destinations avoid repeating identical generic labels like 'Learn more' or 'View'?",
    trueDescription: "Links have unique, context-specific labels.",
    falseDescription: "Repeated generic link labels obscure distinct destinations.",
  },
  {
    id: "link_raw_url_label",
    wcagCriterion: "2.4.4",
    label: "Human-readable link labels",
    category: "links",
    type: "noul",
    severity: "moderate",
    instructions: "Do links present readable action text instead of raw URLs, file paths, or opaque IDs?",
    trueDescription: "Link text is concise and human-readable.",
    falseDescription: "At least one link exposes a raw URL, slug, or opaque token.",
  },
  {
    id: "link_new_window_warning",
    wcagCriterion: "3.2.5",
    label: "Clear navigation expectations",
    category: "links",
    type: "noul",
    severity: "moderate",
    instructions: "Do download or external-destination links clearly signal what happens when activated?",
    trueDescription: "Links accurately communicate download, external, or modal effects.",
    falseDescription: "Links trigger unexpected downloads or external jumps without notice.",
  },

  // Color cues (4 noul)
  {
    id: "color_only_status_cue",
    wcagCriterion: "1.4.1",
    label: "Non-color status indicators",
    category: "color",
    type: "noul",
    severity: "critical",
    instructions: "Are status indicators (eligible, pending, urgent, closed, available) conveyed with text or distinct shapes, not color alone?",
    trueDescription: "Every status cue has text, symbol, or pattern independent of color.",
    falseDescription: "At least one status relies purely on red/green/amber color differentiation.",
  },
  {
    id: "color_only_form_error",
    wcagCriterion: "1.4.1",
    label: "Non-color form error identification",
    category: "color",
    type: "noul",
    severity: "critical",
    instructions: "Are invalid or required form fields identified with clear text or icons rather than red borders or color alone?",
    trueDescription: "Errors and required fields are announced in text or ARIA state.",
    falseDescription: "Errors or required fields rely solely on color cues.",
  },
  {
    id: "color_only_deadline_urgency",
    wcagCriterion: "1.4.1",
    label: "Accessible urgency and deadline cues",
    category: "color",
    type: "noul",
    severity: "serious",
    instructions: "Are urgent deadlines, cutoffs, or warnings expressed explicitly in wording instead of color highlighting alone?",
    trueDescription: "Urgency and deadlines are legible even in monochrome or deuteranopia.",
    falseDescription: "Urgency is hidden in color coding without explicit wording.",
  },
  {
    id: "color_muted_hint_legibility",
    wcagCriterion: "1.4.3",
    label: "Legible secondary text contrast",
    category: "color",
    type: "noul",
    severity: "serious",
    instructions: "Do captions, helper hints, placeholders, and disabled-looking notices appear visually crisp and readable?",
    trueDescription: "Secondary hints and labels maintain strong perceived legibility.",
    falseDescription: "Muted or pale helper text appears washed out or hard to read.",
  },

  // Alt text (4 noul)
  {
    id: "alt_no_filename_text",
    wcagCriterion: "1.1.1",
    label: "No filename-based alt text",
    category: "alt-text",
    type: "noul",
    severity: "critical",
    instructions: "Are image alt texts free of raw filenames or camera strings like 'IMG_2041.png', 'hero.jpg', or 'banner-final'?",
    trueDescription: "All image alt texts are meaningful human descriptions or intentionally empty for decorative art.",
    falseDescription: "One or more images use a filename or export artifact as alt text.",
  },
  {
    id: "alt_no_generic_placeholder",
    wcagCriterion: "1.1.1",
    label: "No generic placeholder alt text",
    category: "alt-text",
    type: "noul",
    severity: "serious",
    instructions: "Do informative images avoid generic filler alt text like 'image', 'photo', 'graphic', 'icon', or 'logo'?",
    trueDescription: "Informative images describe the actual visual content or purpose.",
    falseDescription: "At least one informative image has vague placeholder alt text.",
  },
  {
    id: "alt_meaningful_visual_info",
    wcagCriterion: "1.1.1",
    label: "Essential visual information conveyed",
    category: "alt-text",
    type: "noul",
    severity: "serious",
    instructions: "Is critical visual information (maps, pass previews, QR codes, seating zones, charts) described in accessible text?",
    trueDescription: "Key visual information has equivalent accessible text.",
    falseDescription: "Essential visual details are missing from accessible names or captions.",
  },
  {
    id: "alt_decorative_silenced",
    wcagCriterion: "1.1.1",
    label: "Decorative graphics silenced",
    category: "alt-text",
    type: "noul",
    severity: "moderate",
    instructions: "Are purely decorative emojis, dividers, or ornamental graphics hidden from screen readers?",
    trueDescription: "Decorative items do not inject redundant noise into the accessibility tree.",
    falseDescription: "Decorative visuals clutter screen reader announcements.",
  },

  // Icons & controls (4 noul)
  {
    id: "icon_no_deceptive_affordance",
    wcagCriterion: "4.1.2",
    label: "Honest icon affordance",
    category: "icons",
    type: "noul",
    severity: "critical",
    instructions: "Do icon symbols match their actual action (no misleading checkmarks, X close glyphs, or lock/arrow icons that do the opposite)?",
    trueDescription: "Icons faithfully represent the control's real action.",
    falseDescription: "At least one icon is deceptive or contradicts its action.",
  },
  {
    id: "icon_controls_named",
    wcagCriterion: "4.1.2",
    label: "Named icon-only controls",
    category: "icons",
    type: "noul",
    severity: "critical",
    instructions: "Does every icon-only button or link expose a clear accessible name (aria-label or visually hidden text)?",
    trueDescription: "All icon-only controls have clear accessible names.",
    falseDescription: "One or more icon-only controls are nameless to screen readers.",
  },
  {
    id: "icon_close_control_unambiguous",
    wcagCriterion: "2.5.3",
    label: "Clear dismiss/close symbol",
    category: "icons",
    type: "noul",
    severity: "serious",
    instructions: "Are modal/dialog dismiss controls unmistakably labeled as Close/Dismiss rather than raw glyphs like 'x' or '×'?",
    trueDescription: "Close controls are clearly named and unambiguous.",
    falseDescription: "Close controls rely on bare glyphs or ambiguous labels.",
  },
  {
    id: "icon_interactive_semantics",
    wcagCriterion: "4.1.2",
    label: "Native interactive element roles",
    category: "icons",
    type: "noul",
    severity: "serious",
    instructions: "Are clickable cards, icon buttons, and toggles built with proper button/link semantics instead of plain div/span elements?",
    trueDescription: "Interactive controls expose accurate roles and states.",
    falseDescription: "Non-semantic elements appear to act as interactive controls.",
  },

  // Focus & modal traps (4 noul)
  {
    id: "focus_no_modal_trap",
    wcagCriterion: "2.1.2",
    label: "No keyboard focus trap",
    category: "focus",
    type: "noul",
    severity: "critical",
    instructions: "Can keyboard users always exit modals, overlays, and widgets without getting trapped inside?",
    trueDescription: "Keyboard navigation can cleanly enter and exit overlays.",
    falseDescription: "A modal or overlay traps keyboard focus with no safe exit.",
  },
  {
    id: "focus_escape_dismissal",
    wcagCriterion: "2.1.2",
    label: "Escape key dismissal support",
    category: "focus",
    type: "noul",
    severity: "critical",
    instructions: "Do open dialogs or popovers clearly allow dismissal via the Escape key or an equivalent keyboard shortcut?",
    trueDescription: "Overlays support straightforward Escape key dismissal.",
    falseDescription: "Overlays lack clear Escape dismissal cues or keyboard support.",
  },
  {
    id: "focus_close_control_focusable",
    wcagCriterion: "2.1.1",
    label: "Focusable close/cancel control",
    category: "focus",
    type: "noul",
    severity: "critical",
    instructions: "Is every dialog close or cancel control reachable by Tab (not hidden behind tabindex=-1 or non-interactive markup)?",
    trueDescription: "Close and cancel controls are in the natural Tab order.",
    falseDescription: "A close or cancel control cannot be reached with Tab.",
  },
  {
    id: "focus_logical_order",
    wcagCriterion: "2.4.3",
    label: "Logical reading and tab order",
    category: "focus",
    type: "noul",
    severity: "serious",
    instructions: "Does the accessibility tree order match the logical visual reading and task sequence?",
    trueDescription: "Focus and reading order follow a predictable visual flow.",
    falseDescription: "Focus order jumps erratically or obscures primary actions.",
  },

  // Hierarchy (4 score 0..3)
  {
    id: "hierarchy_visual_clarity",
    wcagCriterion: "1.3.1",
    label: "Visual hierarchy clarity",
    category: "hierarchy",
    type: "score",
    severity: "moderate",
    instructions: "Score how clearly the page visually structures its actual content (headings, sections, and any actions or notices present). Simple informational pages with a clear heading and concise text should score 2 or 3 even without forms or buttons.",
    scoreCriteria: [
      "Flat or chaotic layout; key headings or content are buried.",
      "Weak visual hierarchy; sections or key points are hard to distinguish.",
      "Clear, readable structure suited to the page's content.",
      "Crisp, scannable hierarchy that makes the page effortless to read.",
    ],
  },
  {
    id: "hierarchy_heading_semantics",
    wcagCriterion: "2.4.6",
    label: "Heading structure and clarity",
    category: "hierarchy",
    type: "score",
    severity: "serious",
    instructions: "Score whether headings accurately outline page sections without skipped levels or vague titles.",
    scoreCriteria: [
      "No useful headings or headings are purely decorative/misused.",
      "Headings exist but skip levels or fail to summarize sections.",
      "Mostly logical heading outline with descriptive titles.",
      "Well-nested, descriptive heading hierarchy for rapid navigation.",
    ],
  },
  {
    id: "hierarchy_action_affordance",
    wcagCriterion: "2.5.8",
    label: "Primary action affordance",
    category: "hierarchy",
    type: "score",
    severity: "serious",
    instructions: "Score how unmistakably buttons and links look interactive, adequately sized, and distinguishable from plain text.",
    scoreCriteria: [
      "Interactive controls look like plain text or tiny targets.",
      "Inconsistent affordances; some controls are hard to spot or distinguish.",
      "Controls are generally clear and distinguishable with minor gaps.",
      "All controls have strong, unmistakable visual and target affordance.",
    ],
  },
  {
    id: "hierarchy_landmark_coherence",
    wcagCriterion: "1.3.1",
    label: "Landmark region coherence",
    category: "hierarchy",
    type: "score",
    severity: "moderate",
    instructions: "Score whether primary content is wrapped in semantic landmarks (from the landmarks: line). On simple informational pages, having a <main> landmark alone is sufficient to pass (score 2 or 3); only fail when landmarks: NONE or major content sits outside landmarks.",
    scoreCriteria: [
      "No semantic landmarks at all (landmarks: NONE).",
      "Major content or dialogs sit outside semantic landmarks.",
      "Primary content is properly wrapped in <main> (sufficient for simple pages).",
      "Clean, well-structured landmarks enabling effortless screen-reader jumps.",
    ],
  },

  // Cognitive load & comprehension (4 score 0..3)
  {
    id: "cognitive_load_simplicity",
    wcagCriterion: "3.1.5",
    label: "Cognitive load simplicity",
    category: "cognitive",
    type: "score",
    severity: "moderate",
    instructions: "Score how effortlessly a stressed first-time user can complete the core task without unnecessary jargon or clutter.",
    scoreCriteria: [
      "Overwhelming, cluttered, or confusing flow likely to cause drop-off.",
      "Notable friction or dense wording requiring careful re-reading.",
      "Manageable flow with minor simplification opportunities.",
      "Calm, concise, and immediately actionable experience.",
    ],
  },
  {
    id: "cognitive_deadline_clarity",
    wcagCriterion: "3.3.1",
    label: "Deadline and consequence clarity",
    category: "cognitive",
    type: "score",
    severity: "serious",
    instructions: "Score how clearly time-sensitive cutoffs, fees, eligibility rules, or renewal requirements are stated.",
    scoreCriteria: [
      "Critical deadlines or consequences are hidden or contradictory.",
      "Deadlines appear buried in fine print or vague phrasing.",
      "Deadlines are stated clearly though emphasis could improve.",
      "Deadlines, eligibility, and next steps are unmistakably clear.",
    ],
  },
  {
    id: "cognitive_error_recovery",
    wcagCriterion: "3.3.3",
    label: "Error recovery guidance",
    category: "cognitive",
    type: "score",
    severity: "serious",
    instructions: "Score whether form instructions and error states clearly explain expected formats and how to recover.",
    scoreCriteria: [
      "No format hints or unhelpful error feedback.",
      "Minimal hints; users must guess how to fix mistakes.",
      "Helpful guidance for most inputs with minor omissions.",
      "Explicit format hints, required markers, and clear recovery steps.",
    ],
  },
  {
    id: "cognitive_label_comprehension",
    wcagCriterion: "3.3.2",
    label: "Form and control label clarity",
    category: "cognitive",
    type: "score",
    severity: "serious",
    instructions: "Score whether every visible input, checkbox, select, and action uses plain, unambiguous labels.",
    scoreCriteria: [
      "Missing or cryptic labels requiring guesswork.",
      "Several inputs rely solely on placeholders or ambiguous wording.",
      "Labels are mostly explicit and clear.",
      "Every control has a clear, persistent, plain-language label.",
    ],
  },
] as const;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export type DecisionQuestionEntry =
  | {
      type: "noul";
      instructions: string;
      criteria: {
        true_description: string;
        false_description: string;
      };
    }
  | {
      type: "score";
      instructions: string;
      criteria: Array<string>;
    };

const GATE_FEATURE_REQUIREMENTS: Record<string, keyof DocumentFeatureFlags> = {
  link_ambiguous_text: "hasLinks",
  link_generic_learn_more: "hasLinks",
  link_raw_url_label: "hasLinks",
  link_new_window_warning: "hasLinks",
  color_only_form_error: "hasForms",
  cognitive_error_recovery: "hasForms",
  cognitive_label_comprehension: "hasForms",
  color_only_deadline_urgency: "hasDeadlines",
  cognitive_deadline_clarity: "hasDeadlines",
  alt_no_filename_text: "hasImages",
  alt_no_generic_placeholder: "hasImages",
  alt_meaningful_visual_info: "hasImages",
  alt_decorative_silenced: "hasImages",
  icon_close_control_unambiguous: "hasModals",
  focus_no_modal_trap: "hasModals",
  focus_escape_dismissal: "hasModals",
  focus_close_control_focusable: "hasModals",
};

const PLACEHOLDER_SKIPPED_GATES: Record<string, keyof DocumentFeatureFlags> = {
  alt_no_generic_placeholder: "hasImagePlaceholder",
  alt_meaningful_visual_info: "hasImagePlaceholder",
  hierarchy_heading_semantics: "hasHeadingPlaceholder",
  hierarchy_visual_clarity: "hasHeadingPlaceholder",
  cognitive_load_simplicity: "hasHeadingPlaceholder",
  link_ambiguous_text: "hasLinkPlaceholder",
  link_generic_learn_more: "hasLinkPlaceholder",
  link_new_window_warning: "hasLinkPlaceholder",
  icon_controls_named: "hasButtonPlaceholder",
};

const INTERACTIVE_ONLY_GATES = new Set<string>([
  "hierarchy_action_affordance",
  "icon_controls_named",
  "icon_no_deceptive_affordance",
]);

export const ADVISORY_SCORE_GATE_IDS = new Set<string>([
  "hierarchy_visual_clarity",
  "hierarchy_action_affordance",
  "cognitive_load_simplicity",
  "cognitive_deadline_clarity",
  "cognitive_error_recovery",
]);

/**
 * Filters WCAG_GATES down to checks that actually apply to the audited document.
 * When `features` is omitted, returns all 28 gates (backward-compatible default).
 */
export function getApplicableGates(
  features?: DocumentFeatureFlags,
): readonly WcagGateDefinition[] {
  if (!features) return WCAG_GATES;
  return WCAG_GATES.filter((gate) => {
    if (gate.id === "focus_no_modal_trap") {
      if (!features.hasModals && !features.hasElementFocusTrap) return false;
    } else {
      const req = gate.requiresFeature ?? GATE_FEATURE_REQUIREMENTS[gate.id];
      if (req && !features[req]) return false;
    }
    if (
      gate.id === "cognitive_error_recovery" &&
      features.hasConstrainedInputsOrErrors === false
    ) {
      return false;
    }
    if (
      (features.hasActionControls === false ||
        features.hasInteractiveControls === false) &&
      INTERACTIVE_ONLY_GATES.has(gate.id)
    ) {
      return false;
    }
    if (
      features.hasExternalOrDownloadLinks === false &&
      gate.id === "link_new_window_warning"
    ) {
      return false;
    }
    if (
      features.hasDecorativeGraphics === false &&
      gate.id === "alt_decorative_silenced"
    ) {
      return false;
    }
    if (
      features.hasIconControls === false &&
      gate.id === "icon_no_deceptive_affordance"
    ) {
      return false;
    }
    const placeholderFlag = PLACEHOLDER_SKIPPED_GATES[gate.id];
    if (placeholderFlag && features[placeholderFlag]) return false;
    return true;
  });
}

/**
 * Converts applicable WCAG gates into the @google/genai Decisions API `questions` map.
 */
export function buildDecisionQuestions(
  gates: readonly WcagGateDefinition[] = WCAG_GATES,
): Record<string, DecisionQuestionEntry> & Record<string, Decisions.Question> {
  const questions: Record<string, DecisionQuestionEntry> = {};

  for (const gate of gates) {
    if (gate.type === "noul") {
      questions[gate.id] = {
        type: "noul",
        instructions: `[WCAG ${gate.wcagCriterion}] ${gate.instructions}`,
        criteria: {
          true_description: gate.trueDescription ?? "Compliant / passes criterion.",
          false_description: gate.falseDescription ?? "Violation / fails criterion.",
        },
      };
    } else {
      questions[gate.id] = {
        type: "score",
        instructions: `[WCAG ${gate.wcagCriterion}] ${gate.instructions}`,
        criteria: gate.scoreCriteria
          ? [...gate.scoreCriteria]
          : ["Poor", "Weak", "Acceptable", "Strong"],
      };
    }
  }

  return questions;
}

export interface TokenBudgetResult {
  trimmedTree: string;
  compactA11yTree: string;
  treeTokens: number;
  imageTokens: number;
  questionsTokens: number;
  estimatedTotalTokens: number;
  estimatedInputTokens: number;
  truncated: boolean;
}

/**
 * Enforces the strict <= 950 input token budget per gemini-decision-2 call:
 * low-res 512px PNG (~280 tok) + compact a11y tree (<= 270 tok) + question map (~400 tok).
 */
export function enforceTokenBudget(
  compactA11yTree: string,
  hasImage: boolean,
): TokenBudgetResult {
  const imageTokens = hasImage ? ESTIMATED_IMAGE_TOKENS : 0;
  const questionsTokens = ESTIMATED_QUESTIONS_TOKENS;
  const remainingForTree = Math.min(
    MAX_A11Y_TREE_TOKENS,
    MAX_DECISION_INPUT_TOKENS - imageTokens - questionsTokens,
  );
  const maxTreeChars = Math.max(0, remainingForTree * 4);

  const normalized = compactA11yTree.trim();
  const truncated = normalized.length > maxTreeChars;
  const trimmedTree = truncated
    ? `${normalized.slice(0, Math.max(0, maxTreeChars - 3))}...`
    : normalized;

  const treeTokens = estimateTokens(trimmedTree);
  const estimatedTotalTokens = treeTokens + imageTokens + questionsTokens;

  return {
    trimmedTree,
    compactA11yTree: trimmedTree,
    treeTokens,
    imageTokens,
    questionsTokens,
    estimatedTotalTokens,
    estimatedInputTokens: estimatedTotalTokens,
    truncated,
  };
}
