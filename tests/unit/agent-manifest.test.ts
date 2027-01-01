import { describe, expect, it } from "vitest";
import { buildAgentsManifest } from "../../src/lib/agent-manifest";
import type {
  DeterministicAuditResult,
  FocusNodeItem,
  FocusTrapFinding,
} from "../../src/types/audit";

function makeNode(overrides: Partial<FocusNodeItem> & { index: number }): FocusNodeItem {
  return {
    selector: `#control-${overrides.index}`,
    tagName: "BUTTON",
    role: "button",
    accessibleName: `Control ${overrides.index}`,
    textPreview: `Control ${overrides.index}`,
    announcement: `Control ${overrides.index}`,
    tabIndex: 0,
    isNameless: false,
    isAmbiguousLink: false,
    rect: { x: 0, y: 0, width: 100, height: 40 },
    ...overrides,
  };
}

function makeTrap(overrides: Partial<FocusTrapFinding> = {}): FocusTrapFinding {
  return {
    id: "trap-1",
    selector: "#trap-modal",
    title: "Modal traps focus",
    description: "Keyboard focus cannot leave the modal.",
    blocksEscape: true,
    blocksTabEscape: true,
    hasFocusableClose: false,
    severity: "critical",
    ...overrides,
  };
}

function makeAudit(
  overrides: Partial<DeterministicAuditResult> = {},
): DeterministicAuditResult {
  return {
    timestamp: "2026-01-01T00:00:00.000Z",
    durationMs: 250,
    violations: [],
    passesCount: 0,
    incompleteCount: 0,
    focusNodes: [],
    focusTraps: [],
    compactA11yTree: "- document\n  - button \"Submit\"",
    estimatedA11yTokens: 12,
    hasModalOpen: false,
    htmlLangMissing: false,
    ...overrides,
  };
}

describe("buildAgentsManifest", () => {
  it("marks broken controls as not ready and produces a low readiness score", () => {
    const audit = makeAudit({
      timestamp: "2026-01-01T12:34:56.000Z",
      passesCount: 7,
      focusNodes: [
        makeNode({ index: 0, selector: "#go", accessibleName: "Submit application", textPreview: "Submit" }),
        makeNode({ index: 1, selector: "#nameless-btn", accessibleName: "", textPreview: "", isNameless: true }),
        makeNode({
          index: 2,
          selector: "#modal > a.more",
          tagName: "A",
          role: "link",
          accessibleName: "Learn more",
          isAmbiguousLink: true,
        }),
        makeNode({ index: 3, selector: "#trap-modal #next", accessibleName: "Next step" }),
      ],
      focusTraps: [makeTrap()],
      violations: [
        {
          id: "button-name",
          impact: "critical",
          description: "Buttons must have discernible text",
          help: "Ensure buttons have discernible text",
          helpUrl: "https://dequeuniversity.com/rules/axe/4.9/button-name",
          tags: ["wcag2a", "wcag412"],
          nodes: [{ target: ["#nameless-btn"], html: "<button></button>" }],
        },
        {
          id: "color-contrast",
          impact: "serious",
          description: "Elements must meet contrast ratio thresholds",
          help: "Elements must meet contrast",
          helpUrl: "https://dequeuniversity.com/rules/axe/4.9/color-contrast",
          tags: ["wcag2aa", "wcag143"],
          nodes: [{ target: ["#unrelated"], html: "<p>Low contrast</p>" }],
        },
      ],
    });

    const manifest = buildAgentsManifest({ presetId: "municipal-aid", auditResult: audit });

    expect(manifest.schemaVersion).toBe("1.0");
    expect(manifest.standard).toBe("agents.json-compatible / WCAG 2.2 AA");
    expect(manifest.generatedAt).toBe("2026-01-01T12:34:56.000Z");
    expect(manifest.source).toBe("municipal-aid");
    expect(manifest.readinessScore).toBe(25);
    expect(manifest.actions).toHaveLength(4);
    expect(manifest.summary).toEqual({
      totalActions: 4,
      readyActions: 1,
      blockedActions: 3,
      readinessScore: 25,
      focusTrapCount: 1,
      violationCount: 2,
      passesCount: 7,
    });

    const [readyAction, namelessAction, ambiguousAction, trappedAction] = manifest.actions;

    expect(readyAction.id).toBe("action-0");
    expect(readyAction.role).toBe("button");
    expect(readyAction.name).toBe("Submit application");
    expect(readyAction.selector).toBe("#go");
    expect(readyAction.voicePhrases).toEqual([
      "click submit application",
      "press submit application",
      "submit application",
    ]);
    expect(readyAction.agentReady).toBe(true);
    expect("blockerReason" in readyAction).toBe(false);

    expect(namelessAction.agentReady).toBe(false);
    expect(namelessAction.name).toBe("Unnamed button");
    expect(namelessAction.blockerReason).toContain("Missing accessible name");
    expect(namelessAction.blockerReason).toContain("Axe violation: button-name");

    expect(ambiguousAction.agentReady).toBe(false);
    expect(ambiguousAction.name).toBe("Learn more");
    expect(ambiguousAction.role).toBe("link");
    expect(ambiguousAction.blockerReason).toContain("Ambiguous link text");

    expect(trappedAction.agentReady).toBe(false);
    expect(trappedAction.blockerReason).toContain("Focus trap blocks Tab");
    expect(trappedAction.blockerReason).toContain("Focus trap blocks Escape");
    expect(trappedAction.blockerReason).toContain("Focus trap has no focusable close");
  });

  it("marks repaired controls as ready with a perfect score", () => {
    const audit = makeAudit({
      timestamp: "2026-02-02T08:00:00.000Z",
      passesCount: 12,
      focusNodes: [
        makeNode({ index: 0, selector: "#save", accessibleName: "Save changes" }),
        makeNode({ index: 1, selector: "#cancel", accessibleName: "Cancel" }),
        makeNode({
          index: 2,
          selector: "#details-link",
          tagName: "A",
          role: "link",
          accessibleName: "View case details",
        }),
      ],
    });

    const manifest = buildAgentsManifest({ presetId: "custom", auditResult: audit });

    expect(manifest.readinessScore).toBe(100);
    expect(manifest.actions.every((action) => action.agentReady)).toBe(true);
    expect(manifest.actions.every((action) => !("blockerReason" in action))).toBe(true);
    expect(manifest.actions.every((action) => action.voicePhrases.length > 0)).toBe(true);
    expect(manifest.actions[2].voicePhrases).toEqual([
      "open view case details",
      "go to view case details",
      "view case details",
    ]);
    expect(manifest.summary).toEqual({
      totalActions: 3,
      readyActions: 3,
      blockedActions: 0,
      readinessScore: 100,
      focusTrapCount: 0,
      violationCount: 0,
      passesCount: 12,
    });
  });

  it("handles role fallback, trap close controls, determinism, and empty audits", () => {
    const audit = makeAudit({
      focusNodes: [
        makeNode({ index: 0, selector: "#help", tagName: "A", role: "", accessibleName: "Help page" }),
        makeNode({ index: 1, selector: "#trap-close", accessibleName: "Close dialog" }),
      ],
      focusTraps: [
        makeTrap({
          blocksEscape: true,
          blocksTabEscape: false,
          hasFocusableClose: true,
          closeControlSelector: "#trap-close",
        }),
      ],
    });

    const first = buildAgentsManifest({ presetId: "transit-pass", auditResult: audit });
    const second = buildAgentsManifest({ presetId: "transit-pass", auditResult: audit });

    expect(first).toEqual(second);
    expect(first.actions[0].role).toBe("link");
    expect(first.actions[0].agentReady).toBe(true);
    expect(first.actions[1].agentReady).toBe(false);
    expect(first.actions[1].blockerReason).toBe("Focus trap blocks Escape");
    expect(first.readinessScore).toBe(50);

    const emptyManifest = buildAgentsManifest({
      presetId: "event-checkout",
      auditResult: makeAudit({ passesCount: 4 }),
    });
    expect(emptyManifest.actions).toEqual([]);
    expect(emptyManifest.readinessScore).toBe(100);
    expect(emptyManifest.summary).toEqual({
      totalActions: 0,
      readyActions: 0,
      blockedActions: 0,
      readinessScore: 100,
      focusTrapCount: 0,
      violationCount: 0,
      passesCount: 4,
    });
  });
});
