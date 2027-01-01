import type {
  AxeViolationItem,
  DeterministicAuditResult,
  FocusNodeItem,
  FocusTrapFinding,
  PresetId,
} from "../types/audit";

export interface AgentManifestAction {
  id: string;
  role: string;
  name: string;
  selector: string;
  voicePhrases: string[];
  agentReady: boolean;
  blockerReason?: string;
}

export interface AgentManifestSummary {
  totalActions: number;
  readyActions: number;
  blockedActions: number;
  readinessScore: number;
  focusTrapCount: number;
  violationCount: number;
  passesCount: number;
}

export interface AgentsManifest {
  schemaVersion: "1.0";
  standard: "agents.json-compatible / WCAG 2.2 AA";
  generatedAt: string;
  source: PresetId;
  readinessScore: number;
  actions: AgentManifestAction[];
  summary: AgentManifestSummary;
}

export interface BuildAgentsManifestInput {
  presetId: PresetId;
  auditResult: DeterministicAuditResult;
}

const NAMING_VIOLATION_IDS = new Set([
  "aria-command-name",
  "aria-input-field-name",
  "aria-meter-name",
  "aria-progressbar-name",
  "aria-toggle-field-name",
  "button-name",
  "input-button-name",
  "label",
  "link-name",
  "select-name",
]);

const FOCUS_VIOLATION_IDS = new Set([
  "aria-hidden-focus",
  "focus-order-semantics",
  "focus-trap",
  "nested-interactive",
  "tabindex",
]);

function collapseWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeSelector(selector: string): string {
  return collapseWhitespace(selector).toLowerCase();
}

function isDescendantSelector(child: string, ancestor: string): boolean {
  if (!child || !ancestor || child === ancestor) return false;
  if (!child.startsWith(ancestor)) return false;
  const next = child.charAt(ancestor.length);
  return next === " " || next === ">" || next === "+" || next === "~";
}

function extractIds(selector: string): Set<string> {
  const ids = new Set<string>();
  const matcher = /#([a-zA-Z_][\w-]*)/g;
  let match = matcher.exec(selector);
  while (match !== null) {
    ids.add(match[1].toLowerCase());
    match = matcher.exec(selector);
  }
  return ids;
}

function selectorsOverlap(first: string, second: string): boolean {
  const a = normalizeSelector(first);
  const b = normalizeSelector(second);
  if (!a || !b) return false;
  if (a === b) return true;
  if (isDescendantSelector(a, b) || isDescendantSelector(b, a)) return true;
  const aIds = extractIds(a);
  for (const id of extractIds(b)) {
    if (aIds.has(id)) return true;
  }
  return false;
}

function deriveRole(node: FocusNodeItem): string {
  const role = node.role.trim().toLowerCase();
  if (role && role !== "generic" && role !== "div" && role !== "span") {
    return role;
  }
  const tag = node.tagName.trim().toLowerCase();
  switch (tag) {
    case "a":
      return "link";
    case "button":
    case "summary":
      return "button";
    case "select":
      return "combobox";
    case "textarea":
      return "textbox";
    case "input":
      return "textbox";
    default:
      return role || tag || "generic";
  }
}

function buildVoicePhrases(name: string, role: string): string[] {
  const spokenName = collapseWhitespace(name).toLowerCase();
  let primary = "activate";
  let secondary = "click";
  if (role === "link") {
    primary = "open";
    secondary = "go to";
  } else if (role === "button") {
    primary = "click";
    secondary = "press";
  } else if (role === "checkbox" || role === "switch") {
    primary = "toggle";
    secondary = "check";
  } else if (
    role === "radio" ||
    role === "tab" ||
    role === "option" ||
    role === "menuitem"
  ) {
    primary = "select";
    secondary = "choose";
  } else if (
    role === "textbox" ||
    role === "searchbox" ||
    role === "combobox" ||
    role === "spinbutton"
  ) {
    primary = "type in";
    secondary = "focus";
  } else if (role === "slider") {
    primary = "adjust";
    secondary = "set";
  }

  const candidates = spokenName
    ? [`${primary} ${spokenName}`, `${secondary} ${spokenName}`, spokenName]
    : [`${primary} ${role}`, `${secondary} ${role}`, role];

  const phrases: string[] = [];
  for (const candidate of candidates) {
    if (candidate && !phrases.includes(candidate)) {
      phrases.push(candidate);
    }
  }
  return phrases;
}

function findTrapBlockerReasons(
  node: FocusNodeItem,
  focusTraps: FocusTrapFinding[],
): string[] {
  const reasons: string[] = [];
  for (const trap of focusTraps) {
    const isTrapping =
      trap.blocksEscape || trap.blocksTabEscape || !trap.hasFocusableClose;
    if (!isTrapping) continue;

    const matchesTrap =
      selectorsOverlap(node.selector, trap.selector) ||
      (Boolean(trap.closeControlSelector) &&
        selectorsOverlap(node.selector, trap.closeControlSelector ?? ""));
    if (!matchesTrap) continue;

    if (trap.blocksTabEscape) reasons.push("Focus trap blocks Tab");
    if (trap.blocksEscape) reasons.push("Focus trap blocks Escape");
    if (!trap.hasFocusableClose) {
      reasons.push("Focus trap has no focusable close");
    }
    if (reasons.length === 0) reasons.push("Inside focus trap");
  }
  return reasons;
}

function findViolationBlockerReasons(
  node: FocusNodeItem,
  violations: AxeViolationItem[],
): string[] {
  const reasons: string[] = [];
  const seenViolationIds = new Set<string>();
  for (const violation of violations) {
    const isRelevantViolation =
      NAMING_VIOLATION_IDS.has(violation.id) ||
      FOCUS_VIOLATION_IDS.has(violation.id);
    if (!isRelevantViolation || seenViolationIds.has(violation.id)) continue;
    const affectsNode = violation.nodes.some((violationNode) =>
      violationNode.target.some((target) =>
        selectorsOverlap(target, node.selector),
      ),
    );
    if (!affectsNode) continue;
    seenViolationIds.add(violation.id);
    reasons.push(`Axe violation: ${violation.id}`);
  }
  return reasons;
}

function buildAction(node: FocusNodeItem, auditResult: DeterministicAuditResult): AgentManifestAction {
  const role = deriveRole(node);
  const accessibleName = collapseWhitespace(node.accessibleName);
  const textPreview = collapseWhitespace(node.textPreview);
  const name = accessibleName || textPreview || `Unnamed ${role}`;

  const blockerReasons: string[] = [];
  const pushReason = (reason: string) => {
    if (reason && !blockerReasons.includes(reason)) {
      blockerReasons.push(reason);
    }
  };

  if (node.isNameless || accessibleName.length === 0) {
    pushReason("Missing accessible name");
  }
  if (node.isAmbiguousLink) {
    pushReason("Ambiguous link text");
  }
  for (const reason of findTrapBlockerReasons(node, auditResult.focusTraps)) {
    pushReason(reason);
  }
  for (const reason of findViolationBlockerReasons(node, auditResult.violations)) {
    pushReason(reason);
  }

  const agentReady = blockerReasons.length === 0;
  const action: AgentManifestAction = {
    id: `action-${node.index}`,
    role,
    name,
    selector: node.selector,
    voicePhrases: buildVoicePhrases(name, role),
    agentReady,
  };
  if (!agentReady) {
    action.blockerReason = blockerReasons.join("; ");
  }
  return action;
}

export function buildAgentsManifest({
  presetId,
  auditResult,
}: BuildAgentsManifestInput): AgentsManifest {
  const actions = auditResult.focusNodes.map((node) =>
    buildAction(node, auditResult),
  );
  const readyActions = actions.filter((action) => action.agentReady).length;
  const totalActions = actions.length;
  const blockedActions = totalActions - readyActions;
  const readinessScore =
    totalActions === 0
      ? 100
      : Math.round((readyActions / totalActions) * 100);

  return {
    schemaVersion: "1.0",
    standard: "agents.json-compatible / WCAG 2.2 AA",
    generatedAt: auditResult.timestamp,
    source: presetId,
    readinessScore,
    actions,
    summary: {
      totalActions,
      readyActions,
      blockedActions,
      readinessScore,
      focusTrapCount: auditResult.focusTraps.length,
      violationCount: auditResult.violations.length,
      passesCount: auditResult.passesCount,
    },
  };
}
