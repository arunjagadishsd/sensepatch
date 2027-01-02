"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createTwoFilesPatch } from "diff";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Download,
  Eye,
  EyeOff,
  FileDiff,
  FileJson,
  Keyboard,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  StepForward,
  Terminal,
  Trees,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import type {
  AxeViolationItem,
  DeterministicAuditResult,
  ExecutionTraceEntry,
  FocusStepPayload,
  FocusTrapFinding,
  FunctionalRegressionCheck,
  FunctionalSnapshot,
  HealthResponse,
  NeedsHumanReviewItem,
  PatchCompileTurn,
  PresetId,
  RepairReconciliationSummary,
  ScreenReaderTtsResponse,
  SemanticGateItem,
  SemanticGateResult,
  TelemetryInfo,
  VisionLensMode,
  VoiceCommandResultPayload,
} from "@/types/audit";
import {
  DEFAULT_PRESET_ID,
  PRESETS,
  getPresetById,
} from "@/lib/presets";
import { buildSandboxedSrcdoc } from "@/lib/iframe-harness";
import { buildAgentsManifest } from "@/lib/agent-manifest";
import { buildFunctionalRegressionCheck } from "@/lib/functional-check";

type RightTabId = "findings" | "source" | "diff" | "tree";

const LENS_OPTIONS: {
  id: VisionLensMode;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "default", label: "Default", shortLabel: "Default", icon: Eye },
  {
    id: "blind-keyboard",
    label: "Blind + Keyboard",
    shortLabel: "Keyboard",
    icon: Keyboard,
  },
  {
    id: "deuteranopia",
    label: "Deuteranopia",
    shortLabel: "Deuter.",
    icon: EyeOff,
  },
  {
    id: "low-vision",
    label: "Low Vision",
    shortLabel: "Low Vis.",
    icon: AlertTriangle,
  },
];

function computeSimpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Fast 512px client-side rasterizer with a strict 1.5s circuit-breaker.
 * Falls back cleanly to undefined (a11y-tree-only mode) on messy custom HTML,
 * cross-origin/tainted canvas errors, or timeout so UI never blocks.
 */
async function rasterizeHtmlTo512Png(
  html: string
): Promise<{ base64: string; mimeType: "image/png" } | undefined> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return undefined;
  }

  let timeoutId: number | undefined;
  const timeoutPromise = new Promise<undefined>((resolve) => {
    timeoutId = window.setTimeout(() => resolve(undefined), 1500);
  });

  const renderPromise = new Promise<
    { base64: string; mimeType: "image/png" } | undefined
  >((resolve) => {
    try {
      const parser = new DOMParser();
      const parsed = parser.parseFromString(html, "text/html");
      const serializer = new XMLSerializer();
      const styleTexts = Array.from(parsed.querySelectorAll("style"))
        .map((s) => s.textContent ?? "")
        .join("\n")
        .replace(/]]>/g, "]]&gt;");

      const bodyClone = parsed.body.cloneNode(true) as HTMLElement;
      bodyClone
        .querySelectorAll("script, style, iframe")
        .forEach((el) => el.remove());

      const bodyChildrenMarkup = Array.from(bodyClone.childNodes)
        .map((node) => serializer.serializeToString(node))
        .join("");

      const svgMarkup = [
        `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="720" viewBox="0 0 1024 720">`,
        `<foreignObject width="100%" height="100%">`,
        `<div xmlns="http://www.w3.org/1999/xhtml" style="width:1024px;height:720px;overflow:hidden;background:#ffffff;color:#111827;font-family:system-ui,-apple-system,sans-serif;">`,
        `<style><![CDATA[${styleTexts}]]></style>`,
        bodyChildrenMarkup,
        `</div>`,
        `</foreignObject>`,
        `</svg>`,
      ].join("");

      const img = new Image();
      const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 512;
          canvas.height = 360;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(undefined);
            return;
          }
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, 512, 360);
          ctx.drawImage(img, 0, 0, 512, 360);
          const dataUrl = canvas.toDataURL("image/png");
          const commaIdx = dataUrl.indexOf(",");
          if (commaIdx === -1) {
            resolve(undefined);
            return;
          }
          resolve({
            base64: dataUrl.slice(commaIdx + 1),
            mimeType: "image/png",
          });
        } catch {
          resolve(undefined);
        }
      };

      img.onerror = () => {
        resolve(undefined);
      };

      img.src = dataUri;
    } catch {
      resolve(undefined);
    }
  });

  try {
    const result = await Promise.race([renderPromise, timeoutPromise]);
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    return result;
  } catch {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    return undefined;
  }
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function impactBadgeClasses(impact: AxeViolationItem["impact"]): string {
  switch (impact) {
    case "critical":
      return "bg-rose-500/15 text-rose-300 border-rose-500/30";
    case "serious":
      return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    case "moderate":
      return "bg-sky-500/15 text-sky-300 border-sky-500/30";
    default:
      return "bg-zinc-800 text-zinc-300 border-zinc-700";
  }
}

function playBase64Audio(
  base64: string,
  mimeType: string,
  audioRef: React.MutableRefObject<HTMLAudioElement | null>
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      const audio = new Audio(`data:${mimeType};base64,${base64}`);
      audioRef.current = audio;
      audio.onended = () => resolve(true);
      audio.onerror = () => resolve(false);
      void audio.play().catch(() => resolve(false));
    } catch {
      resolve(false);
    }
  });
}

function speakWithWebSpeech(text: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.05;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore browser speech synthesis restrictions
  }
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface BrowserSpeechRecognitionCtor {
  new (): BrowserSpeechRecognition;
}

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as Window & {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return (
    speechWindow.SpeechRecognition ??
    speechWindow.webkitSpeechRecognition ??
    null
  );
}

const PLAIN_ENGLISH_VIOLATION_MAP: Record<
  string,
  { title: string; explanation: string }
> = {
  "button-name": {
    title: "Button has no spoken name",
    explanation:
      "This button has no text or label, so a screen reader just says 'button' without telling the user what it does.",
  },
  "color-contrast": {
    title: "Text is too faint to read",
    explanation:
      "The text color blends too closely into its background, making it hard to read for low-vision users or in bright light.",
  },
  "html-has-lang": {
    title: "Page language is missing",
    explanation:
      "Without a language setting on the page, screen readers may pronounce words using the wrong accent and rules.",
  },
  label: {
    title: "Form field has no clear label",
    explanation:
      "Placeholder text disappears as soon as you type. Add a real label so assistive tools announce what to enter.",
  },
  "image-alt": {
    title: "Image has no useful description",
    explanation:
      "People who cannot see the page rely on a short description to understand what informative images show.",
  },
  "document-title": {
    title: "Page tab title is missing",
    explanation:
      "Screen readers announce the page title first so users know which tab or page they landed on.",
  },
  "landmark-one-main": {
    title: "Main content area is not marked",
    explanation:
      "Marking the main content area lets keyboard and screen-reader users jump straight past repeated headers.",
  },
  "page-has-heading-one": {
    title: "Page has no main heading",
    explanation:
      "Adding one clear main heading gives screen-reader users an instant summary of what the page is about.",
  },
  region: {
    title: "Some content sits outside page sections",
    explanation:
      "Grouping content into clear sections like top banner, main content, and page bottom helps users skip around quickly.",
  },
  "link-name": {
    title: "Link has no descriptive name",
    explanation:
      "Screen-reader users often browse a list of links alone, so vague or empty links give no clue where they go.",
  },
  "label-content-name-mismatch": {
    title: "Visible label does not match spoken name",
    explanation:
      "Voice-control users speak the visible text to click a button, so its spoken label should include those visible words.",
  },
  "heading-order": {
    title: "Heading levels skip a step",
    explanation:
      "Jumping from a main heading straight to a tiny sub-heading makes the page outline harder to navigate with a screen reader.",
  },
  "nested-interactive": {
    title: "Interactive controls are nested inside each other",
    explanation:
      "Putting a button or link inside another clickable control confuses keyboard navigation and screen readers.",
  },
  "duplicate-id": {
    title: "Two elements share the same internal name",
    explanation:
      "Repeated internal names break form labels and screen-reader announcements pointing to those items.",
  },
  "aria-valid-attr": {
    title: "Invalid accessibility label",
    explanation:
      "A misspelled or unsupported accessibility label is ignored by screen readers.",
  },
  "aria-allowed-attr": {
    title: "Unsupported accessibility setting for this item",
    explanation:
      "This accessibility setting does not apply to this kind of element and may confuse assistive tools.",
  },
  "aria-required-attr": {
    title: "Missing required accessibility setting",
    explanation:
      "This control needs an extra label so screen readers can announce its current state.",
  },
  "scrollable-region-focusable": {
    title: "Scrollable box cannot be scrolled by keyboard",
    explanation:
      "Keyboard-only users cannot reach scrolling content unless the area can receive focus.",
  },
  "frame-title": {
    title: "Embedded frame has no title",
    explanation:
      "Without a title, screen readers cannot tell users what an embedded frame contains.",
  },
  "select-name": {
    title: "Dropdown menu has no clear label",
    explanation:
      "Add a label so screen readers announce what option the user is picking.",
  },
  "input-button-name": {
    title: "Button input has no spoken name",
    explanation:
      "Add clear button text so screen readers announce what clicking it will do.",
  },
  "non-semantic-clickable": {
    title: "Clickable item cannot be used with a keyboard",
    explanation:
      "This item responds to mouse clicks, but it is not a real button or link, so keyboard and screen-reader users cannot reach or activate it.",
  },
};

function getPlainEnglishFocusTrap(trap: FocusTrapFinding): {
  title: string;
  explanation: string;
} {
  if (trap.trapKind === "element") {
    return {
      title: "Keyboard users get trapped on this control",
      explanation:
        "A keyboard handler blocks Tab or Shift+Tab on this element, so keyboard-only users cannot move past it to the rest of the page.",
    };
  }

  if (trap.isTrueKeyboardTrap) {
    return {
      title: "Keyboard users are trapped inside this popup",
      explanation:
        "Neither Escape nor any focusable button closes this popup, leaving keyboard users with no way back to the page.",
    };
  }

  let title = "Popup close icon cannot be reached by keyboard";
  if (trap.blocksEscape && !trap.hasFocusableClose) {
    title = "Popup dismissal is incomplete for keyboard users";
  } else if (trap.blocksEscape) {
    title = "Popup ignores the Escape key";
  } else if (trap.blocksTabEscape) {
    title = "Tab key loops on a single control";
  }

  const parts: string[] = [];
  if (trap.blocksEscape) {
    parts.push("Pressing Escape does not close it.");
  }
  if (trap.blocksTabEscape) {
    parts.push(
      "Tab cycles on a single control instead of moving through standard dialog controls."
    );
  }
  if (!trap.hasFocusableClose) {
    parts.push(
      "The close (×) icon is not a real keyboard button, so keyboard and screen-reader users cannot reach it."
    );
  }
  if (trap.keyboardExitControl) {
    parts.push(
      `Keyboard users can still exit via "${trap.keyboardExitControl}", but standard dialog dismissal is broken.`
    );
  }

  return {
    title,
    explanation:
      parts.join(" ") ||
      "Keyboard users cannot dismiss this popup with standard dialog controls.",
  };
}

function countNeedsHumanReview(
  html: string,
  items?: NeedsHumanReviewItem[]
): number {
  const matches = html.match(/\[Needs human review[^\]]*\]/gi) ?? [];
  return Math.max(items?.length ?? 0, matches.length);
}

function getPlainEnglishGateStatus(gate: SemanticGateItem): {
  label: string;
  className: string;
} {
  if (!gate.passed) {
    if (gate.type === "score") {
      return {
        label: "Suggestion",
        className: "border-sky-500/40 bg-sky-500/15 text-sky-200",
      };
    }
    return {
      label: "Needs attention",
      className: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    };
  }
  if (
    (gate.type === "noul" && gate.probability < 0.7) ||
    (gate.type === "score" && (gate.score ?? 3) < 2.5)
  ) {
    return {
      label: "Borderline pass",
      className: "border-zinc-600 bg-zinc-800 text-zinc-200",
    };
  }
  return {
    label: "Pass",
    className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  };
}

function formatPlainEnglishGateReason(reason: string): string {
  return reason
    .replace(/^Score\s+\d+(?:\.\d+)?\/3\s+[—-]\s*/i, "")
    .replace(/\s*\(\d+% compliant(?:,\s*\d+% conf)?\)\s*$/i, "")
    .trim();
}

function formatPlainEnglishRemainingIssue(issue: string): string {
  const focusTrapMatch = issue.match(/^focus-trap:\s*(.+)$/i);
  if (focusTrapMatch) {
    const detail = focusTrapMatch[1].toLowerCase();
    if (detail.includes("escape")) return "popup still traps keyboard focus";
    if (detail.includes("close")) return "popup close button is not keyboard accessible";
    return "keyboard trap inside popup";
  }
  const axeId = issue.replace(/\s*\(\d+\s*node.*?\)\s*$/i, "").trim();
  const mapped = PLAIN_ENGLISH_VIOLATION_MAP[axeId];
  if (mapped) return mapped.title.toLowerCase();
  return axeId.replace(/-/g, " ");
}

function stripTechnicalJargon(text: string): string {
  if (!text) return text;
  let out = text
    .replace(/\blang\s*=\s*["'][a-z-]+["']/gi, "page language")
    .replace(/\baria-hidden\s*=\s*["']true["']/gi, "hidden from screen readers")
    .replace(/\baria-labelledby\b/gi, "linked heading")
    .replace(/\baria-describedby\b/gi, "linked description")
    .replace(/\baria-label\b/gi, "spoken label")
    .replace(/\btabindex\s*=\s*["']-1["']/gi, "non-focusable setting")
    .replace(/<header>/gi, "top banner")
    .replace(/<\/header>/gi, "")
    .replace(/<main>/gi, "main content area")
    .replace(/<\/main>/gi, "")
    .replace(/<footer>/gi, "page footer")
    .replace(/<\/footer>/gi, "")
    .replace(/<h1>/gi, "main heading")
    .replace(/<\/h1>/gi, "")
    .replace(/\binline\s+svg\b/gi, "icon graphic")
    .replace(/\baxe-core\b/gi, "automated checker");

  // Replace known hyphenated axe rule IDs in plain-English prose
  for (const id of Object.keys(PLAIN_ENGLISH_VIOLATION_MAP)) {
    if (id.includes("-") && out.toLowerCase().includes(id)) {
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(
        new RegExp(`\\b${escaped}\\b`, "gi"),
        PLAIN_ENGLISH_VIOLATION_MAP[id].title.toLowerCase()
      );
    }
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

function formatPlainEnglishEvidence(evidence: string): string {
  const withoutMarkup = evidence
    .replace(/<[^>]*>/g, " ")
    .replace(/\b[a-z][a-z0-9_-]*(?:[#.][a-z0-9_-]+)+(?::[a-z-]+)?/gi, "page element")
    .replace(/(^|\s)[#.][a-z][\w-]*/gi, "$1page element")
    .replace(/\b(?:id|class)\s*=\s*["'][^"']+["']/gi, "page element")
    .replace(/\s+/g, " ")
    .trim();
  const plain = stripTechnicalJargon(withoutMarkup);
  if (!plain) return "Review this element manually.";
  if (plain.length <= 180) return plain;
  return `${plain.slice(0, 177).trimEnd()}...`;
}

function formatPlainEnglishReviewTarget(target: string): string {
  const t = target.trim();
  if (!t) return "Updated wording";
  const lower = t.toLowerCase();
  if (lower.includes("guidelines")) return "Guidelines link";
  if (lower.includes("#docs") || lower.includes("docs")) return "Proof of address link";
  if (lower.includes("reduced-fare")) return "Reduced fare link";
  if (lower.includes("replace")) return "Replacement card link";
  if (lower.includes("refund")) return "Refund policy link";
  if (lower.includes("exchange")) return "Exchange policy link";
  if (lower.includes("acct-number") || lower.includes("account")) return "Account number field";
  if (lower.includes("rider-card")) return "Commuter pass field";
  if (lower.includes("promo-code")) return "Discount code field";
  if (lower.includes("status") || lower.includes("dot-")) return "Status labels";
  if (lower.includes("print")) return "Print button";
  if (lower.includes("refresh")) return "Refresh button";
  if (lower.includes("share")) return "Share button";
  if (/^img\b/i.test(t)) return "Image description";
  if (/^h1\b/i.test(t)) return "Main page heading";
  if (/^title\b/i.test(t)) return "Page tab title";
  if (/^button\b/i.test(t)) return "Icon button";
  if (/^a\[/i.test(t)) {
    const hrefMatch = t.match(/href=['"]#?([^'"]+)['"]/i);
    if (hrefMatch && hrefMatch[1]) {
      const slug = hrefMatch[1].replace(/[-_]+/g, " ").trim();
      return `${slug.charAt(0).toUpperCase()}${slug.slice(1)} link`;
    }
    return "Link text";
  }
  if (/^label\[/i.test(t)) return "Form field label";
  if (/^input\b/i.test(t)) return "Form field";
  if (/^select\b/i.test(t)) return "Dropdown menu";
  if (/^textarea\b/i.test(t)) return "Text box";
  if (/^svg\b/i.test(t)) return "Icon graphic";
  if (/^html\b/i.test(t)) return "Page settings";
  if (/^[#.]|\[|\]|>|:nth-of-type|:first-child|:last-child/.test(t)) {
    const cleaned = t
      .replace(/^[^a-zA-Z]+/, "")
      .replace(/\[.*?\]/g, "")
      .replace(/:\S+/g, "")
      .replace(/>/g, " ")
      .replace(/[-_#.,]+/g, " ")
      .trim();
    if (!cleaned || /^(div|span|section|main|header|footer|p|a|li|ul)$/i.test(cleaned)) {
      return "Page element";
    }
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return stripTechnicalJargon(t);
}

export function SensePatchStudio() {
  const defaultPreset = useMemo(
    () => getPresetById(DEFAULT_PRESET_ID) ?? PRESETS[0],
    []
  );

  // Core document state
  const [activePresetId, setActivePresetId] =
    useState<PresetId>(DEFAULT_PRESET_ID);
  const [originalHtml, setOriginalHtml] = useState<string>(defaultPreset.html);
  const [currentHtml, setCurrentHtml] = useState<string>(defaultPreset.html);
  const [sourceDraft, setSourceDraft] = useState<string>(defaultPreset.html);

  // Runtime assets & API health
  const [axeSource, setAxeSource] = useState<string>("");
  const [axeStatus, setAxeStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
  const [apiConfigured, setApiConfigured] = useState<boolean | null>(null);

const LENS_CAPTIONS: Record<VisionLensMode, string | null> = {
  default: null,
  "blind-keyboard":
    "Simulated screen-reader & keyboard preview (not a full NVDA/VoiceOver engine): navigates with Tab, Enter, and Escape while reading spoken control names aloud.",
  deuteranopia:
    "Deuteranopia (red-green color blindness): status cues that rely only on color become hard to tell apart.",
  "low-vision":
    "Low Vision mode: simulates blurred acuity and lower contrast — faint gray text disappears.",
};

function getPlainEnglishViolation(v: AxeViolationItem): {
  title: string;
  explanation: string;
} {
  return (
    PLAIN_ENGLISH_VIOLATION_MAP[v.id] ?? {
      title: stripTechnicalJargon(v.help || v.id.replace(/-/g, " ")),
      explanation: stripTechnicalJargon(
        v.description ||
          "This element creates a barrier for assistive technologies or keyboard users."
      ),
    }
  );
}

  // UI controls
  const [visionLens, setVisionLens] = useState<VisionLensMode>("default");
  const [activeTab, setActiveTab] = useState<RightTabId>("findings");
  const [showTechnicalDetails, setShowTechnicalDetails] = useState<boolean>(false);
  const [audioMuted, setAudioMuted] = useState<boolean>(false);
  const [compileElapsedSec, setCompileElapsedSec] = useState<number>(0);
  const [lastPatchOutputTokens, setLastPatchOutputTokens] = useState<number | null>(null);
  const [showCustomModal, setShowCustomModal] = useState<boolean>(false);
  const [showSurfacesModal, setShowSurfacesModal] = useState<boolean>(false);
  const [copiedSurfaceKey, setCopiedSurfaceKey] = useState<string | null>(null);
  const [customHtmlInput, setCustomHtmlInput] = useState<string>("");
  const [showTelemetryPopover, setShowTelemetryPopover] =
    useState<boolean>(false);
  const [copiedTree, setCopiedTree] = useState<boolean>(false);
  const [selectedSelector, setSelectedSelector] = useState<string | null>(null);
  const [customDiffTargetPath, setCustomDiffTargetPath] = useState<string>("");

  // Audit & compiler state
  const [auditResult, setAuditResult] =
    useState<DeterministicAuditResult | null>(null);
  const [semanticResult, setSemanticResult] =
    useState<SemanticGateResult | null>(null);
  const [baselineFunctionalSnapshot, setBaselineFunctionalSnapshot] =
    useState<FunctionalSnapshot | null>(null);
  const [patchedFunctionalSnapshot, setPatchedFunctionalSnapshot] =
    useState<FunctionalSnapshot | null>(null);
  const [repairReconciliation, setRepairReconciliation] =
    useState<RepairReconciliationSummary | null>(null);
  const [isAuditingSemantic, setIsAuditingSemantic] = useState<boolean>(false);
  const [patchTurns, setPatchTurns] = useState<PatchCompileTurn[]>([]);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [compileStatusMessage, setCompileStatusMessage] = useState<
    string | null
  >(null);
  const [compileStep, setCompileStep] = useState<1 | 2 | 3 | 4>(1);

  // Experience Barrier / Focus walk state
  const [isExperiencing, setIsExperiencing] = useState<boolean>(false);
  const [focusStep, setFocusStep] = useState<FocusStepPayload | null>(null);
  const [ttsStatus, setTtsStatus] = useState<
    "idle" | "gemini" | "web-speech" | "error"
  >("idle");
  const [lastTtsModel, setLastTtsModel] = useState<string | null>(null);
  const [voiceCommandInput, setVoiceCommandInput] = useState<string>("");
  const [voiceCommandResult, setVoiceCommandResult] =
    useState<VoiceCommandResultPayload | null>(null);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [speechRecognitionSupported, setSpeechRecognitionSupported] =
    useState<boolean>(() => getSpeechRecognitionCtor() !== null);

  // Last 10 live Gemini requests (shown only in Runtime Telemetry + certificate)
  const [executionTrace, setExecutionTrace] = useState<ExecutionTraceEntry[]>(
    []
  );

  // Telemetry state (strictly real runtime values)
  const [telemetry, setTelemetry] = useState<TelemetryInfo>({
    apiConfigured: false,
    auditMs: null,
    decisionModel: null,
    decisionOutputTokens: null,
    decisionMode: "unconfigured",
    activePatchModel: null,
    ttsModel: null,
    cacheHit: false,
    fallbackTier: null,
  });

  // Refs
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioCacheRef = useRef<
    Map<string, { audioBase64: string; mimeType: string; model: string }>
  >(new Map());
  const ttsPrefetchPromisesRef = useRef<Map<string, Promise<void>>>(new Map());
  const ttsPrefetchCountRef = useRef<number>(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsDebounceRef = useRef<number | null>(null);
  const telemetryContainerRef = useRef<HTMLDivElement | null>(null);
  const telemetryButtonRef = useRef<HTMLButtonElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const pendingAuditResolverRef = useRef<
    ((result: DeterministicAuditResult) => void) | null
  >(null);
  const lastSemanticHashRef = useRef<string>("");
  const currentHtmlRef = useRef<string>(currentHtml);
  const activePresetIdRef = useRef<PresetId>(activePresetId);
  const audioMutedRef = useRef<boolean>(audioMuted);
  const isExperiencingRef = useRef<boolean>(isExperiencing);
  const ttsRequestIdRef = useRef<number>(0);
  const traceSequenceRef = useRef<number>(0);
  const compileIntervalRef = useRef<number | null>(null);
  const speechRecognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  const functionalRegressionCheck = useMemo<FunctionalRegressionCheck | null>(
    () => {
      if (!baselineFunctionalSnapshot || !patchedFunctionalSnapshot) {
        return null;
      }
      return buildFunctionalRegressionCheck(
        baselineFunctionalSnapshot,
        patchedFunctionalSnapshot
      );
    },
    [baselineFunctionalSnapshot, patchedFunctionalSnapshot]
  );

  const recordExecutionTrace = useCallback(
    (entry: Omit<ExecutionTraceEntry, "id" | "timestamp">) => {
      traceSequenceRef.current += 1;
      const fullEntry: ExecutionTraceEntry = {
        ...entry,
        id: `trace-${Date.now()}-${traceSequenceRef.current}`,
        timestamp: new Date().toISOString(),
      };
      setExecutionTrace((prev) => [fullEntry, ...prev].slice(0, 10));
    },
    []
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (compileIntervalRef.current !== null) {
        window.clearInterval(compileIntervalRef.current);
      }
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore speech recognition cleanup errors
        }
        speechRecognitionRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    audioMutedRef.current = audioMuted;
  }, [audioMuted]);

  useEffect(() => {
    isExperiencingRef.current = isExperiencing;
  }, [isExperiencing]);

  useEffect(() => {
    currentHtmlRef.current = currentHtml;
  }, [currentHtml]);

  useEffect(() => {
    activePresetIdRef.current = activePresetId;
  }, [activePresetId]);

  // Build sandboxed srcdoc from current HTML + locally fetched axe.min.js
  const srcdoc = useMemo(() => {
    if (!axeSource) return "";
    return buildSandboxedSrcdoc(currentHtml, axeSource);
  }, [currentHtml, axeSource]);

  const diffSlug = activePresetId === "custom" ? "custom" : activePresetId;
  const diffDownloadFilename = `sensepatch-${diffSlug}.diff`;
  const effectiveDiffTargetPath =
    customDiffTargetPath.trim().replace(/^\/+/, "") ||
    (activePresetId === "custom" ? "custom.html" : `${activePresetId}.html`);

  const diffHasChanges = originalHtml !== currentHtml;

  // Unified diff between originalHtml and currentHtml (skip calling diff during unchanged initial prerender)
  const unifiedDiff = useMemo(() => {
    if (!diffHasChanges) return "";
    return createTwoFilesPatch(
      `a/${effectiveDiffTargetPath}`,
      `b/${effectiveDiffTargetPath}`,
      originalHtml,
      currentHtml,
      "original",
      "patched"
    );
  }, [diffHasChanges, effectiveDiffTargetPath, originalHtml, currentHtml]);

  // Load /axe.min.js once on client mount (same-origin, zero CDN)
  useEffect(() => {
    let cancelled = false;
    async function loadAxe() {
      try {
        const res = await fetch("/axe.min.js");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        if (!cancelled) {
          setAxeSource(text);
          setAxeStatus("ready");
        }
      } catch {
        if (!cancelled) {
          setAxeStatus("error");
        }
      }
    }
    void loadAxe();
    return () => {
      cancelled = true;
    };
  }, []);

  // Check API health once on mount
  useEffect(() => {
    let cancelled = false;
    async function checkHealth() {
      try {
        const res = await fetch("/api/health");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as HealthResponse;
        if (!cancelled) {
          setApiConfigured(Boolean(data.configured));
          setTelemetry((prev) => ({
            ...prev,
            apiConfigured: Boolean(data.configured),
          }));
        }
      } catch {
        if (!cancelled) {
          setApiConfigured(false);
          setTelemetry((prev) => ({
            ...prev,
            apiConfigured: false,
          }));
        }
      }
    }
    void checkHealth();
    return () => {
      cancelled = true;
    };
  }, []);

  // Close custom HTML modal on Escape
  useEffect(() => {
    if (!showCustomModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowCustomModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showCustomModal]);

  useEffect(() => {
    if (!showSurfacesModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowSurfacesModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSurfacesModal]);

  // Close telemetry popover on Escape or outside click
  useEffect(() => {
    if (!showTelemetryPopover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowTelemetryPopover(false);
        telemetryButtonRef.current?.focus();
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (
        telemetryContainerRef.current &&
        !telemetryContainerRef.current.contains(e.target as Node)
      ) {
        setShowTelemetryPopover(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [showTelemetryPopover]);

  const handleCopySurface = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedSurfaceKey(key);
      window.setTimeout(() => {
        setCopiedSurfaceKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  };

  // Run Decision 2 semantic audit after a deterministic audit finishes
  const runSemanticAudit = useCallback(
    async (
      detResult: DeterministicAuditResult,
      htmlSnapshot: string
    ): Promise<SemanticGateResult | null> => {
      if (!apiConfigured) {
        setTelemetry((prev) => ({
          ...prev,
          apiConfigured: false,
          decisionMode: "unconfigured",
        }));
        return null;
      }

      const htmlHash = computeSimpleHash(
        `${activePresetIdRef.current}:${htmlSnapshot}`
      );
      if (lastSemanticHashRef.current === htmlHash) {
        return null;
      }
      lastSemanticHashRef.current = htmlHash;

      setIsAuditingSemantic(true);
      const requestStartedAt = Date.now();
      let traceRecorded = false;
      try {
        const raster = await rasterizeHtmlTo512Png(htmlSnapshot);
        const res = await fetch("/api/audit-semantic", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            compactA11yTree: detResult.compactA11yTree,
            imageBase64: raster?.base64,
            imageMimeType: raster?.mimeType,
            presetId: activePresetIdRef.current,
            htmlHash,
            features: detResult.features,
            deterministicFacts: detResult.deterministicFacts,
          }),
        });

        if (!res.ok) {
          traceRecorded = true;
          recordExecutionTrace({
            endpoint: "/api/audit-semantic",
            model: null,
            inputTokens: null,
            outputTokens: null,
            latencyMs: Date.now() - requestStartedAt,
            cacheHit: false,
            fallbackTier: null,
            status: "error",
          });
          throw new Error(`HTTP ${res.status}`);
        }

        const data = (await res.json()) as SemanticGateResult;
        traceRecorded = true;
        recordExecutionTrace({
          endpoint: "/api/audit-semantic",
          model: data.configured ? data.model : null,
          inputTokens: data.inputTokens ?? null,
          outputTokens: data.outputTokens ?? null,
          latencyMs:
            typeof data.latencyMs === "number"
              ? data.latencyMs
              : Date.now() - requestStartedAt,
          cacheHit: data.cacheHit,
          fallbackTier: data.mode === "a11y-tree-only" ? "a11y-tree-only" : null,
          status: !data.configured
            ? "unconfigured"
            : data.error
            ? "error"
            : "ok",
        });
        setSemanticResult(data);
        setTelemetry((prev) => ({
          ...prev,
          apiConfigured: data.configured,
          decisionModel: data.configured ? data.model : null,
          decisionOutputTokens: data.configured ? data.outputTokens : null,
          decisionMode: data.mode,
          cacheHit: data.cacheHit,
        }));
        return data;
      } catch {
        if (!traceRecorded) {
          recordExecutionTrace({
            endpoint: "/api/audit-semantic",
            model: null,
            inputTokens: null,
            outputTokens: null,
            latencyMs: Date.now() - requestStartedAt,
            cacheHit: false,
            fallbackTier: null,
            status: "error",
          });
        }
        setSemanticResult(null);
        return null;
      } finally {
        setIsAuditingSemantic(false);
      }
    },
    [apiConfigured, recordExecutionTrace]
  );

  const stopActiveSpeech = useCallback(() => {
    ttsRequestIdRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  // Silently prefetch upcoming screen-reader announcement into cache (max 3 per page)
  const prefetchTtsAnnouncement = useCallback(
    async (text: string) => {
      const normalized = text.trim();
      if (
        !normalized ||
        audioMutedRef.current ||
        apiConfigured === false ||
        ttsAudioCacheRef.current.has(normalized) ||
        ttsPrefetchPromisesRef.current.has(normalized) ||
        ttsPrefetchCountRef.current >= 3
      ) {
        return;
      }
      ttsPrefetchCountRef.current += 1;
      const promise = (async () => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 9500);
        try {
          const res = await fetch("/api/screen-reader-tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: normalized }),
            signal: controller.signal,
          });
          if (!res.ok) return;
          const data = (await res.json()) as ScreenReaderTtsResponse;
          if (data.audioBase64 && data.mimeType) {
            if (ttsAudioCacheRef.current.size >= 64) {
              const firstKey = ttsAudioCacheRef.current.keys().next().value;
              if (firstKey !== undefined) {
                ttsAudioCacheRef.current.delete(firstKey);
              }
            }
            ttsAudioCacheRef.current.set(normalized, {
              audioBase64: data.audioBase64,
              mimeType: data.mimeType,
              model: data.model ?? "gemini-3.8-flash-lite-tts",
            });
          }
        } catch {
          // Silent prefetch failure — speakAnnouncement will handle live fetch/fallback.
        } finally {
          window.clearTimeout(timer);
          ttsPrefetchPromisesRef.current.delete(normalized);
        }
      })();
      ttsPrefetchPromisesRef.current.set(normalized, promise);
      await promise;
    },
    [apiConfigured]
  );

  // Speak a screen-reader announcement via /api/screen-reader-tts with instant Web Speech fallback
  const speakAnnouncement = useCallback(
    async (text: string) => {
      const normalized = text.trim();
      if (!normalized || audioMutedRef.current) return;
      const requestId = ++ttsRequestIdRef.current;

      if (ttsDebounceRef.current !== null) {
        window.clearTimeout(ttsDebounceRef.current);
        ttsDebounceRef.current = null;
      }
      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort();
        ttsAbortRef.current = null;
      }

      if (apiConfigured === false) {
        setTtsStatus("web-speech");
        speakWithWebSpeech(normalized);
        return;
      }

      if (!ttsAudioCacheRef.current.has(normalized)) {
        const inflight = ttsPrefetchPromisesRef.current.get(normalized);
        if (inflight) {
          await inflight;
          if (audioMutedRef.current || requestId !== ttsRequestIdRef.current) {
            return;
          }
        }
      }

      const cachedAudio = ttsAudioCacheRef.current.get(normalized);
      if (cachedAudio) {
        setTtsStatus("gemini");
        setLastTtsModel(cachedAudio.model);
        const played = await playBase64Audio(
          cachedAudio.audioBase64,
          cachedAudio.mimeType,
          audioRef
        );
        if (
          !played &&
          !audioMutedRef.current &&
          requestId === ttsRequestIdRef.current
        ) {
          setTtsStatus("web-speech");
          speakWithWebSpeech(normalized);
        }
        return;
      }

      ttsDebounceRef.current = window.setTimeout(async () => {
        ttsDebounceRef.current = null;
        if (audioMutedRef.current || requestId !== ttsRequestIdRef.current) {
          return;
        }
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        const safetyTimer = window.setTimeout(() => controller.abort(), 11000);
        const requestStartedAt = Date.now();
        let traceRecorded = false;
        try {
          const res = await fetch("/api/screen-reader-tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: normalized }),
            signal: controller.signal,
          });
          window.clearTimeout(safetyTimer);
          if (ttsAbortRef.current === controller) ttsAbortRef.current = null;
          if (!res.ok) {
            traceRecorded = true;
            recordExecutionTrace({
              endpoint: "/api/screen-reader-tts",
              model: null,
              inputTokens: null,
              outputTokens: null,
              latencyMs: Date.now() - requestStartedAt,
              cacheHit: false,
              fallbackTier: "web-speech",
              status: "error",
            });
            if (audioMutedRef.current || requestId !== ttsRequestIdRef.current) {
              return;
            }
            setTtsStatus("web-speech");
            speakWithWebSpeech(normalized);
            return;
          }
          const data = (await res.json()) as ScreenReaderTtsResponse;
          const ttsFallback =
            data.fallback ??
            (!data.audioBase64 || !data.mimeType ? "web_speech" : null);
          traceRecorded = true;
          recordExecutionTrace({
            endpoint: "/api/screen-reader-tts",
            model: data.model ?? null,
            inputTokens: null,
            outputTokens: null,
            latencyMs:
              typeof data.latencyMs === "number"
                ? data.latencyMs
                : Date.now() - requestStartedAt,
            cacheHit: false,
            fallbackTier: ttsFallback,
            note: ttsFallback ? data.reason ?? null : null,
            status:
              data.configured === false
                ? "unconfigured"
                : ttsFallback
                ? "fallback"
                : "ok",
          });
          if (audioMutedRef.current || requestId !== ttsRequestIdRef.current) {
            return;
          }
          if (data.audioBase64 && data.mimeType) {
            const resolvedModel = data.model ?? "gemini-3.8-flash-lite-tts";
            if (ttsAudioCacheRef.current.size >= 64) {
              const firstKey = ttsAudioCacheRef.current.keys().next().value;
              if (firstKey !== undefined) {
                ttsAudioCacheRef.current.delete(firstKey);
              }
            }
            ttsAudioCacheRef.current.set(normalized, {
              audioBase64: data.audioBase64,
              mimeType: data.mimeType,
              model: resolvedModel,
            });
            setTtsStatus("gemini");
            setLastTtsModel(resolvedModel);
            setTelemetry((prev) => ({
              ...prev,
              ttsModel: resolvedModel,
            }));
            const played = await playBase64Audio(
              data.audioBase64,
              data.mimeType,
              audioRef
            );
            if (
              !played &&
              !audioMutedRef.current &&
              requestId === ttsRequestIdRef.current
            ) {
              setTtsStatus("web-speech");
              speakWithWebSpeech(normalized);
            }
          } else {
            setTtsStatus("web-speech");
            speakWithWebSpeech(normalized);
          }
        } catch (err) {
          window.clearTimeout(safetyTimer);
          if (ttsAbortRef.current === controller) ttsAbortRef.current = null;
          if (
            err instanceof DOMException &&
            err.name === "AbortError" &&
            requestId !== ttsRequestIdRef.current
          ) {
            return;
          }
          if (!traceRecorded) {
            recordExecutionTrace({
              endpoint: "/api/screen-reader-tts",
              model: null,
              inputTokens: null,
              outputTokens: null,
              latencyMs: Date.now() - requestStartedAt,
              cacheHit: false,
              fallbackTier: "web-speech",
              status: "fallback",
            });
          }
          if (!audioMutedRef.current && requestId === ttsRequestIdRef.current) {
            setTtsStatus("web-speech");
            speakWithWebSpeech(normalized);
          }
        }
      }, 80);
    },
    [apiConfigured, recordExecutionTrace]
  );

  // Post messages to sandboxed iframe safely
  const postToIframe = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(message, "*");
  }, []);

  // Cleanly reset active walker, overlays, banner, and speech state
  const resetWalkerState = useCallback(
    (options?: { resetLensToDefault?: boolean }) => {
      isExperiencingRef.current = false;
      setIsExperiencing(false);
      setFocusStep(null);
      setSelectedSelector(null);
      setVoiceCommandResult(null);
      setVoiceCommandInput("");
      setIsListening(false);
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore speech recognition stop errors
        }
        speechRecognitionRef.current = null;
      }
      stopActiveSpeech();
      postToIframe({ type: "RESET_HARNESS" });
      if (options?.resetLensToDefault) {
        setVisionLens((prev) => {
          if (prev === "blind-keyboard") {
            postToIframe({ type: "SET_VISION_FILTER", mode: "default" });
            return "default";
          }
          return prev;
        });
      }
    },
    [postToIframe, stopActiveSpeech]
  );

  // Listen for AUDIT_RESULT and FOCUS_STEP from sandboxed iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        !iframeRef.current?.contentWindow ||
        event.source !== iframeRef.current.contentWindow
      ) {
        return;
      }
      const data = event.data as
        | { type?: string; payload?: unknown }
        | undefined;
      if (!data || typeof data !== "object") return;

      if (data.type === "AUDIT_RESULT" && data.payload) {
        const result = data.payload as DeterministicAuditResult;
        setAuditResult(result);
        setTelemetry((prev) => ({
          ...prev,
          auditMs: result.durationMs,
        }));

        // Resolve any in-flight closed-loop patch compilation waiter
        if (pendingAuditResolverRef.current) {
          const resolve = pendingAuditResolverRef.current;
          pendingAuditResolverRef.current = null;
          resolve(result);
        } else {
          // Any non-patch audit reflects the current pre-patch baseline.
          // During Compile Verified Patch reloads, the pending resolver path above
          // captures the patched snapshot instead of overwriting this baseline.
          setBaselineFunctionalSnapshot(result.functionalSnapshot ?? null);
          setPatchedFunctionalSnapshot(null);
          if (apiConfigured) {
            void runSemanticAudit(result, currentHtmlRef.current);
          }
        }

        // Re-apply active vision lens after iframe reload
        if (visionLens !== "default") {
          postToIframe({ type: "SET_VISION_FILTER", mode: visionLens });
        }
      } else if (data.type === "FOCUS_STEP" && data.payload) {
        if (!isExperiencingRef.current) {
          return;
        }
        const step = data.payload as FocusStepPayload;
        setFocusStep(step);
        const spokenParts: string[] = [];
        if (step.eventNotice) spokenParts.push(step.eventNotice);
        if (step.node) {
          const flags: string[] = [];
          if (step.isTrapped && !step.eventNotice?.toLowerCase().includes("trapped")) {
            flags.push(
              step.inModal
                ? "trapped inside popup"
                : "keyboard focus trapped on this control"
            );
          }
          if (step.node.isNameless) flags.push("unlabeled");
          if (step.node.isAmbiguousLink) flags.push("ambiguous link");
          spokenParts.push(
            `${step.node.announcement}${
              flags.length > 0 ? `. Warning: ${flags.join(", ")}` : ""
            }`
          );
        }
        const spokenText = spokenParts.join(" ");
        if (spokenText) {
          void speakAnnouncement(spokenText);
        }
        if (step.nextAnnouncement && step.nextAnnouncement !== spokenText) {
          void prefetchTtsAnnouncement(step.nextAnnouncement);
        }
      } else if (data.type === "VOICE_COMMAND_RESULT" && data.payload) {
        const result = data.payload as VoiceCommandResultPayload;
        setVoiceCommandResult(result);
        if (result.actionText) {
          void speakAnnouncement(result.actionText);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    apiConfigured,
    postToIframe,
    prefetchTtsAnnouncement,
    runSemanticAudit,
    speakAnnouncement,
    visionLens,
  ]);

  // Apply vision filter whenever user switches lens; auto-start narration in Blind + Keyboard
  const handleSelectLens = (mode: VisionLensMode) => {
    setVisionLens(mode);
    postToIframe({ type: "SET_VISION_FILTER", mode });
    if (mode === "blind-keyboard" && !isExperiencing && axeStatus === "ready") {
      isExperiencingRef.current = true;
      setIsExperiencing(true);
      postToIframe({ type: "WALK_FOCUS", index: 0 });
    } else if (mode === "default" && isExperiencing) {
      resetWalkerState();
    }
  };

  // Switch between built-in presets
  const handleSelectPreset = (presetId: Exclude<PresetId, "custom">) => {
    const preset = getPresetById(presetId);
    if (!preset) return;
    resetWalkerState();
    ttsPrefetchCountRef.current = 0;
    setCustomDiffTargetPath("");
    setActivePresetId(presetId);
    setOriginalHtml(preset.html);
    setCurrentHtml(preset.html);
    setSourceDraft(preset.html);
    setAuditResult(null);
    setPatchTurns([]);
    setSemanticResult(null);
    setBaselineFunctionalSnapshot(null);
    setPatchedFunctionalSnapshot(null);
    setRepairReconciliation(null);
    setCompileStatusMessage(null);
    lastSemanticHashRef.current = "";
    setVisionLens("default");
  };

  const handleResetPreset = () => {
    ttsPrefetchCountRef.current = 0;
    if (activePresetId === "custom") {
      resetWalkerState({ resetLensToDefault: true });
      setCurrentHtml(originalHtml);
      setSourceDraft(originalHtml);
      setAuditResult(null);
      setPatchTurns([]);
      setSemanticResult(null);
      setBaselineFunctionalSnapshot(null);
      setPatchedFunctionalSnapshot(null);
      setRepairReconciliation(null);
      setCompileStatusMessage(null);
      lastSemanticHashRef.current = "";
      return;
    }
    handleSelectPreset(activePresetId);
  };

  const handleApplyCustomHtml = () => {
    const trimmed = customHtmlInput.trim();
    if (!trimmed) return;
    resetWalkerState({ resetLensToDefault: true });
    ttsPrefetchCountRef.current = 0;
    setCustomDiffTargetPath("");
    setActivePresetId("custom");
    setOriginalHtml(trimmed);
    setCurrentHtml(trimmed);
    setSourceDraft(trimmed);
    setAuditResult(null);
    setPatchTurns([]);
    setSemanticResult(null);
    setBaselineFunctionalSnapshot(null);
    setPatchedFunctionalSnapshot(null);
    setRepairReconciliation(null);
    setCompileStatusMessage(null);
    lastSemanticHashRef.current = "";
    setShowCustomModal(false);
    setActiveTab("findings");
  };

  // Debounced 400ms live re-audit when editing HTML / CSS source
  const handleSourceChange = (nextValue: string) => {
    setSourceDraft(nextValue);
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      setCurrentHtml(nextValue);
      lastSemanticHashRef.current = "";
    }, 400);
  };

  // Keyboard shortcuts during Blind + Keyboard Experience Barrier mode
  useEffect(() => {
    if (!isExperiencing || showCustomModal || showSurfacesModal || showTelemetryPopover) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName?.toLowerCase();
      if (tag === "textarea" || tag === "input" || tag === "select") return;
      if (
        active &&
        (tag === "button" || tag === "a") &&
        !active.hasAttribute("data-walker-control") &&
        (e.key === "Enter" || e.key === " ")
      ) {
        return;
      }

      if (e.key === "Tab") {
        e.preventDefault();
        postToIframe({
          type: "WALK_FOCUS",
          direction: e.shiftKey ? "prev" : "next",
        });
      } else if (e.key === "Enter") {
        e.preventDefault();
        postToIframe({ type: "ACTIVATE_CURRENT" });
      } else if (e.key === "Escape" && focusStep?.inModal) {
        e.preventDefault();
        postToIframe({ type: "SEND_ESCAPE" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isExperiencing,
    focusStep?.inModal,
    postToIframe,
    showCustomModal,
    showSurfacesModal,
    showTelemetryPopover,
  ]);

  // Highlight a finding's DOM element inside the sandboxed iframe
  const handleHighlightSelector = (selector: string, label?: string) => {
    setSelectedSelector(selector);
    postToIframe({ type: "HIGHLIGHT_SELECTOR", selector, label });
  };

  // Experience Barrier (keyboard focus walk + screen-reader TTS)
  const handleExperienceBarrier = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    if (!isExperiencing) {
      isExperiencingRef.current = true;
      setIsExperiencing(true);
      setVisionLens("blind-keyboard");
      postToIframe({ type: "SET_VISION_FILTER", mode: "blind-keyboard" });
      postToIframe({ type: "WALK_FOCUS", index: 0 });
    } else {
      postToIframe({ type: "WALK_FOCUS", direction: "next" });
    }
  };

  const handleActivateWalkerElement = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    postToIframe({ type: "ACTIVATE_CURRENT" });
  };

  const handleTryEscapeWalker = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    postToIframe({ type: "SEND_ESCAPE" });
  };

  const handleStopExperience = () => {
    resetWalkerState();
    setVisionLens("default");
    postToIframe({ type: "SET_VISION_FILTER", mode: "default" });
  };

  const submitVoiceCommand = useCallback(
    (rawCommand: string) => {
      const command = rawCommand.trim();
      if (!command) return;
      setVoiceCommandResult(null);
      postToIframe({ type: "VOICE_COMMAND", command });
      setVoiceCommandInput("");
    },
    [postToIframe]
  );

  const handleToggleVoiceMic = () => {
    if (isListening) {
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore speech recognition stop errors
        }
        speechRecognitionRef.current = null;
      }
      setIsListening(false);
      return;
    }

    const RecognitionCtor = getSpeechRecognitionCtor();
    if (!RecognitionCtor) {
      setSpeechRecognitionSupported(false);
      return;
    }

    try {
      const recognition = new RecognitionCtor();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = "en-US";
      recognition.onresult = (event) => {
        const lastResult = event.results[event.results.length - 1];
        const transcript = lastResult?.[0]?.transcript?.trim() ?? "";
        if (transcript) {
          setVoiceCommandInput(transcript);
          submitVoiceCommand(transcript);
        }
      };
      recognition.onerror = () => {
        setIsListening(false);
        if (speechRecognitionRef.current === recognition) {
          speechRecognitionRef.current = null;
        }
      };
      recognition.onend = () => {
        setIsListening(false);
        if (speechRecognitionRef.current === recognition) {
          speechRecognitionRef.current = null;
        }
      };
      speechRecognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
      speechRecognitionRef.current = null;
    }
  };

  // Wait for next real AUDIT_RESULT from iframe after hot-reloading patched HTML
  const waitForNextAuditResult = (
    timeoutMs = 6000
  ): Promise<DeterministicAuditResult | null> => {
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        if (pendingAuditResolverRef.current) {
          pendingAuditResolverRef.current = null;
          resolve(null);
        }
      }, timeoutMs);

      pendingAuditResolverRef.current = (result) => {
        window.clearTimeout(timer);
        resolve(result);
      };
    });
  };

  // Closed-loop Compile Verified Patch (Turn 1 -> hot-reload -> re-audit -> Turn 2/3 self-correction)
  const handleCompileVerifiedPatch = async () => {
    if (!auditResult || isCompiling) return;

    const baselineSnapshot =
      baselineFunctionalSnapshot ?? auditResult.functionalSnapshot ?? null;
    if (baselineSnapshot && !baselineFunctionalSnapshot) {
      setBaselineFunctionalSnapshot(baselineSnapshot);
    }
    setPatchedFunctionalSnapshot(null);
    setRepairReconciliation(null);

    const beforeDeterministicIds = [
      ...auditResult.violations.map((v) => v.id),
      ...auditResult.focusTraps.map((t) => `focus-trap: ${t.title}`),
    ];
    const beforeSemanticActionableIds = semanticResult?.configured
      ? (semanticResult.actionableFailingGateIds ??
        semanticResult.gates
          .filter((g) => !g.passed && !g.advisory)
          .map((g) => g.id))
      : [];

    setIsCompiling(true);
    setCompileStep(1);
    setPatchTurns([]);
    setLastPatchOutputTokens(null);
    setCompileElapsedSec(0);
    setCompileStatusMessage("Preparing audit...");
    const compileTimerStart = Date.now();
    if (compileIntervalRef.current !== null) {
      window.clearInterval(compileIntervalRef.current);
    }
    const elapsedInterval = window.setInterval(() => {
      setCompileElapsedSec((Date.now() - compileTimerStart) / 1000);
    }, 200);
    compileIntervalRef.current = elapsedInterval;

    let workingHtml = currentHtml;
    let workingAudit: DeterministicAuditResult = auditResult;
    let workingSemantic: SemanticGateResult | null = semanticResult;
    let previousInteractionId: string | undefined;
    let failureReport: string | undefined;
    const collectedTurns: PatchCompileTurn[] = [];

    try {
      // Let the "Preparing audit" step paint before opening the generation request.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      for (let turn = 1; turn <= 3; turn += 1) {
        const semanticGateIds = workingSemantic?.failingGateIds ?? [];
        const failingSemanticDetails = (workingSemantic?.gates ?? [])
          .filter((g) => !g.passed)
          .map((g) => ({ id: g.id, label: g.label, reason: g.reason }));

        setCompileStep(2);
        setCompileStatusMessage(
          turn === 1
            ? "Generating fix..."
            : `Generating fix (repair pass ${turn})...`
        );

        const turnStartedAt = Date.now();
        let res: Response;
        try {
          res = await fetch("/api/compile-patch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              html: workingHtml,
              violations: workingAudit.violations,
              focusTraps: workingAudit.focusTraps,
              semanticGateIds,
              failingSemanticDetails,
              compactA11yTree: workingAudit.compactA11yTree,
              previousInteractionId,
              turn,
              failureReport,
            }),
          });
        } catch (fetchErr) {
          recordExecutionTrace({
            endpoint: "/api/compile-patch",
            model: null,
            interactionId: previousInteractionId,
            inputTokens: null,
            outputTokens: null,
            latencyMs: Date.now() - turnStartedAt,
            cacheHit: false,
            fallbackTier: null,
            status: "error",
          });
          throw fetchErr;
        }

        if (!res.ok) {
          recordExecutionTrace({
            endpoint: "/api/compile-patch",
            model: null,
            interactionId: previousInteractionId,
            inputTokens: null,
            outputTokens: null,
            latencyMs: Date.now() - turnStartedAt,
            cacheHit: false,
            fallbackTier: null,
            status: "error",
          });
          throw new Error(`Compile API returned HTTP ${res.status}`);
        }

        let turnData: PatchCompileTurn;
        try {
          turnData = (await res.json()) as PatchCompileTurn;
        } catch (parseErr) {
          recordExecutionTrace({
            endpoint: "/api/compile-patch",
            model: null,
            interactionId: previousInteractionId,
            inputTokens: null,
            outputTokens: null,
            latencyMs: Date.now() - turnStartedAt,
            cacheHit: false,
            fallbackTier: null,
            status: "error",
          });
          throw parseErr;
        }

        recordExecutionTrace({
          endpoint: "/api/compile-patch",
          model: turnData.model || null,
          interactionId: turnData.interactionId,
          inputTokens: null,
          outputTokens: turnData.outputTokens ?? null,
          latencyMs:
            typeof turnData.latencyMs === "number"
              ? turnData.latencyMs
              : Date.now() - turnStartedAt,
          cacheHit: false,
          fallbackTier: turnData.fallbackTier ?? null,
          status:
            turnData.status === "unconfigured"
              ? "unconfigured"
              : turnData.status === "failed" || turnData.error
              ? "error"
              : turnData.fallbackTier
              ? "fallback"
              : "ok",
        });

        if (turnData.status === "unconfigured") {
          setPatchTurns([turnData]);
          setCompileStatusMessage(
            "API key not configured — deterministic auditing remains live."
          );
          setTelemetry((prev) => ({
            ...prev,
            apiConfigured: false,
          }));
          break;
        }

        setTelemetry((prev) => ({
          ...prev,
          activePatchModel: turnData.model,
          fallbackTier: turnData.fallbackTier ?? prev.fallbackTier,
        }));
        if (typeof turnData.outputTokens === "number") {
          setLastPatchOutputTokens(turnData.outputTokens);
        }

        if (turnData.interactionId) {
          previousInteractionId = turnData.interactionId;
        }

        if (!turnData.patchedHtml || turnData.status === "failed") {
          collectedTurns.push(turnData);
          setPatchTurns([...collectedTurns]);
          setCompileStatusMessage(
            turnData.error ?? "Patch compilation failed."
          );
          break;
        }

        // Hot-reload patched HTML into the sandboxed iframe and await REAL re-audit
        setCompileStep(3);
        setCompileStatusMessage("Re-testing in browser...");
        workingHtml = turnData.patchedHtml;
        resetWalkerState({ resetLensToDefault: true });
        const auditPromise = waitForNextAuditResult(6500);
        setCurrentHtml(workingHtml);
        setSourceDraft(workingHtml);

        const nextAudit = await auditPromise;
        if (!nextAudit) {
          turnData.status = "applied";
          collectedTurns.push(turnData);
          setPatchTurns([...collectedTurns]);
          setCompileStatusMessage(
            "Patch applied (re-audit timed out before verification completed)."
          );
          break;
        }

        workingAudit = nextAudit;
        setPatchedFunctionalSnapshot(nextAudit.functionalSnapshot ?? null);
        const turnFunctionalCheck =
          baselineSnapshot && nextAudit.functionalSnapshot
            ? buildFunctionalRegressionCheck(
                baselineSnapshot,
                nextAudit.functionalSnapshot
              )
            : null;
        const functionalRegressionIssues =
          turnFunctionalCheck && !turnFunctionalCheck.passed
            ? (turnFunctionalCheck.evidence ?? [])
                .filter((item) => !item.passed)
                .map((item) => `functional-regression: ${item.check} (${item.detail})`)
            : [];
        const remainingIssues = [
          ...nextAudit.violations.map((v) => `${v.id} (${v.nodes.length} node)`),
          ...nextAudit.focusTraps.map((t) => `focus-trap: ${t.title}`),
          ...functionalRegressionIssues,
        ];

        turnData.deterministicAfter = {
          violationCount: nextAudit.violations.length,
          focusTrapCount: nextAudit.focusTraps.length,
          passesCount: nextAudit.passesCount,
          remainingIssues,
        };

        if (remainingIssues.length === 0) {
          setCompileStep(4);
          setCompileStatusMessage("Human-level check...");
          let nextSemantic: SemanticGateResult | null = null;
          if (apiConfigured) {
            lastSemanticHashRef.current = "";
            nextSemantic = await runSemanticAudit(nextAudit, workingHtml);
            if (nextSemantic) {
              workingSemantic = nextSemantic;
            }
          }

          const reviewCount = countNeedsHumanReview(
            workingHtml,
            turnData.needsHumanReview
          );
          const afterActionableIds = nextSemantic?.configured
            ? (nextSemantic.actionableFailingGateIds ??
              nextSemantic.gates
                .filter((g) => !g.passed && !g.advisory)
                .map((g) => g.id))
            : [];
          const afterAdvisoryIds = nextSemantic?.configured
            ? (nextSemantic.advisoryGateIds ??
              nextSemantic.gates
                .filter((g) => !g.passed && Boolean(g.advisory))
                .map((g) => g.id))
            : [];
          const resolvedSemanticGates = beforeSemanticActionableIds.filter(
            (id) => !afterActionableIds.includes(id)
          );
          setRepairReconciliation({
            resolvedDeterministicIssues: beforeDeterministicIds,
            resolvedSemanticGates,
            remainingActionableBarriers: afterActionableIds,
            advisorySuggestions: afterAdvisoryIds,
            inferredWordingForHumanReviewCount: reviewCount,
          });
          turnData.status = "verified";
          collectedTurns.push(turnData);
          setPatchTurns([...collectedTurns]);
          setCompileStatusMessage(
            reviewCount > 0
              ? `Barriers fixed in ${turn} step${turn > 1 ? "s" : ""}, ${reviewCount} item${reviewCount === 1 ? "" : "s"} need${reviewCount === 1 ? "s" : ""} review.`
              : `Verified in ${turn} step${turn > 1 ? "s" : ""} — 0 code issues, 0 keyboard traps.`
          );
          break;
        }

        turnData.status = "needs_repair";
        collectedTurns.push(turnData);
        setPatchTurns([...collectedTurns]);

        if (turn === 3) {
          setCompileStatusMessage(
            `Completed 3 turns — ${remainingIssues.length} deterministic issue${
              remainingIssues.length > 1 ? "s" : ""
            } still remain.`
          );
          lastSemanticHashRef.current = "";
          if (apiConfigured) {
            void runSemanticAudit(nextAudit, workingHtml);
          }
        } else {
          failureReport = `After Turn ${turn}, re-audit still found: ${remainingIssues.join(
            "; "
          )}. Fix every remaining issue without introducing regressions.`;
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unexpected compilation error.";
      setCompileStatusMessage(msg);
    } finally {
      if (compileIntervalRef.current !== null) {
        window.clearInterval(compileIntervalRef.current);
        compileIntervalRef.current = null;
      }
      window.clearInterval(elapsedInterval);
      pendingAuditResolverRef.current = null;
      setIsCompiling(false);
    }
  };

  // Export handlers
  const handleDownloadDiff = () => {
    if (!diffHasChanges || !unifiedDiff) return;
    downloadTextFile(diffDownloadFilename, unifiedDiff, "text/plain");
  };

  const handleDownloadHtml = () => {
    const slug = activePresetId === "custom" ? "custom" : activePresetId;
    downloadTextFile(
      `sensepatch-${slug}-patched.html`,
      currentHtml,
      "text/html"
    );
  };

  const handleDownloadAgentsManifest = () => {
    if (!auditResult) return;
    const slug = activePresetId === "custom" ? "custom" : activePresetId;
    const manifest = buildAgentsManifest({
      presetId: activePresetId,
      auditResult,
    });
    downloadTextFile(
      `sensepatch-${slug}-agents.json`,
      JSON.stringify(manifest, null, 2),
      "application/json"
    );
  };

  const handleDownloadCertificate = () => {
    const slug = activePresetId === "custom" ? "custom" : activePresetId;
    const certificate = {
      tool: "SensePatch Live Accessibility Compiler",
      standard: "WCAG 2.2 AA / ADA Title II",
      generatedAt: new Date().toISOString(),
      presetId: activePresetId,
      verificationScope: {
        automatedAxeRules: true,
        behavioralModalProbing: true,
        behavioralElementTabProbing: true,
        functionalPreservationCheck: Boolean(functionalRegressionCheck),
        structuralAndSmokeRegressionCheck: Boolean(functionalRegressionCheck),
        customBusinessLogicTesting: false,
        aiSemanticHeuristics: Boolean(semanticResult?.configured),
        manualScreenReaderTesting: false,
      },
      scopeDisclaimer:
        "Verifies automated WCAG 2.2 AA rules, synthetic modal and non-modal keyboard Tab probing, structural/smoke regression checks, and AI semantic heuristics. Does not verify custom application business logic or constitute full legal WCAG 2.2 AA or ADA conformance without manual human and assistive-technology review.",
      deterministicAudit: auditResult
        ? {
            durationMs: auditResult.durationMs,
            violationsCount: auditResult.violations.length,
            focusTrapsCount: auditResult.focusTraps.length,
            passesCount: auditResult.passesCount,
            htmlLangMissing: auditResult.htmlLangMissing,
            modalVerification: auditResult.modalVerification ?? [],
            runtimeErrors: auditResult.runtimeErrors ?? [],
            functionalSnapshot: auditResult.functionalSnapshot ?? null,
            violations: auditResult.violations.map((v) => ({
              id: v.id,
              impact: v.impact,
              help: v.help,
              nodeCount: v.nodes.length,
            })),
            focusTraps: auditResult.focusTraps.map((t) => ({
              id: t.id,
              title: t.title,
              severity: t.severity,
              blocksEscape: t.blocksEscape,
              blocksTabEscape: t.blocksTabEscape,
            })),
          }
        : null,
      modalVerification: auditResult?.modalVerification ?? [],
      functionalRegressionCheck: functionalRegressionCheck ?? null,
      repairReconciliation: repairReconciliation ?? null,
      aiInferredWordingForHumanReview: {
        requiresHumanApproval: true,
        placeholderCount: actualPlaceholderCount,
        items: latestTurn?.needsHumanReview ?? [],
      },
      semanticAudit: semanticResult
        ? {
            configured: semanticResult.configured,
            model: semanticResult.model,
            mode: semanticResult.mode,
            classifierMode: "zero-output-token-classifier",
            inputTokens: semanticResult.inputTokens,
            outputTokens: semanticResult.outputTokens,
            cacheHit: semanticResult.cacheHit,
            failingGateIds: semanticResult.failingGateIds,
            actionableFailingGateIds:
              semanticResult.actionableFailingGateIds ??
              semanticResult.failingGateIds,
            advisoryGateIds: semanticResult.advisoryGateIds ?? [],
            reconciledGateCount: semanticResult.reconciledGateCount ?? 0,
            reconciledGates: semanticResult.gates
              .filter((g) => g.verificationSource === "reconciled_by_dom")
              .map((g) => ({
                id: g.id,
                rawModelProbability: g.probability,
                reconciliationNote: g.reconciliationNote ?? null,
              })),
            overallScore: semanticResult.overallScore,
          }
        : null,
      compilerTurns: patchTurns.map((t) => ({
        turn: t.turn,
        model: t.model,
        fallbackTier: t.fallbackTier,
        latencyMs: t.latencyMs,
        status: t.status,
        summary: t.summary,
        deterministicAfter: t.deterministicAfter,
      })),
      executionTrace,
    };
    downloadTextFile(
      `sensepatch-${slug}-certificate.json`,
      JSON.stringify(certificate, null, 2),
      "application/json"
    );
  };

  const handleCopyTree = async () => {
    if (!auditResult?.compactA11yTree) return;
    try {
      await navigator.clipboard.writeText(auditResult.compactA11yTree);
      setCopiedTree(true);
      window.setTimeout(() => setCopiedTree(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const violationsCount = auditResult?.violations.length ?? 0;
  const focusTrapsCount = auditResult?.focusTraps.length ?? 0;
  const passesCount = auditResult?.passesCount ?? 0;
  const latestTurn = patchTurns[patchTurns.length - 1];
  const pendingReviewCount = countNeedsHumanReview(
    currentHtml,
    latestTurn?.needsHumanReview
  );
  const actualPlaceholderCount = (
    currentHtml.match(/\[Needs human review[^\]]*\]/gi) ?? []
  ).length;
  const inferredReviewCount = latestTurn?.needsHumanReview?.length ?? 0;
  const totalGatesCount = semanticResult?.configured
    ? semanticResult.gates.length
    : 0;
  const passedGatesCount = semanticResult?.configured
    ? semanticResult.gates.filter((g) => g.passed).length
    : null;
  const axeRuleCount = auditResult
    ? auditResult.violations.filter((v) => v.id !== "non-semantic-clickable")
        .length
    : 0;
  const nonSemanticClickableCount = auditResult
    ? auditResult.violations.filter((v) => v.id === "non-semantic-clickable")
        .length
    : 0;
  const overlappedSemanticIds = useMemo(() => {
    const overlap = new Set<string>();
    if (!auditResult) return overlap;
    for (const v of auditResult.violations) {
      if (v.id === "color-contrast") overlap.add("color_muted_hint_legibility");
      if (
        v.id === "button-name" ||
        v.id === "link-name" ||
        v.id === "input-button-name"
      ) {
        overlap.add("icon_controls_named");
      }
      if (v.id === "image-alt" || v.id === "svg-img-alt") {
        overlap.add("alt_meaningful_visual_info");
        overlap.add("alt_no_filename_text");
        overlap.add("alt_no_generic_placeholder");
      }
      if (v.id === "label" || v.id === "select-name") {
        overlap.add("cognitive_label_comprehension");
      }
      if (v.id === "landmark-one-main" || v.id === "region") {
        overlap.add("hierarchy_landmark_coherence");
      }
      if (v.id === "heading-order" || v.id === "page-has-heading-one") {
        overlap.add("hierarchy_heading_semantics");
      }
      if (v.id === "non-semantic-clickable") {
        overlap.add("icon_interactive_semantics");
      }
    }
    if (auditResult.focusTraps.length > 0) {
      overlap.add("focus_no_modal_trap");
      overlap.add("focus_escape_dismissal");
      overlap.add("focus_close_control_focusable");
      overlap.add("icon_close_control_unambiguous");
    }
    return overlap;
  }, [auditResult]);
  const semanticNoulFailureCount =
    semanticResult?.configured
      ? semanticResult.gates.filter(
          (g) =>
            !g.passed &&
            !g.advisory &&
            g.type === "noul" &&
            !overlappedSemanticIds.has(g.id)
        ).length
      : 0;
  const sensePatchExtraCount = auditResult
    ? auditResult.focusTraps.length +
      nonSemanticClickableCount +
      semanticNoulFailureCount
    : 0;
  const actionableSemanticCount = semanticResult?.configured
    ? (
        semanticResult.actionableFailingGateIds ??
        semanticResult.gates
          .filter((g) => !g.passed && !g.advisory)
          .map((g) => g.id)
      ).length
    : 0;
  const noRepairNeeded = Boolean(
    auditResult &&
      !isAuditingSemantic &&
      violationsCount === 0 &&
      focusTrapsCount === 0 &&
      actionableSemanticCount === 0 &&
      patchTurns.length === 0
  );
  const allBarriersFixedAfterPatch = Boolean(
    auditResult &&
      axeRuleCount === 0 &&
      sensePatchExtraCount === 0 &&
      patchTurns.some((t) => t.status === "verified")
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#09090b] text-zinc-100">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-zinc-800/90 bg-[#111113] px-4">
        <div className="flex min-w-0 items-center gap-3">
          {/* Geometric brand mark */}
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-emerald-500/30 bg-emerald-500/10">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4 6.5L12 2L20 6.5V17.5L12 22L4 17.5V6.5Z"
                stroke="#34d399"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
              <path
                d="M8.5 12.2L10.9 14.6L15.8 9.4"
                stroke="#f4f4f5"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-tight text-zinc-100">
              SensePatch
            </h1>
            <p className="truncate font-mono text-xs uppercase tracking-wider text-zinc-300">
              Live Accessibility Compiler
            </p>
          </div>
        </div>

        {/* Center: Preset pills + Custom HTML */}
        <nav
          aria-label="Audit presets"
          className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-[#09090b] p-1 md:flex"
        >
          {PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-zinc-800 text-zinc-100 shadow-sm"
                    : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                }`}
              >
                {preset.shortName}
              </button>
            );
          })}
          <div className="mx-1 h-4 w-px bg-zinc-800" aria-hidden="true" />
          <button
            type="button"
            onClick={() => {
              setCustomHtmlInput(
                activePresetId === "custom" ? currentHtml : ""
              );
              setShowCustomModal(true);
            }}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              activePresetId === "custom"
                ? "bg-emerald-500/15 text-emerald-300"
                : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
            }`}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Paste Custom HTML
          </button>
        </nav>

        {/* Right: Integrations Modal Button + Telemetry Pill */}
        <div
          ref={telemetryContainerRef}
          className="relative flex shrink-0 items-center gap-2"
        >
          <button
            type="button"
            onClick={() => setShowSurfacesModal(true)}
            aria-label="Open Extension, CLI, and MCP integrations"
            className="hidden items-center gap-1.5 rounded-full border border-zinc-800 bg-[#18181b] px-3 py-1 font-mono text-xs text-zinc-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 sm:flex"
          >
            <Terminal className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>Ext · CLI · MCP</span>
          </button>

          <button
            ref={telemetryButtonRef}
            type="button"
            onClick={() => setShowTelemetryPopover((v) => !v)}
            aria-expanded={showTelemetryPopover}
            aria-label="Runtime telemetry details"
            className="flex items-center gap-2 rounded-full border border-zinc-800 bg-[#18181b] px-3 py-1 font-mono text-xs text-zinc-200 transition-colors hover:border-zinc-700 hover:text-zinc-100"
          >
            {apiConfigured === null ? (
              <>
                <span className="h-2 w-2 rounded-full bg-zinc-400" />
                <span>Checking API</span>
              </>
            ) : !apiConfigured ? (
              <>
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                <span className="text-amber-300">
                  Local Mode
                </span>
              </>
            ) : (
              <>
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-medium text-emerald-300">Live AI</span>
              </>
            )}
          </button>

          {showTelemetryPopover && (
            <div
              role="region"
              aria-label="Runtime telemetry breakdown"
              className="absolute right-0 top-11 z-50 max-h-[75vh] w-[22rem] overflow-y-auto rounded-lg border border-zinc-800 bg-[#111113] p-3.5 text-xs shadow-2xl"
            >
              <div className="mb-2.5 flex items-center justify-between border-b border-zinc-800 pb-2">
                <span className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                  Runtime Telemetry
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowTelemetryPopover(false);
                    telemetryButtonRef.current?.focus();
                  }}
                  aria-label="Close telemetry details"
                  className="rounded p-1 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <dl className="space-y-1.5 font-mono text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Mode</dt>
                  <dd className="text-zinc-100">
                    {apiConfigured ? telemetry.decisionMode : "local-only"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Audit Latency</dt>
                  <dd className="tabular-nums text-zinc-100">
                    {telemetry.auditMs !== null
                      ? `${Math.round(telemetry.auditMs)} ms`
                      : "pending"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Decision Model</dt>
                  <dd className="text-zinc-100">
                    {telemetry.decisionModel ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Decision Output Tok</dt>
                  <dd className="tabular-nums text-emerald-300">
                    {telemetry.decisionOutputTokens ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Patch Model</dt>
                  <dd className="text-zinc-100">
                    {telemetry.activePatchModel ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Patch Output Tok</dt>
                  <dd className="tabular-nums text-sky-200">
                    {lastPatchOutputTokens ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">TTS Engine</dt>
                  <dd className="text-zinc-100">
                    {lastTtsModel ??
                      (ttsStatus === "web-speech" ? "web-speech" : "—")}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Cache</dt>
                  <dd className="text-zinc-100">
                    {telemetry.cacheHit ? "hit" : "miss"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Fallback Tier</dt>
                  <dd className="text-zinc-100">
                    {telemetry.fallbackTier ?? "none"}
                  </dd>
                </div>
              </dl>
              <div className="mt-3 border-t border-zinc-800 pt-2.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-300">
                    Recent Gemini Calls
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500">
                    {executionTrace.length}/10
                  </span>
                </div>
                {executionTrace.length === 0 ? (
                  <p className="font-mono text-[11px] text-zinc-500">
                    No live calls yet
                  </p>
                ) : (
                  <ul className="max-h-52 space-y-1.5 overflow-y-auto pr-1 font-mono text-[11px]">
                    {executionTrace.map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded border border-zinc-800 bg-[#09090b] p-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-zinc-200">
                            {entry.endpoint}
                          </span>
                          <span
                            className={
                              entry.status === "ok"
                                ? "text-emerald-300"
                                : entry.status === "unconfigured"
                                ? "text-zinc-400"
                                : "text-amber-300"
                            }
                          >
                            {entry.status}
                          </span>
                        </div>
                        <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 text-zinc-400">
                          <span className="truncate">
                            model:{" "}
                            <span className="text-zinc-200">
                              {entry.model ?? "—"}
                            </span>
                          </span>
                          <span className="tabular-nums">
                            inTok:{" "}
                            <span className="text-zinc-200">
                              {entry.inputTokens ?? "—"}
                            </span>
                          </span>
                          <span className="tabular-nums">
                            outTok:{" "}
                            <span className="text-zinc-200">
                              {entry.endpoint === "/api/audit-semantic"
                                ? "0 (classifier)"
                                : entry.outputTokens ?? "—"}
                            </span>
                          </span>
                          <span className="tabular-nums">
                            latency:{" "}
                            <span className="text-zinc-200">
                              {entry.latencyMs}ms
                            </span>
                          </span>
                          <span>
                            cache:{" "}
                            <span className="text-zinc-200">
                              {entry.cacheHit === undefined
                                ? "—"
                                : entry.cacheHit
                                ? "hit"
                                : "miss"}
                            </span>
                          </span>
                          <span className="col-span-2 truncate">
                            interactionId:{" "}
                            <span className="text-zinc-200">
                              {entry.interactionId ??
                                (entry.endpoint === "/api/audit-semantic"
                                  ? "decision-classifier"
                                  : "—")}
                            </span>
                          </span>
                          <span className="col-span-2 truncate">
                            fallbackTier:{" "}
                            <span className="text-zinc-200">
                              {entry.fallbackTier ?? "—"}
                            </span>
                          </span>
                          {entry.note && (
                            <span className="col-span-2 break-words text-amber-200/90">
                              note: {entry.note}
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Plain-English Value Banner */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-[#0d0d10] px-4 py-2 text-sm text-zinc-100">
        <p className="font-medium text-zinc-100">
          See and hear how disabled users experience this page—auto-fix code
          and keyboard barriers in one click, and review inferred wording.
        </p>
        <span className="hidden font-mono text-xs text-zinc-300 md:inline">
          1. Experience Barrier → 2. Compile Verified Patch → 3. Export .diff
        </span>
      </div>

      {/* Mobile preset strip */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-zinc-800 bg-[#111113] px-3 py-1.5 md:hidden">
        {PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => handleSelectPreset(preset.id)}
            className={`shrink-0 rounded px-2 py-1 text-xs font-medium ${
              activePresetId === preset.id
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400"
            }`}
          >
            {preset.shortName}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setCustomHtmlInput(activePresetId === "custom" ? currentHtml : "");
            setShowCustomModal(true);
          }}
          className="ml-auto shrink-0 rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300"
        >
          Custom HTML
        </button>
      </div>

      {/* Main Split Workspace */}
      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        {/* LEFT PANE — Live Sensory Canvas */}
        <section
          aria-label="Live Sensory Canvas"
          className="flex min-h-0 flex-col border-b border-zinc-800 bg-[#09090b] lg:border-b-0 lg:border-r"
        >
          {/* Canvas toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-[#111113] px-3 py-2">
            {/* Vision Lens segmented control */}
            <div
              role="group"
              aria-label="Sensory vision lens"
              className="flex items-center gap-0.5 rounded-md border border-zinc-800 bg-[#09090b] p-0.5"
            >
              {LENS_OPTIONS.map((lens) => {
                const Icon = lens.icon;
                const active = visionLens === lens.id;
                return (
                  <button
                    key={lens.id}
                    type="button"
                    onClick={() => handleSelectLens(lens.id)}
                    aria-label={lens.label}
                    aria-pressed={active}
                    className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
                      active
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden 2xl:inline">{lens.label}</span>
                    <span className="2xl:hidden">{lens.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Always-visible Voice toggle + Experience Barrier hero controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={!audioMuted}
                onClick={() => {
                  const nextMuted = !audioMuted;
                  audioMutedRef.current = nextMuted;
                  setAudioMuted(nextMuted);
                  if (nextMuted) {
                    stopActiveSpeech();
                  } else if (focusStep?.node?.announcement) {
                    void speakAnnouncement(focusStep.node.announcement);
                  }
                }}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  audioMuted
                    ? "border-zinc-700 bg-[#18181b] text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                    : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                }`}
              >
                {audioMuted ? (
                  <>
                    <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                    Voice off
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Voice on
                  </>
                )}
              </button>

              {!isExperiencing ? (
                <button
                  type="button"
                  data-walker-control="true"
                  onClick={handleExperienceBarrier}
                  disabled={axeStatus !== "ready"}
                  className="flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  1. Experience Barrier
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-walker-control="true"
                    onClick={handleExperienceBarrier}
                    className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25"
                  >
                    <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
                    Next (Tab)
                  </button>
                  <button
                    type="button"
                    data-walker-control="true"
                    onClick={handleActivateWalkerElement}
                    className="rounded-md border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
                  >
                    Activate (Enter)
                  </button>
                  <button
                    type="button"
                    data-walker-control="true"
                    onClick={handleTryEscapeWalker}
                    disabled={!focusStep?.inModal}
                    className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
                      focusStep?.inModal
                        ? "border-amber-500/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                        : "border-zinc-700 bg-[#18181b] text-zinc-300"
                    }`}
                  >
                    Try Escape
                  </button>
                  <button
                    type="button"
                    data-walker-control="true"
                    onClick={handleStopExperience}
                    aria-label="Stop Experience Barrier mode"
                    className="flex items-center gap-1 rounded-md border border-zinc-700 bg-[#18181b] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    Stop
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Active vision lens explanation */}
          {LENS_CAPTIONS[visionLens] && (
            <div className="shrink-0 border-b border-zinc-800 bg-zinc-900/90 px-3 py-2 text-sm text-zinc-100">
              {LENS_CAPTIONS[visionLens]}
            </div>
          )}

          {/* Live screen-reader announcement banner */}
          {((focusStep && (focusStep.node || focusStep.eventNotice)) ||
            voiceCommandResult) && (
            <div
              role="status"
              aria-live="polite"
              className={`flex shrink-0 items-start justify-between gap-3 border-b px-3 py-2 text-sm ${
                focusStep?.isTrapped ||
                (voiceCommandResult && !voiceCommandResult.matched)
                  ? "border-rose-500/40 bg-rose-950/35"
                  : focusStep?.hasDismissalIssue
                  ? "border-amber-500/40 bg-amber-950/30"
                  : "border-emerald-500/25 bg-emerald-950/30"
              }`}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                {focusStep && (focusStep.node || focusStep.eventNotice) && (
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Volume2
                      className={`h-4 w-4 shrink-0 ${
                        focusStep.isTrapped
                          ? "text-rose-300"
                          : focusStep.hasDismissalIssue
                          ? "text-amber-300"
                          : "text-emerald-400"
                      }`}
                      aria-hidden="true"
                    />
                    {focusStep.inModal && (
                      <span className="shrink-0 rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-xs font-semibold text-sky-200">
                        Inside popup
                      </span>
                    )}
                    {focusStep.isTrapped && (
                      <span className="shrink-0 rounded border border-rose-500/50 bg-rose-500/25 px-1.5 py-0.5 text-xs font-bold text-rose-100">
                        TRAPPED
                      </span>
                    )}
                    {!focusStep.isTrapped && focusStep.hasDismissalIssue && (
                      <span className="shrink-0 rounded border border-amber-500/50 bg-amber-500/20 px-1.5 py-0.5 text-xs font-semibold text-amber-100">
                        Escape blocked
                      </span>
                    )}
                    {focusStep.eventNotice && (
                      <span className="text-xs font-semibold text-amber-200">
                        {focusStep.eventNotice}
                      </span>
                    )}
                    {focusStep.node && (
                      <span className="truncate font-mono text-xs text-zinc-100">
                        {focusStep.node.announcement}
                      </span>
                    )}
                    {focusStep.node?.isNameless && (
                      <span className="shrink-0 rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-rose-200">
                        No label
                      </span>
                    )}
                    {focusStep.node?.isAmbiguousLink && (
                      <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-amber-200">
                        Vague link
                      </span>
                    )}
                  </div>
                )}
                {voiceCommandResult && (
                  <div
                    className={`flex min-w-0 items-center gap-2 rounded border px-2 py-1 text-xs font-medium ${
                      voiceCommandResult.matched
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                        : "border-rose-500/45 bg-rose-500/15 text-rose-200"
                    }`}
                  >
                    {voiceCommandResult.matched ? (
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="min-w-0 break-words">
                      {voiceCommandResult.actionText}
                    </span>
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2 pt-0.5 font-mono text-xs text-zinc-200">
                {showTechnicalDetails && (
                  <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                    {ttsStatus === "gemini" ? "Gemini TTS" : "Web Speech"}
                  </span>
                )}
                {focusStep && (
                  <span className="tabular-nums">
                    {focusStep.index >= 0
                      ? `${focusStep.index + 1}/${focusStep.total}`
                      : `0/${focusStep.total}`}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Experience Barrier voice command bar */}
          {isExperiencing && (
            <div className="shrink-0 border-b border-zinc-800 bg-[#111113] px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-300">
                  Voice command
                </span>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitVoiceCommand(voiceCommandInput);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5"
                >
                  <label htmlFor="voice-command-input" className="sr-only">
                    Voice command
                  </label>
                  <input
                    id="voice-command-input"
                    type="text"
                    value={voiceCommandInput}
                    onChange={(e) => setVoiceCommandInput(e.target.value)}
                    placeholder="Type or say a command, e.g. Click Print"
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded border border-zinc-700 bg-[#09090b] px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-400 focus:border-emerald-500/60 focus:outline-none"
                  />
                  {speechRecognitionSupported && (
                    <button
                      type="button"
                      onClick={handleToggleVoiceMic}
                      aria-label={
                        isListening
                          ? "Stop voice input"
                          : "Start voice input"
                      }
                      aria-pressed={isListening}
                      className={`flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition-colors ${
                        isListening
                          ? "border-rose-500/50 bg-rose-500/15 text-rose-200"
                          : "border-zinc-700 bg-[#18181b] text-zinc-200 hover:border-emerald-500/50 hover:text-emerald-200"
                      }`}
                    >
                      {isListening ? (
                        <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span className="hidden sm:inline">
                        {isListening ? "Listening" : "Mic"}
                      </span>
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={!voiceCommandInput.trim()}
                    className="flex items-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-1 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Send
                  </button>
                </form>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-400">Try:</span>
                {[
                  "Click Print",
                  "Focus Account Number",
                  "Close popup",
                ].map((command) => (
                  <button
                    key={command}
                    type="button"
                    onClick={() => submitVoiceCommand(command)}
                    className="rounded-full border border-zinc-700 bg-[#18181b] px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-200"
                  >
                    {command}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Sandboxed preview iframe */}
          <div className="relative min-h-[320px] flex-1 bg-zinc-950 p-3">
            <div className="flex h-full flex-col overflow-hidden rounded-lg border border-zinc-800 bg-white shadow-2xl">
              {/* Browser chrome bar */}
              <div className="flex h-7 shrink-0 items-center justify-between border-b border-zinc-800 bg-[#18181b] px-3">
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-zinc-700" />
                  <span className="h-2 w-2 rounded-full bg-zinc-700" />
                  <span className="h-2 w-2 rounded-full bg-zinc-700" />
                </div>
                <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-300">
                  <Lock className="h-3 w-3 text-zinc-400" aria-hidden="true" />
                  <span>
                    sandbox://
                    {activePresetId === "custom"
                      ? "custom-document"
                      : activePresetId}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-xs">
                  {axeStatus === "loading" && (
                    <span className="flex items-center gap-1 text-amber-300">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {showTechnicalDetails ? "loading axe" : "Loading audit"}
                    </span>
                  )}
                  {axeStatus === "ready" && (
                    <span className="text-emerald-300">
                      {showTechnicalDetails ? "axe ready" : "Audit ready"}
                    </span>
                  )}
                  {axeStatus === "error" && (
                    <span className="text-rose-300">
                      {showTechnicalDetails ? "axe error" : "Audit error"}
                    </span>
                  )}
                </div>
              </div>

              {axeStatus === "loading" ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[#111113] text-zinc-300">
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
                  <span className="font-mono text-xs">
                    {showTechnicalDetails
                      ? "Loading local accessibility engine..."
                      : "Loading accessibility checker..."}
                  </span>
                </div>
              ) : axeStatus === "error" ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[#111113] p-6 text-center text-rose-300">
                  <ShieldAlert className="h-6 w-6" />
                  <p className="text-sm font-medium">
                    {showTechnicalDetails
                      ? "Failed to load local /axe.min.js"
                      : "Could not load the accessibility checker"}
                  </p>
                  <p className="max-w-xs text-xs text-zinc-300">
                    {showTechnicalDetails
                      ? "Ensure axe.min.js is present in public/ and reload the studio."
                      : "Please reload the page to try again."}
                  </p>
                </div>
              ) : (
                <iframe
                  ref={iframeRef}
                  sandbox="allow-scripts"
                  srcDoc={srcdoc}
                  aria-label="SensePatch Live Preview"
                  className="h-full w-full flex-1 border-0 bg-white"
                />
              )}
            </div>
          </div>
        </section>

        {/* RIGHT PANE — Deterministic Audit & Patch Compiler */}
        <section
          aria-label="Audit and Patch Compiler"
          className="flex min-h-0 flex-col bg-[#09090b]"
        >
          {/* Compact counts strip */}
          <div className="grid shrink-0 grid-cols-4 border-b border-zinc-800 bg-[#111113]">
            <div className="border-r border-zinc-800 px-3 py-2.5">
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                Code Issues
              </p>
              <p
                className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${
                  violationsCount > 0 ? "text-rose-400" : "text-emerald-400"
                }`}
              >
                {auditResult ? violationsCount : "—"}
              </p>
            </div>
            <div className="border-r border-zinc-800 px-3 py-2.5">
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                Focus Traps
              </p>
              <p
                className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${
                  focusTrapsCount > 0 ? "text-amber-400" : "text-emerald-400"
                }`}
              >
                {auditResult ? focusTrapsCount : "—"}
              </p>
            </div>
            <div className="border-r border-zinc-800 px-3 py-2.5">
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                Human Checks
              </p>
              <p className="mt-0.5 flex items-baseline gap-1 font-mono text-lg font-semibold tabular-nums text-zinc-200">
                {isAuditingSemantic ? (
                  <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                ) : passedGatesCount !== null && totalGatesCount > 0 ? (
                  <span
                    className={
                      passedGatesCount / totalGatesCount >= 0.7
                        ? "text-emerald-400"
                        : "text-amber-400"
                    }
                  >
                    {passedGatesCount}/{totalGatesCount}
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
                {passedGatesCount !== null &&
                  totalGatesCount > 0 &&
                  !isAuditingSemantic && (
                    <span className="text-xs font-normal text-zinc-300">
                      passed
                    </span>
                  )}
              </p>
            </div>
            <div className="px-3 py-2.5">
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                Passing
              </p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-400">
                {auditResult ? passesCount : "—"}
              </p>
            </div>
          </div>

          {/* Honest unconfigured banner */}
          {apiConfigured === false && (
            <div className="flex shrink-0 items-start gap-2.5 border-b border-amber-500/20 bg-amber-950/20 px-3 py-2 text-xs text-amber-200/90">
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400"
                aria-hidden="true"
              />
              <p className="leading-relaxed">
                <span className="font-semibold text-amber-300">
                  Local Mode:
                </span>{" "}
                {showTechnicalDetails ? (
                  <>
                    No <code className="font-mono text-xs">GEMINI_API_KEY</code>{" "}
                    configured on the server. Deterministic{" "}
                    <span className="font-medium">axe-core</span> auditing, modal
                    focus-trap probing, and Web Speech barrier playback remain
                    100% live.
                  </>
                ) : (
                  "AI review is turned off on this server. Automated checks, keyboard trap checks, and voice narration still run live in your browser."
                )}
              </p>
            </div>
          )}

          {/* Primary Action Bar: Compile Verified Patch */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 bg-[#111113]/60 px-3 py-2.5">
            <div className="min-w-0">
              {compileStatusMessage ? (
                <p className="truncate font-mono text-xs text-zinc-200">
                  {compileStatusMessage}
                </p>
              ) : (
                <p className="truncate text-xs text-zinc-300">
                  {noRepairNeeded
                    ? "Page passes all automated and actionable human checks — no repair needed."
                    : violationsCount === 0 && focusTrapsCount === 0 && auditResult
                    ? "No code barriers found in this page."
                    : "Fixes code barriers automatically and re-tests in the live preview."}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {diffHasChanges && (
                <button
                  type="button"
                  onClick={handleResetPreset}
                  disabled={isCompiling}
                  title="Reset to original source"
                  className="flex items-center gap-1 rounded-md border border-zinc-800 bg-[#18181b] px-2 py-1.5 text-xs text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={handleCompileVerifiedPatch}
                disabled={isCompiling || !auditResult || noRepairNeeded}
                className="flex items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {isCompiling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isCompiling
                  ? `Compiling (${compileElapsedSec.toFixed(1)}s)`
                  : noRepairNeeded
                  ? "No repair needed"
                  : "2. Compile Verified Patch"}
              </button>
            </div>
          </div>

          {/* Live compile progress */}
          {isCompiling && (
            <div className="shrink-0 border-b border-zinc-800 bg-[#0c0c0e] px-3 py-2">
              <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px]">
                {(
                  [
                    { step: 1 as const, label: "Preparing audit" },
                    { step: 2 as const, label: "Generating fix" },
                    { step: 3 as const, label: "Re-testing in browser" },
                    { step: 4 as const, label: "Human-level check" },
                  ]
                ).map((item, idx) => {
                  const active = compileStep === item.step;
                  const done = compileStep > item.step;
                  const stepLabel =
                    item.step === 2 && active
                      ? `${item.step}. ${item.label} (${compileElapsedSec.toFixed(1)}s)`
                      : `${item.step}. ${item.label}`;
                  return (
                    <li key={item.step} className="flex items-center gap-2">
                      <span
                        className={`flex items-center gap-1 ${
                          active
                            ? "font-semibold text-emerald-300"
                            : done
                            ? "text-zinc-300"
                            : "text-zinc-500"
                        }`}
                      >
                        {done ? (
                          <Check
                            className="h-3 w-3 text-emerald-400"
                            aria-hidden="true"
                          />
                        ) : active ? (
                          <Loader2
                            className="h-3 w-3 animate-spin"
                            aria-hidden="true"
                          />
                        ) : null}
                        {stepLabel}
                      </span>
                      {idx < 3 && (
                        <span className="text-zinc-600" aria-hidden="true">
                          →
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {/* Live Compiler Turn Trace */}
          {patchTurns.length > 0 && (
            <div className="shrink-0 space-y-2 border-b border-zinc-800 bg-[#0c0c0e] px-3 py-2.5">
              {patchTurns.map((turn) => {
                const turnReviewCount = countNeedsHumanReview(
                  turn.patchedHtml,
                  turn.needsHumanReview
                );
                const isVerifiedWithReview =
                  turn.status === "verified" && turnReviewCount > 0;
                const statusBadgeLabel =
                  turn.status === "verified"
                    ? isVerifiedWithReview
                      ? `Barriers fixed, ${turnReviewCount} need${turnReviewCount === 1 ? "s" : ""} review`
                      : "Verified"
                    : turn.status === "needs_repair"
                    ? showTechnicalDetails
                      ? "needs_repair"
                      : "Retrying fix"
                    : turn.status === "unconfigured"
                    ? "Local mode"
                    : turn.status === "failed"
                    ? "Failed"
                    : turn.status;
                const statusBadgeClass =
                  turn.status === "verified" && !isVerifiedWithReview
                    ? "bg-emerald-500/15 text-emerald-200 border border-emerald-500/35"
                    : isVerifiedWithReview || turn.status === "needs_repair"
                    ? "bg-amber-500/15 text-amber-200 border border-amber-500/35"
                    : turn.status === "unconfigured"
                    ? "bg-zinc-800 text-zinc-300 border border-zinc-700"
                    : "bg-rose-500/15 text-rose-200 border border-rose-500/35";
                const afterViolations =
                  turn.deterministicAfter?.violationCount ?? 0;
                const afterTraps = turn.deterministicAfter?.focusTrapCount ?? 0;
                const plainRemainingSummary =
                  afterViolations === 0 && afterTraps === 0
                    ? "0 barriers left"
                    : `${afterViolations} ${afterViolations === 1 ? "issue" : "issues"}, ${afterTraps} ${afterTraps === 1 ? "trap" : "traps"} left`;

                return (
                  <div
                    key={`${turn.turn}-${turn.interactionId ?? turn.model}`}
                    className="flex items-start justify-between gap-3 rounded border border-zinc-800/80 bg-[#111113] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-zinc-100">
                          {showTechnicalDetails ? `Turn ${turn.turn}` : `Step ${turn.turn}`}
                        </span>
                        {showTechnicalDetails && (
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-200">
                            {turn.model}
                          </span>
                        )}
                        {showTechnicalDetails && turn.fallbackTier && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-xs text-amber-200">
                            fallback: {turn.fallbackTier}
                          </span>
                        )}
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-xs font-medium ${statusBadgeClass}`}
                        >
                          {statusBadgeLabel}
                        </span>
                      </div>
                      <p className="mt-1 text-[13px] leading-relaxed text-zinc-200">
                        {turn.status === "needs_repair" ? (
                          <>
                            <span className="font-medium text-zinc-300">
                              Model claimed:{" "}
                            </span>
                            {showTechnicalDetails
                              ? turn.summary
                              : stripTechnicalJargon(turn.summary)}
                          </>
                        ) : showTechnicalDetails ? (
                          turn.summary
                        ) : (
                          stripTechnicalJargon(turn.summary)
                        )}
                      </p>
                      {turn.status === "needs_repair" &&
                        turn.deterministicAfter?.remainingIssues &&
                        turn.deterministicAfter.remainingIssues.length > 0 && (
                          <p className="mt-1 text-xs font-medium text-amber-200">
                            Browser re-audit still found:{" "}
                            {showTechnicalDetails
                              ? turn.deterministicAfter.remainingIssues.join(", ")
                              : turn.deterministicAfter.remainingIssues
                                  .map(formatPlainEnglishRemainingIssue)
                                  .join(", ")}
                          </p>
                        )}
                    </div>
                    <div className="shrink-0 text-right font-mono text-xs text-zinc-300">
                      <div className="tabular-nums">
                        {showTechnicalDetails
                          ? `${turn.latencyMs}ms`
                          : `${(turn.latencyMs / 1000).toFixed(1)}s`}
                      </div>
                      {turn.deterministicAfter && (
                        <div
                          className={
                            afterViolations === 0 && afterTraps === 0
                              ? "text-emerald-300"
                              : "text-amber-300"
                          }
                        >
                          {showTechnicalDetails
                            ? `${afterViolations}v / ${afterTraps}t`
                            : plainRemainingSummary}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {functionalRegressionCheck && (
                <div
                  className={`flex items-start gap-2 rounded border px-3 py-2 text-xs ${
                    functionalRegressionCheck.passed
                      ? "border-emerald-500/35 bg-emerald-950/20 text-emerald-200"
                      : "border-amber-500/35 bg-amber-950/20 text-amber-200"
                  }`}
                >
                  {functionalRegressionCheck.passed ? (
                    <ShieldCheck
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertTriangle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold">
                      {functionalRegressionCheck.passed
                        ? "Structural & smoke checks passed"
                        : "Structural or smoke check regressed after patch"}
                    </span>
                    {functionalRegressionCheck.evidence &&
                      functionalRegressionCheck.evidence.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {functionalRegressionCheck.evidence.map((item) => (
                            <span
                              key={item.check}
                              title={item.detail}
                              className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${
                                item.passed
                                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                                  : "border-amber-500/45 bg-amber-500/15 text-amber-100"
                              }`}
                            >
                              {item.passed ? "✓" : "!"} {item.check}
                            </span>
                          ))}
                        </div>
                      )}
                    <p className="mt-1 text-[11px] text-zinc-300/90">
                      Checks 0 JS errors, preserved controls/text, and modal opener — does not verify custom business logic.
                    </p>
                    {!functionalRegressionCheck.passed && (
                      <p className="mt-1 text-[11px] leading-relaxed text-amber-100/90">
                        {[
                          !functionalRegressionCheck.checks.runtimeErrorsClear
                            ? "new runtime errors"
                            : null,
                          !functionalRegressionCheck.checks.formCountPreserved
                            ? "missing forms"
                            : null,
                          functionalRegressionCheck.checks.inputCountPreserved === false
                            ? "missing inputs"
                            : null,
                          !functionalRegressionCheck.checks.buttonCountPreserved
                            ? "missing buttons"
                            : null,
                          functionalRegressionCheck.checks.linkCountPreserved === false
                            ? "missing links"
                            : null,
                          !functionalRegressionCheck.checks.modalCountPreserved
                            ? "missing popups"
                            : null,
                          functionalRegressionCheck.checks.modalTriggerPreserved === false
                            ? "modal opener stopped working"
                            : null,
                          !functionalRegressionCheck.checks
                            .visibleWordCountPreserved
                            ? "missing visible text"
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                  </div>
                </div>
              )}
              {repairReconciliation && (
                <div className="rounded border border-zinc-800 bg-[#111113] px-3 py-2 text-xs text-zinc-200">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
                    <span className="text-emerald-300">
                      Verified fixes: {repairReconciliation.resolvedDeterministicIssues.length}
                      {repairReconciliation.resolvedSemanticGates.length > 0
                        ? ` (+${repairReconciliation.resolvedSemanticGates.length} human check${repairReconciliation.resolvedSemanticGates.length === 1 ? "" : "s"})`
                        : ""}
                    </span>
                    <span
                      className={
                        repairReconciliation.remainingActionableBarriers.length > 0
                          ? "text-amber-300"
                          : "text-zinc-300"
                      }
                    >
                      Actionable left: {repairReconciliation.remainingActionableBarriers.length}
                    </span>
                    {repairReconciliation.advisorySuggestions.length > 0 && (
                      <span className="text-sky-300">
                        Optional suggestions: {repairReconciliation.advisorySuggestions.length}
                      </span>
                    )}
                  </div>
                </div>
              )}
              {latestTurn?.needsHumanReview &&
                latestTurn.needsHumanReview.length > 0 && (
                  <div className="rounded border border-amber-500/35 bg-amber-950/20 px-3 py-2 text-xs">
                    <p className="font-semibold text-amber-200">
                      AI-inferred wording — needs human review ({latestTurn.needsHumanReview.length})
                    </p>
                    <p className="mt-0.5 text-[11px] text-amber-100/80">
                      Separated from verified code fixes. Confirm these wording choices before shipping.
                    </p>
                    <ul className="mt-1 space-y-1 text-zinc-200">
                      {latestTurn.needsHumanReview.map((item, idx) => (
                        <li key={`${item.target}-${idx}`}>
                          <span className="font-medium text-amber-200">
                            {showTechnicalDetails
                              ? item.target
                              : formatPlainEnglishReviewTarget(item.target)}
                            :
                          </span>{" "}
                          {showTechnicalDetails
                            ? item.suggestion
                            : stripTechnicalJargon(item.suggestion)}{" "}
                          <span className="text-zinc-300">
                            (
                            {showTechnicalDetails
                              ? item.reason
                              : stripTechnicalJargon(item.reason)}
                            )
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              {latestTurn?.status === "verified" && (
                <div className="flex items-center justify-end pt-0.5">
                  <button
                    type="button"
                    onClick={() => setActiveTab("diff")}
                    className="font-mono text-xs text-emerald-300 hover:underline"
                  >
                    {pendingReviewCount > 0
                      ? "Inspect diff & items needing review →"
                      : "Inspect verified diff & certificate →"}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 4-Tab Bar */}
          <div
            role="tablist"
            aria-label="Audit workspace views"
            className="flex shrink-0 items-center overflow-x-auto border-b border-zinc-800 bg-[#111113] px-2"
          >
            {(
              [
                {
                  id: "findings",
                  label: "Audit Findings",
                  icon: ShieldAlert,
                },
                { id: "source", label: "HTML / CSS Source", icon: Code2 },
                {
                  id: "diff",
                  label: "Verified Diff & Export",
                  icon: FileDiff,
                },
                { id: "tree", label: "Accessibility Tree", icon: Trees },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "border-emerald-400 text-zinc-100"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Tab Panels */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {/* TAB 1: Audit Findings */}
            {activeTab === "findings" && (
              <div className="space-y-4">
                {auditResult && sensePatchExtraCount > 0 && (
                  <div className="flex items-center gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-200">
                    <ShieldCheck
                      className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <span>
                      Standard scanner (axe-core) caught {axeRuleCount} ·{" "}
                      {semanticResult?.configured
                        ? "SensePatch + Gemini"
                        : "SensePatch behavioral checks"}{" "}
                      caught {sensePatchExtraCount} more it missed
                    </span>
                  </div>
                )}
                {auditResult && allBarriersFixedAfterPatch && (
                  <div className="flex items-center gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-200">
                    <ShieldCheck
                      className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <span>
                      Standard scanner + SensePatch behavioral checks: 0
                      barriers remaining
                    </span>
                  </div>
                )}
                {auditResult && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-zinc-300">
                      {showTechnicalDetails
                        ? "Showing raw rule IDs, WCAG tags, and confidence scores."
                        : "Showing plain-English explanations."}
                    </span>
                    <button
                      type="button"
                      aria-pressed={showTechnicalDetails}
                      onClick={() => setShowTechnicalDetails((v) => !v)}
                      className="shrink-0 rounded-md border border-zinc-700 bg-[#18181b] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-emerald-500/50 hover:text-emerald-200"
                    >
                      {showTechnicalDetails ? "Hide Details" : "Technical Details"}
                    </button>
                  </div>
                )}
                {!auditResult ? (
                  <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-zinc-800/80 bg-[#111113] py-12 text-zinc-400">
                    <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
                    <span className="font-mono text-xs">
                      {showTechnicalDetails
                        ? "Running deterministic audit inside sandbox..."
                        : "Checking this page for barriers..."}
                    </span>
                  </div>
                ) : (
                  <>
                    {/* All-clear state */}
                    {auditResult.violations.length === 0 &&
                      auditResult.focusTraps.length === 0 &&
                      (pendingReviewCount > 0 ? (
                        <div className="flex items-start gap-3 rounded-lg border border-amber-500/35 bg-amber-950/20 p-3.5">
                          <AlertTriangle
                            className="mt-0.5 h-5 w-5 shrink-0 text-amber-300"
                            aria-hidden="true"
                          />
                          <div>
                            <h2 className="text-sm font-semibold text-amber-200">
                              Barriers fixed, {pendingReviewCount}{" "}
                              {pendingReviewCount === 1 ? "item needs" : "items need"}{" "}
                              review
                            </h2>
                            <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-200">
                              {actualPlaceholderCount > 0 &&
                              inferredReviewCount > actualPlaceholderCount
                                ? `All ${auditResult.passesCount} automated checks pass and no keyboard traps remain. Replace the placeholder text and confirm the inferred wording listed above before shipping.`
                                : actualPlaceholderCount > 0
                                ? `All ${auditResult.passesCount} automated checks pass and no keyboard traps remain. Fill in the ${actualPlaceholderCount} placeholder ${
                                    actualPlaceholderCount === 1 ? "item" : "items"
                                  } listed above before shipping.`
                                : `All ${auditResult.passesCount} automated checks pass and no keyboard traps remain. Confirm the ${
                                    inferredReviewCount || pendingReviewCount
                                  } inferred wording ${
                                    (inferredReviewCount || pendingReviewCount) === 1
                                      ? "change"
                                      : "changes"
                                  } listed above before shipping.`}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3.5">
                          <ShieldCheck
                            className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
                            aria-hidden="true"
                          />
                          <div>
                            <h2 className="text-sm font-semibold text-emerald-300">
                              {showTechnicalDetails
                                ? "0 Deterministic Barriers Remaining"
                                : "All automated checks passed"}
                            </h2>
                            <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-200">
                              All {auditResult.passesCount}{" "}
                              {showTechnicalDetails ? "active axe-core" : "automated"}{" "}
                              rules passed and no keyboard traps were detected.
                            </p>
                          </div>
                        </div>
                      ))}

                    {/* Focus Traps Section */}
                    {auditResult.focusTraps.length > 0 && (
                      <div>
                        <h2 className="mb-2 flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-amber-300">
                          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                          {showTechnicalDetails
                            ? `Keyboard & Modal Focus Issues (${auditResult.focusTraps.length})`
                            : auditResult.focusTraps.some((t) => t.isTrueKeyboardTrap)
                            ? `Keyboard Traps (${auditResult.focusTraps.length})`
                            : `Modal Dismissal Issues (${auditResult.focusTraps.length})`}
                        </h2>
                        <div className="space-y-2">
                          {auditResult.focusTraps.map(
                            (trap: FocusTrapFinding) => {
                              const plainTrap = getPlainEnglishFocusTrap(trap);
                              return (
                                <button
                                  key={trap.id}
                                  type="button"
                                  onClick={() =>
                                    handleHighlightSelector(
                                      trap.selector,
                                      showTechnicalDetails
                                        ? trap.selector
                                        : plainTrap.title
                                    )
                                  }
                                  className={`w-full rounded-lg border p-3.5 text-left transition-colors ${
                                    selectedSelector === trap.selector
                                      ? "border-amber-500/60 bg-amber-950/25"
                                      : "border-zinc-800 bg-[#111113] hover:border-amber-500/40"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-sm font-semibold text-zinc-100">
                                      {showTechnicalDetails
                                        ? trap.title
                                        : plainTrap.title}
                                    </span>
                                    <span className="rounded border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 font-mono text-xs uppercase text-amber-200">
                                      {trap.severity}
                                    </span>
                                  </div>
                                  <p className="mt-1.5 text-sm leading-relaxed text-zinc-200">
                                    {showTechnicalDetails
                                      ? trap.description
                                      : plainTrap.explanation}
                                  </p>
                                  {showTechnicalDetails && (
                                    <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-xs">
                                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                                        {trap.selector}
                                      </span>
                                      {trap.blocksEscape && (
                                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-200">
                                          blocks Escape
                                        </span>
                                      )}
                                      {trap.blocksTabEscape && (
                                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-200">
                                          blocks Tab exit
                                        </span>
                                      )}
                                      {!trap.hasFocusableClose && (
                                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                                          non-focusable close
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </button>
                              );
                            }
                          )}
                        </div>
                      </div>
                    )}

                    {/* axe-core Violations */}
                    {auditResult.violations.length > 0 && (
                      <div>
                        <h2 className="mb-2 flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-rose-300">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          {showTechnicalDetails
                            ? `axe-core Violations (${auditResult.violations.length})`
                            : `Accessibility Issues (${auditResult.violations.length})`}
                        </h2>
                        <div className="space-y-2">
                          {auditResult.violations.map((v: AxeViolationItem) => {
                            const primarySelector =
                              v.nodes[0]?.target?.[0] ?? "html";
                            const plain = getPlainEnglishViolation(v);
                            return (
                              <button
                                key={v.id}
                                type="button"
                                onClick={() =>
                                  handleHighlightSelector(
                                    primarySelector,
                                    showTechnicalDetails
                                      ? primarySelector
                                      : plain.title
                                  )
                                }
                                className={`w-full rounded-lg border p-3.5 text-left transition-colors ${
                                  selectedSelector === primarySelector
                                    ? "border-rose-500/60 bg-rose-950/20"
                                    : "border-zinc-800 bg-[#111113] hover:border-zinc-700"
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-sm font-semibold text-zinc-100">
                                        {showTechnicalDetails ? v.id : plain.title}
                                      </span>
                                      <span
                                        className={`rounded border px-2 py-0.5 font-mono text-xs uppercase ${impactBadgeClasses(
                                          v.impact
                                        )}`}
                                      >
                                        {v.impact ?? "minor"}
                                      </span>
                                    </div>
                                    <p className="mt-1.5 text-sm leading-relaxed text-zinc-200">
                                      {showTechnicalDetails ? v.help : plain.explanation}
                                    </p>
                                  </div>
                                  <span className="shrink-0 font-mono text-xs text-zinc-300 tabular-nums">
                                    {v.nodes.length}{" "}
                                    {v.nodes.length === 1 ? "place" : "places"}
                                  </span>
                                </div>
                                {showTechnicalDetails && (
                                  <>
                                    {v.nodes[0]?.failureSummary && (
                                      <p className="mt-2 line-clamp-2 font-mono text-xs leading-relaxed text-zinc-300">
                                        {v.nodes[0].failureSummary}
                                      </p>
                                    )}
                                    <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-xs">
                                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                                        {primarySelector}
                                      </span>
                                      {v.tags.slice(0, 3).map((tag) => (
                                        <span
                                          key={tag}
                                          className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-300"
                                        >
                                          {tag}
                                        </span>
                                      ))}
                                    </div>
                                  </>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Decision 2 Semantic Gates (live only) */}
                    {semanticResult && semanticResult.configured && (
                      <div>
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                          <h2 className="flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-zinc-200">
                            <Sparkles
                              className="h-3.5 w-3.5 text-emerald-400"
                              aria-hidden="true"
                            />
                            {showTechnicalDetails
                              ? `Decision 2 Semantic Gates (${semanticResult.gates.length})`
                              : `Human-Level Checks (${semanticResult.gates.length} applicable)`}
                          </h2>
                          <span className="font-mono text-xs text-zinc-300">
                            {showTechnicalDetails ? (
                              <>
                                {semanticResult.skippedGateCount &&
                                semanticResult.skippedGateCount > 0
                                  ? `${semanticResult.skippedGateCount} skipped · `
                                  : ""}
                                {`${semanticResult.mode} · ${semanticResult.latencyMs}ms · 0 out tok`}
                              </>
                            ) : semanticResult.skippedGateCount &&
                              semanticResult.skippedGateCount > 0 ? (
                              `${semanticResult.skippedGateCount} skipped`
                            ) : null}
                          </span>
                        </div>
                        <p className="mb-2.5 text-xs leading-relaxed text-zinc-300">
                          {showTechnicalDetails
                            ? "Pass threshold: ≥ 50% for yes/no checks (50–69% = borderline pass, ≥ 70% = strong pass) · ≥ 2.0/3 for rubric scores."
                            : `Checks whether wording, visual cues, and layout make sense to real people (not just code rules).${
                                pendingReviewCount > 0
                                  ? " Placeholder copy waiting for review may keep some checks flagged until filled in."
                                  : ""
                              }`}
                        </p>
                        <div className="space-y-1.5">
                          {semanticResult.gates
                            .slice()
                            .sort((a, b) => Number(a.passed) - Number(b.passed))
                            .map((gate: SemanticGateItem) => {
                              const statusBadge = getPlainEnglishGateStatus(gate);
                              return (
                                <div
                                  key={gate.id}
                                  className={`rounded-md border px-3 py-2.5 text-xs ${
                                    gate.passed
                                      ? "border-zinc-800/80 bg-[#111113]/60"
                                      : "border-amber-500/35 bg-amber-950/15"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2">
                                      {gate.passed ? (
                                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                                      ) : (
                                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                                      )}
                                      <span className="truncate text-[13px] font-medium text-zinc-100">
                                        {gate.label}
                                      </span>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5 font-mono text-xs">
                                      {showTechnicalDetails ? (
                                        <>
                                          {gate.verificationSource ===
                                            "reconciled_by_dom" && (
                                            <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-sans text-[11px] text-emerald-200">
                                              Verified by browser
                                            </span>
                                          )}
                                          <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                                            {gate.wcagCriterion}
                                          </span>
                                          <span className="tabular-nums text-zinc-200">
                                            {gate.type === "score" &&
                                            gate.score !== undefined
                                              ? `${gate.score}/3`
                                              : `${Math.round(
                                                  gate.probability * 100
                                                )}%`}
                                          </span>
                                        </>
                                      ) : (
                                        <span
                                          className={`rounded border px-2 py-0.5 font-sans text-xs font-medium ${statusBadge.className}`}
                                        >
                                          {statusBadge.label}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {!gate.passed && (gate.reason || gate.evidence) && (
                                    <>
                                      {gate.reason && (
                                        <p className="mt-1 pl-6 text-[13px] leading-relaxed text-zinc-200">
                                          {showTechnicalDetails
                                            ? gate.reason
                                            : stripTechnicalJargon(
                                                formatPlainEnglishGateReason(
                                                  gate.reason
                                                )
                                              )}
                                        </p>
                                      )}
                                      {gate.evidence &&
                                        (showTechnicalDetails ? (
                                          <p className="mt-1 break-words pl-6 font-mono text-xs leading-relaxed text-zinc-400">
                                            Evidence: {gate.evidence}
                                          </p>
                                        ) : (
                                          <p className="mt-1 pl-6 text-xs leading-relaxed text-amber-200/90">
                                            Hint:{" "}
                                            {formatPlainEnglishEvidence(
                                              gate.evidence
                                            )}
                                          </p>
                                        ))}
                                    </>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* TAB 2: HTML / CSS Source */}
            {activeTab === "source" && (
              <div className="flex h-full flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-zinc-300">
                    {showTechnicalDetails
                      ? "Editable source (400ms debounced live re-audit)"
                      : "Editable source (updates checks automatically as you type)"}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCustomHtmlInput(sourceDraft);
                        setShowCustomModal(true);
                      }}
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-700 hover:text-zinc-100"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      Paste Custom
                    </button>
                    <button
                      type="button"
                      onClick={handleResetPreset}
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-700 hover:text-zinc-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Reset Preset
                    </button>
                  </div>
                </div>
                <textarea
                  value={sourceDraft}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  spellCheck={false}
                  aria-label="Editable HTML and CSS source code"
                  className="min-h-[380px] flex-1 resize-none rounded-lg border border-zinc-800 bg-[#111113] p-3 font-mono text-xs leading-relaxed text-zinc-200 focus:border-emerald-500/50 focus:outline-none"
                />
              </div>
            )}

            {/* TAB 3: Verified Diff & Export */}
            {activeTab === "diff" && (
              <div className="flex h-full flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-zinc-300">
                      Unified Patch Diff
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-xs ${
                        diffHasChanges
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-zinc-800 text-zinc-300"
                      }`}
                    >
                      {diffHasChanges ? "modified" : "unchanged"}
                    </span>
                    <label
                      htmlFor="diff-target-path-input"
                      className="sr-only"
                    >
                      Target file path in diff
                    </label>
                    <input
                      id="diff-target-path-input"
                      type="text"
                      value={customDiffTargetPath}
                      onChange={(e) => setCustomDiffTargetPath(e.target.value)}
                      placeholder={
                        activePresetId === "custom"
                          ? "custom.html"
                          : `${activePresetId}.html`
                      }
                      aria-label="Target file path for diff patch"
                      className="w-36 rounded border border-zinc-800 bg-[#09090b] px-2 py-0.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:border-emerald-500/50 focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadDiff}
                      disabled={!diffHasChanges}
                      title={
                        diffHasChanges
                          ? "Download unified diff patch"
                          : "Compile a verified patch first to generate a diff"
                      }
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      .diff
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadHtml}
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      .html
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCertificate}
                      className="flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                    >
                      <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                      Certificate .json
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadAgentsManifest}
                      disabled={!auditResult}
                      className="flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
                    >
                      <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                      agents.json
                    </button>
                  </div>
                </div>

                <div className="min-h-[300px] flex-1 overflow-auto rounded-lg border border-zinc-800 bg-[#111113] p-3 font-mono text-xs leading-relaxed">
                  {diffHasChanges ? (
                    unifiedDiff.split("\n").map((line, i) => {
                      let colorClass = "text-zinc-300";
                      let bgClass = "";
                      if (line.startsWith("+++") || line.startsWith("---")) {
                        colorClass = "text-zinc-400";
                      } else if (line.startsWith("@@")) {
                        colorClass = "text-sky-400";
                        bgClass = "bg-sky-950/20";
                      } else if (line.startsWith("+")) {
                        colorClass = "text-emerald-300";
                        bgClass = "bg-emerald-950/30";
                      } else if (line.startsWith("-")) {
                        colorClass = "text-rose-300";
                        bgClass = "bg-rose-950/30";
                      }
                      return (
                        <div
                          key={i}
                          className={`whitespace-pre px-1.5 ${colorClass} ${bgClass}`}
                        >
                          {line || " "}
                        </div>
                      );
                    })
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-center text-zinc-400">
                      <FileDiff className="h-6 w-6 opacity-50" />
                      <p className="text-xs">
                        No patch diff yet. Run{" "}
                        <span className="text-zinc-300">
                          Compile Verified Patch
                        </span>{" "}
                        or edit the source tab to generate a unified diff.
                      </p>
                    </div>
                  )}
                </div>

                {/* Apply in your workflow */}
                <div className="shrink-0 rounded-lg border border-zinc-800 bg-[#111113] p-2.5">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-300">
                      Apply in your workflow
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSurfacesModal(true)}
                      className="flex items-center gap-1 rounded border border-zinc-700 bg-[#18181b] px-2 py-0.5 font-mono text-[11px] text-zinc-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
                    >
                      <Terminal className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                      Ext · CLI · MCP
                    </button>
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {[
                      {
                        key: "diff-git-apply",
                        command: `git apply ${diffDownloadFilename}`,
                      },
                      {
                        key: "diff-cli-audit",
                        command:
                          "node cli/sensepatch.mjs audit index.html --fail-on-error",
                      },
                    ].map(({ key, command }) => (
                      <div
                        key={key}
                        className="flex min-w-0 items-center justify-between gap-2 rounded border border-zinc-800 bg-[#09090b] px-2 py-1"
                      >
                        <code className="min-w-0 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-emerald-300">
                          {command}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopySurface(key, command)}
                          aria-label={`Copy command: ${command}`}
                          className="flex shrink-0 items-center gap-1 rounded border border-zinc-700 bg-[#18181b] px-1.5 py-0.5 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800"
                        >
                          {copiedSurfaceKey === key ? (
                            <>
                              <Check
                                className="h-3 w-3 text-emerald-400"
                                aria-hidden="true"
                              />
                              Copied
                            </>
                          ) : (
                            <>
                              <Clipboard
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: Compact A11y Tree */}
            {activeTab === "tree" && (
              <div className="flex h-full flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal
                      className="h-3.5 w-3.5 text-zinc-400"
                      aria-hidden="true"
                    />
                    <span className="font-mono text-xs text-zinc-200">
                      Serialized Accessibility Tree
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-xs tabular-nums ${
                        (auditResult?.estimatedA11yTokens ?? 0) <= 270
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      ~{auditResult?.estimatedA11yTokens ?? 0} / 270 tok
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyTree}
                    disabled={!auditResult?.compactA11yTree}
                    className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-50"
                  >
                    {copiedTree ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Clipboard className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="min-h-[300px] flex-1 overflow-auto rounded-lg border border-zinc-800 bg-[#111113] p-3 font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap">
                  {auditResult?.compactA11yTree ||
                    (showTechnicalDetails
                      ? "Waiting for deterministic audit to serialize compact tree..."
                      : "Waiting for page scan to build the accessibility tree...")}
                </pre>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Integrations Modal (Extension · CLI · MCP) */}
      {showSurfacesModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="surfaces-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowSurfacesModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#111113] shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <div>
                <h2
                  id="surfaces-modal-title"
                  className="text-sm font-semibold text-zinc-100"
                >
                  Use SensePatch Everywhere
                </h2>
                <p className="mt-0.5 text-xs text-zinc-300">
                  4 surfaces powered by one live Cloudflare Worker (Gemini Decision 2 + Gemini 4 Hydrogen + 3.8 Flash Lite TTS).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSurfacesModal(false)}
                aria-label="Close integrations modal"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 p-4 sm:grid-cols-2">
              <div className="rounded-lg border border-emerald-500/30 bg-[#09090b] p-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-semibold text-emerald-300">
                    1. Web Studio
                  </span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-xs text-emerald-300">
                    LIVE
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-300">
                  You are here. Zero-login sandboxed preview, 4 sensory lenses, live Gemini TTS, and Turn 1–3 verified patching.
                </p>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-[#09090b] p-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-100">
                    2. Chrome Extension (MV3)
                  </span>
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-200">
                    extension/
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-300">
                  Audit any real JS SPA or authenticated tab. Load unpacked from <code className="font-mono text-zinc-100">chrome://extensions</code>.
                </p>
                <a
                  href="https://github.com/arunjagadishsd/sensepatch/tree/main/extension"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-xs font-medium text-emerald-300 underline underline-offset-2 hover:text-emerald-200"
                >
                  Open extension folder on GitHub
                </a>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-[#09090b] p-3 sm:col-span-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-100">
                    3. CLI &amp; GitHub Action
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopySurface(
                        "cli",
                        "node cli/sensepatch.mjs audit index.html --fail-on-error"
                      )
                    }
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-[#18181b] px-2 py-0.5 font-mono text-xs text-zinc-200 hover:bg-zinc-800"
                  >
                    {copiedSurfaceKey === "cli" ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Clipboard className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-xs text-emerald-300">
                  node cli/sensepatch.mjs audit index.html --fail-on-error
                </pre>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-[#09090b] p-3 sm:col-span-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-100">
                    4. Universal MCP Server &amp; Skill (Antigravity, Claude, Cursor, Codex, Windsurf)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopySurface(
                        "mcp",
                        JSON.stringify(
                          {
                            mcpServers: {
                              sensepatch: {
                                command: "node",
                                args: ["/ABSOLUTE/PATH/TO/sensepatch/mcp/server.mjs"],
                                env: {
                                  SENSEPATCH_API_URL:
                                    "https://sensepatch.arunjagadishsd-843.workers.dev",
                                },
                              },
                            },
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-[#18181b] px-2 py-0.5 font-mono text-xs text-zinc-200 hover:bg-zinc-800"
                  >
                    {copiedSurfaceKey === "mcp" ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied JSON
                      </>
                    ) : (
                      <>
                        <Clipboard className="h-3.5 w-3.5" />
                        Copy MCP JSON
                      </>
                    )}
                  </button>
                </div>
                <p className="mb-2 text-xs text-zinc-300">
                  Install skill: <code className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-100">npx skills add arunjagadishsd/sensepatch</code>
                </p>
                <pre className="overflow-x-auto rounded border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-xs text-zinc-200">{`{
  "mcpServers": {
    "sensepatch": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/sensepatch/mcp/server.mjs"],
      "env": { "SENSEPATCH_API_URL": "https://sensepatch.arunjagadishsd-843.workers.dev" }
    }
  }
}`}</pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {showCustomModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-html-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowCustomModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#111113] shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <h2
                id="custom-html-modal-title"
                className="text-sm font-semibold text-zinc-100"
              >
                Paste Custom HTML
              </h2>
              <button
                type="button"
                onClick={() => setShowCustomModal(false)}
                aria-label="Close Paste Custom HTML modal"
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <label
                htmlFor="custom-html-textarea"
                className="mb-2 block text-xs text-zinc-400"
              >
                {showTechnicalDetails
                  ? "Paste a full HTML document or snippet. SensePatch audits it inside a sandboxed iframe using local axe-core and focus-trap probing."
                  : "Paste a full HTML page or snippet. SensePatch checks it safely in an isolated preview for code issues, contrast, and keyboard traps."}
              </label>
              <textarea
                id="custom-html-textarea"
                value={customHtmlInput}
                onChange={(e) => setCustomHtmlInput(e.target.value)}
                placeholder="<html><body><button><svg>...</svg></button></body></html>"
                spellCheck={false}
                className="h-64 w-full resize-none rounded-lg border border-zinc-800 bg-[#09090b] p-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-400 focus:border-emerald-500/50 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-zinc-800 bg-[#09090b] px-4 py-3">
              <button
                type="button"
                onClick={() => setShowCustomModal(false)}
                className="rounded-md border border-zinc-700 bg-[#18181b] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyCustomHtml}
                disabled={!customHtmlInput.trim()}
                className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                Audit Custom HTML
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
