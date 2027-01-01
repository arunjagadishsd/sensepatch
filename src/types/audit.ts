export type PresetId =
  | "municipal-aid"
  | "transit-pass"
  | "event-checkout"
  | "custom";

export type VisionLensMode =
  | "default"
  | "blind-keyboard"
  | "deuteranopia"
  | "low-vision";

export interface PresetDefinition {
  id: Exclude<PresetId, "custom">;
  name: string;
  shortName: string;
  category: string;
  summary: string;
  deadlineNote: string;
  html: string;
  expectedDeterministicBugs: string[];
  expectedSemanticBugs: string[];
}

export interface AxeNodeItem {
  target: string[];
  html: string;
  failureSummary?: string;
}

export type ImpactLevel = "critical" | "serious" | "moderate" | "minor" | null;

export interface AxeViolationItem {
  id: string;
  impact: ImpactLevel;
  description: string;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: AxeNodeItem[];
}

export interface BoundingRectSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FocusNodeItem {
  index: number;
  selector: string;
  tagName: string;
  role: string;
  accessibleName: string;
  textPreview: string;
  announcement: string;
  tabIndex: number;
  isNameless: boolean;
  isAmbiguousLink: boolean;
  rect: BoundingRectSnapshot;
}

export interface FocusTrapFinding {
  id: string;
  selector: string;
  title: string;
  description: string;
  blocksEscape: boolean;
  blocksTabEscape: boolean;
  hasFocusableClose: boolean;
  closeControlSelector?: string;
  severity: "critical" | "serious";
  isTrueKeyboardTrap?: boolean;
  hasKeyboardExitControl?: boolean;
  keyboardExitControl?: string;
  trapKind?: "modal" | "element";
}

export interface DocumentFeatureFlags {
  hasForms: boolean;
  hasModals: boolean;
  hasImages: boolean;
  hasLinks: boolean;
  hasDeadlines: boolean;
  hasColorDots: boolean;
  hasInteractiveControls?: boolean;
  hasActionControls?: boolean;
  hasExternalOrDownloadLinks?: boolean;
  hasDecorativeGraphics?: boolean;
  hasIconControls?: boolean;
  hasImagePlaceholder?: boolean;
  hasHeadingPlaceholder?: boolean;
  hasLinkPlaceholder?: boolean;
  hasButtonPlaceholder?: boolean;
  hasElementFocusTrap?: boolean;
  hasConstrainedInputsOrErrors?: boolean;
}

export interface DeterministicEvidenceSummary {
  axeViolationIds: string[];
  hasMainLandmark: boolean;
  landmarks: string[];
  hasH1: boolean;
  headingCount: number;
  headingSkipCount: number;
  linkCount: number;
  ambiguousLinks: string[];
  duplicateGenericLinks: string[];
  rawUrlLinks: string[];
  inputCount: number;
  labeledInputCount: number;
  unlabeledInputs: string[];
  placeholderOnlyInputs: string[];
  imageCount: number;
  missingAltImages: string[];
  filenameAltImages: string[];
  genericAltImages: string[];
  descriptiveAltImages: string[];
  hasFigureCaptionOrDataTable: boolean;
  nonSemanticClickables: string[];
  namelessControls: string[];
  unhiddenDecorativeCount: number;
  emptyColorDotCount: number;
  positiveTabindexCount: number;
  visualOrderMismatchCount: number;
  modalCount: number;
  modalBareGlyphCloseCount: number;
  focusTrapCount: number;
  modalVerification: ModalVerificationCheck[];
}

export interface FocusStepPayload {
  index: number;
  total: number;
  node: FocusNodeItem | null;
  inModal?: boolean;
  modalTitle?: string;
  isTrapped?: boolean;
  hasDismissalIssue?: boolean;
  hasKeyboardExitControl?: boolean;
  keyboardExitControl?: string;
  trapReason?: string;
  eventNotice?: string;
  nextAnnouncement?: string;
}

export interface ModalVerificationCheck {
  selector: string;
  hasFocusableClose: boolean;
  escapeCloses: boolean;
  focusContainment: boolean;
  noEscapeTrap: boolean;
  hasKeyboardExitControl?: boolean;
  keyboardExitControl?: string;
  isTrueKeyboardTrap?: boolean;
}

export interface FunctionalSnapshot {
  formCount: number;
  inputCount?: number;
  buttonCount: number;
  linkCount: number;
  modalCount: number;
  headingCount: number;
  visibleWordCount: number;
  runtimeErrorCount: number;
  runtimeErrors: string[];
  modalTriggerOpensModal: boolean;
  modalEscapeDismisses?: boolean;
  modalFocusContained?: boolean;
  behavioralProbes?: Array<{
    id: string;
    label: string;
    passed: boolean;
    detail: string;
  }>;
}

export interface FunctionalRegressionChecks {
  runtimeErrorsClear: boolean;
  formCountPreserved: boolean;
  inputCountPreserved?: boolean;
  buttonCountPreserved: boolean;
  linkCountPreserved?: boolean;
  modalCountPreserved: boolean;
  modalTriggerPreserved?: boolean;
  visibleWordCountPreserved: boolean;
}

export interface FunctionalRegressionCheck {
  passed: boolean;
  runtimeErrors: string[];
  baseline: FunctionalSnapshot;
  after: FunctionalSnapshot;
  checks: FunctionalRegressionChecks;
  scopeNote?: string;
  evidence?: Array<{
    check: string;
    passed: boolean;
    detail: string;
  }>;
}

export interface DeterministicAuditResult {
  timestamp: string;
  durationMs: number;
  violations: AxeViolationItem[];
  passesCount: number;
  incompleteCount: number;
  focusNodes: FocusNodeItem[];
  focusTraps: FocusTrapFinding[];
  compactA11yTree: string;
  estimatedA11yTokens: number;
  hasModalOpen: boolean;
  htmlLangMissing: boolean;
  features?: DocumentFeatureFlags;
  deterministicFacts?: DeterministicEvidenceSummary;
  modalVerification?: ModalVerificationCheck[];
  runtimeErrors?: string[];
  functionalSnapshot?: FunctionalSnapshot;
  error?: string;
}

export type SemanticGateType = "noul" | "score";

export interface SemanticGateItem {
  id: string;
  wcagCriterion: string;
  label: string;
  category: "links" | "color" | "alt-text" | "icons" | "focus" | "hierarchy" | "cognitive";
  type: SemanticGateType;
  /** Probability [0, 1] for noul gates, or normalized score for score gates. */
  probability: number;
  /** Raw 0..3 integer or weighted score for score-type gates. */
  score?: number;
  passed: boolean;
  severity: "critical" | "serious" | "moderate";
  reason: string;
  evidence?: string;
  verificationSource?:
    | "deterministic_dom"
    | "multimodal_ai"
    | "reconciled_by_dom"
    | "advisory_rubric";
  advisory?: boolean;
  rawModelPassed?: boolean;
  reconciliationNote?: string;
}

export interface SemanticGateResult {
  configured: boolean;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  mode: "multimodal" | "a11y-tree-only" | "unconfigured";
  cacheHit: boolean;
  gates: SemanticGateItem[];
  failingGateIds: string[];
  actionableFailingGateIds?: string[];
  advisoryGateIds?: string[];
  reconciledGateCount?: number;
  overallScore: number;
  skippedGateCount?: number;
  error?: string;
}

export interface RepairReconciliationSummary {
  resolvedDeterministicIssues: string[];
  resolvedSemanticGates: string[];
  remainingActionableBarriers: string[];
  advisorySuggestions: string[];
  inferredWordingForHumanReviewCount: number;
}

export interface NeedsHumanReviewItem {
  target: string;
  suggestion: string;
  reason: string;
}

export interface PatchCompileTurn {
  turn: number;
  interactionId?: string;
  previousInteractionId?: string;
  model: string;
  fallbackTier?: string;
  latencyMs: number;
  outputTokens?: number;
  summary: string;
  rationale: string[];
  needsHumanReview?: NeedsHumanReviewItem[];
  patchedHtml: string;
  unifiedDiff?: string;
  deterministicAfter?: {
    violationCount: number;
    focusTrapCount: number;
    passesCount: number;
    remainingIssues: string[];
  };
  semanticAfter?: {
    failingGateCount: number;
    overallScore: number;
    remainingGateIds: string[];
  };
  status: "applied" | "verified" | "needs_repair" | "failed" | "unconfigured";
  error?: string;
}

export interface TelemetryInfo {
  apiConfigured: boolean;
  auditMs: number | null;
  decisionModel: string | null;
  decisionOutputTokens: number | null;
  decisionMode: "multimodal" | "a11y-tree-only" | "unconfigured";
  activePatchModel: string | null;
  ttsModel: string | null;
  cacheHit: boolean;
  fallbackTier: string | null;
}

export interface HealthResponse {
  configured: boolean;
}

export interface ScreenReaderTtsRequest {
  text: string;
  voice?: string;
}

export interface ScreenReaderTtsResponse {
  configured: boolean;
  model?: string;
  audioBase64?: string;
  mimeType?: string;
  latencyMs?: number;
  fallback?: "web_speech";
  reason?: string;
}

export interface VoiceCommandResultPayload {
  command: string;
  matched: boolean;
  actionText: string;
  selector?: string;
  accessibleName?: string;
}

export interface ExecutionTraceEntry {
  id: string;
  timestamp: string;
  endpoint:
    | "/api/audit-semantic"
    | "/api/compile-patch"
    | "/api/screen-reader-tts";
  model: string | null;
  interactionId?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs: number;
  cacheHit?: boolean;
  fallbackTier?: string | null;
  note?: string | null;
  status: "ok" | "fallback" | "error" | "unconfigured";
}
