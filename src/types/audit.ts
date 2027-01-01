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
}

export interface DocumentFeatureFlags {
  hasForms: boolean;
  hasModals: boolean;
  hasImages: boolean;
  hasLinks: boolean;
  hasDeadlines: boolean;
  hasColorDots: boolean;
  hasImagePlaceholder?: boolean;
  hasHeadingPlaceholder?: boolean;
  hasLinkPlaceholder?: boolean;
  hasButtonPlaceholder?: boolean;
}

export interface FocusStepPayload {
  index: number;
  total: number;
  node: FocusNodeItem | null;
  inModal?: boolean;
  modalTitle?: string;
  isTrapped?: boolean;
  trapReason?: string;
  eventNotice?: string;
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
  overallScore: number;
  skippedGateCount?: number;
  error?: string;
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
