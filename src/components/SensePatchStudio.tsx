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
  Play,
  RefreshCw,
  RotateCcw,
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
  FocusNodeItem,
  FocusTrapFinding,
  HealthResponse,
  PatchCompileTurn,
  PresetId,
  ScreenReaderTtsResponse,
  SemanticGateItem,
  SemanticGateResult,
  TelemetryInfo,
  VisionLensMode,
} from "@/types/audit";
import {
  DEFAULT_PRESET_ID,
  PRESETS,
  getPresetById,
} from "@/lib/presets";
import { buildSandboxedSrcdoc } from "@/lib/iframe-harness";

type RightTabId = "findings" | "source" | "diff" | "tree";

interface FocusStepPayload {
  index: number;
  total: number;
  node: FocusNodeItem | null;
}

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
    "Blind + Keyboard mode: navigates strictly with Tab while reading aloud what a screen reader actually announces.",
  deuteranopia:
    "Deuteranopia (red-green color blindness): status cues that rely only on color become hard to tell apart.",
  "low-vision":
    "Low Vision mode: simulates blurred acuity and lower contrast — faint gray text disappears.",
};

function getPlainEnglishViolation(v: AxeViolationItem): {
  title: string;
  explanation: string;
} {
  const map: Record<string, { title: string; explanation: string }> = {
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
        "Without a language tag (like lang=\"en\"), screen readers may pronounce words using the wrong accent and rules.",
    },
    label: {
      title: "Form field has no clear label",
      explanation:
        "Placeholder text disappears as soon as you type. Add a real label so assistive tools announce what to enter.",
    },
    "image-alt": {
      title: "Image has no useful description",
      explanation:
        "People who cannot see the page rely on alt text to understand what informative images show.",
    },
    "document-title": {
      title: "Page tab title is missing",
      explanation:
        "Screen readers announce the page title first so users know which tab or page they landed on.",
    },
    "landmark-one-main": {
      title: "Main content area is not marked",
      explanation:
        "Wrapping primary content in a <main> tag lets keyboard and screen-reader users jump straight past repeated headers.",
    },
    "page-has-heading-one": {
      title: "Page has no main heading",
      explanation:
        "Adding one clear <h1> heading gives screen-reader users an instant summary of what the page is about.",
    },
    region: {
      title: "Some content sits outside page landmarks",
      explanation:
        "Grouping content inside <header>, <main>, or <footer> helps users skip between sections quickly.",
    },
    "link-name": {
      title: "Link has no descriptive name",
      explanation:
        "Screen-reader users often browse a list of links alone, so vague or empty links give no clue where they go.",
    },
  };
  return (
    map[v.id] ?? {
      title: v.help || v.id,
      explanation:
        v.description ||
        "This element creates a barrier for assistive technologies or keyboard users.",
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

  // Audit & compiler state
  const [auditResult, setAuditResult] =
    useState<DeterministicAuditResult | null>(null);
  const [semanticResult, setSemanticResult] =
    useState<SemanticGateResult | null>(null);
  const [isAuditingSemantic, setIsAuditingSemantic] = useState<boolean>(false);
  const [patchTurns, setPatchTurns] = useState<PatchCompileTurn[]>([]);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [compileStatusMessage, setCompileStatusMessage] = useState<
    string | null
  >(null);

  // Experience Barrier / Focus walk state
  const [isExperiencing, setIsExperiencing] = useState<boolean>(false);
  const [focusStep, setFocusStep] = useState<FocusStepPayload | null>(null);
  const [ttsStatus, setTtsStatus] = useState<
    "idle" | "gemini" | "web-speech" | "error"
  >("idle");
  const [lastTtsModel, setLastTtsModel] = useState<string | null>(null);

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
  const debounceTimerRef = useRef<number | null>(null);
  const pendingAuditResolverRef = useRef<
    ((result: DeterministicAuditResult) => void) | null
  >(null);
  const lastSemanticHashRef = useRef<string>("");
  const currentHtmlRef = useRef<string>(currentHtml);
  const activePresetIdRef = useRef<PresetId>(activePresetId);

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

  const diffHasChanges = originalHtml !== currentHtml;

  // Unified diff between originalHtml and currentHtml (skip calling diff during unchanged initial prerender)
  const unifiedDiff = useMemo(() => {
    if (!diffHasChanges) return "";
    const label =
      activePresetId === "custom" ? "custom.html" : `${activePresetId}.html`;
    return createTwoFilesPatch(
      `a/${label}`,
      `b/${label}`,
      originalHtml,
      currentHtml,
      "original",
      "patched"
    );
  }, [activePresetId, diffHasChanges, originalHtml, currentHtml]);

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
          }),
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = (await res.json()) as SemanticGateResult;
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
        setSemanticResult(null);
        return null;
      } finally {
        setIsAuditingSemantic(false);
      }
    },
    [apiConfigured, audioMuted]
  );

  // Speak a screen-reader announcement via /api/screen-reader-tts with instant Web Speech fallback
  const speakAnnouncement = useCallback(
    async (text: string) => {
      if (!text.trim() || audioMuted) return;
      if (apiConfigured === false) {
        setTtsStatus("web-speech");
        speakWithWebSpeech(text);
        return;
      }

      try {
        const res = await fetch("/api/screen-reader-tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        if (!res.ok) {
          setTtsStatus("web-speech");
          speakWithWebSpeech(text);
          return;
        }
        const data = (await res.json()) as ScreenReaderTtsResponse;
        if (data.audioBase64 && data.mimeType) {
          setTtsStatus("gemini");
          setLastTtsModel(data.model ?? "gemini-3.8-flash-tts");
          setTelemetry((prev) => ({
            ...prev,
            ttsModel: data.model ?? "gemini-3.8-flash-tts",
          }));
          const played = await playBase64Audio(
            data.audioBase64,
            data.mimeType,
            audioRef
          );
          if (!played) {
            setTtsStatus("web-speech");
            speakWithWebSpeech(text);
          }
        } else {
          setTtsStatus("web-speech");
          speakWithWebSpeech(text);
        }
      } catch {
        setTtsStatus("web-speech");
        speakWithWebSpeech(text);
      }
    },
    [apiConfigured, audioMuted]
  );

  // Post messages to sandboxed iframe safely
  const postToIframe = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(message, "*");
  }, []);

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
        } else if (apiConfigured) {
          void runSemanticAudit(result, currentHtmlRef.current);
        }

        // Re-apply active vision lens after iframe reload
        if (visionLens !== "default") {
          postToIframe({ type: "SET_VISION_FILTER", mode: visionLens });
        }
      } else if (data.type === "FOCUS_STEP" && data.payload) {
        const step = data.payload as FocusStepPayload;
        setFocusStep(step);
        if (step.node) {
          const flags: string[] = [];
          if (step.node.isNameless) flags.push("NAMELESS");
          if (step.node.isAmbiguousLink) flags.push("AMBIGUOUS");
          const spoken = `${step.node.announcement}${
            flags.length > 0 ? `. Warning: ${flags.join(", ")}` : ""
          }`;
          void speakAnnouncement(spoken);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [apiConfigured, postToIframe, runSemanticAudit, speakAnnouncement, visionLens]);

  // Apply vision filter whenever user switches lens; auto-start narration in Blind + Keyboard
  const handleSelectLens = (mode: VisionLensMode) => {
    setVisionLens(mode);
    postToIframe({ type: "SET_VISION_FILTER", mode });
    if (mode === "blind-keyboard" && !isExperiencing && axeStatus === "ready") {
      setIsExperiencing(true);
      postToIframe({ type: "WALK_FOCUS", index: 0 });
    } else if (mode === "default" && isExperiencing) {
      setIsExperiencing(false);
      setFocusStep(null);
      setSelectedSelector(null);
      postToIframe({ type: "CLEAR_HIGHLIGHT" });
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    }
  };

  // Switch between built-in presets
  const handleSelectPreset = (presetId: Exclude<PresetId, "custom">) => {
    const preset = getPresetById(presetId);
    if (!preset) return;
    setActivePresetId(presetId);
    setOriginalHtml(preset.html);
    setCurrentHtml(preset.html);
    setSourceDraft(preset.html);
    setPatchTurns([]);
    setSemanticResult(null);
    setCompileStatusMessage(null);
    setFocusStep(null);
    setIsExperiencing(false);
    setSelectedSelector(null);
    lastSemanticHashRef.current = "";
    setVisionLens("default");
  };

  const handleResetPreset = () => {
    if (activePresetId === "custom") {
      setCurrentHtml(originalHtml);
      setSourceDraft(originalHtml);
      setPatchTurns([]);
      setCompileStatusMessage(null);
      lastSemanticHashRef.current = "";
      return;
    }
    handleSelectPreset(activePresetId);
  };

  const handleApplyCustomHtml = () => {
    const trimmed = customHtmlInput.trim();
    if (!trimmed) return;
    setActivePresetId("custom");
    setOriginalHtml(trimmed);
    setCurrentHtml(trimmed);
    setSourceDraft(trimmed);
    setPatchTurns([]);
    setSemanticResult(null);
    setCompileStatusMessage(null);
    setFocusStep(null);
    setIsExperiencing(false);
    setSelectedSelector(null);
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

  // Highlight a finding's DOM element inside the sandboxed iframe
  const handleHighlightSelector = (selector: string) => {
    setSelectedSelector(selector);
    postToIframe({ type: "HIGHLIGHT_SELECTOR", selector });
  };

  // Experience Barrier (keyboard focus walk + screen-reader TTS)
  const handleExperienceBarrier = () => {
    if (!isExperiencing) {
      setIsExperiencing(true);
      setVisionLens("blind-keyboard");
      postToIframe({ type: "SET_VISION_FILTER", mode: "blind-keyboard" });
      postToIframe({ type: "WALK_FOCUS", index: 0 });
    } else {
      const nextIdx = focusStep ? focusStep.index + 1 : 0;
      const wrapped =
        focusStep && focusStep.total > 0 ? nextIdx % focusStep.total : 0;
      postToIframe({ type: "WALK_FOCUS", index: wrapped });
    }
  };

  const handleStopExperience = () => {
    setIsExperiencing(false);
    setFocusStep(null);
    setSelectedSelector(null);
    setVisionLens("default");
    postToIframe({ type: "SET_VISION_FILTER", mode: "default" });
    postToIframe({ type: "CLEAR_HIGHLIGHT" });
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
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

    setIsCompiling(true);
    setPatchTurns([]);
    setLastPatchOutputTokens(null);
    setCompileElapsedSec(0);
    setCompileStatusMessage("Step 1 · Patching structure & labels...");
    const compileTimerStart = Date.now();
    const elapsedInterval = window.setInterval(() => {
      setCompileElapsedSec((Date.now() - compileTimerStart) / 1000);
    }, 200);

    let workingHtml = currentHtml;
    let workingAudit: DeterministicAuditResult = auditResult;
    let workingSemantic: SemanticGateResult | null = semanticResult;
    let previousInteractionId: string | undefined;
    let failureReport: string | undefined;
    const collectedTurns: PatchCompileTurn[] = [];

    try {
      for (let turn = 1; turn <= 3; turn += 1) {
        const semanticGateIds = workingSemantic?.failingGateIds ?? [];
        const failingSemanticDetails = (workingSemantic?.gates ?? [])
          .filter((g) => !g.passed)
          .map((g) => ({ id: g.id, label: g.label, reason: g.reason }));

        setCompileStatusMessage(
          turn === 1
            ? "Step 1 · Fast structural patch (keeping original copy)..."
            : `Step ${turn} · Fixing remaining browser-caught issue...`
        );

        const res = await fetch("/api/compile-patch", {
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

        if (!res.ok) {
          throw new Error(`Compile API returned HTTP ${res.status}`);
        }

        const turnData = (await res.json()) as PatchCompileTurn;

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
        workingHtml = turnData.patchedHtml;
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
        const remainingIssues = [
          ...nextAudit.violations.map((v) => `${v.id} (${v.nodes.length} node)`),
          ...nextAudit.focusTraps.map((t) => `focus-trap: ${t.title}`),
        ];

        turnData.deterministicAfter = {
          violationCount: nextAudit.violations.length,
          focusTrapCount: nextAudit.focusTraps.length,
          passesCount: nextAudit.passesCount,
          remainingIssues,
        };

        if (remainingIssues.length === 0) {
          let nextSemantic: SemanticGateResult | null = null;
          if (apiConfigured) {
            lastSemanticHashRef.current = "";
            nextSemantic = await runSemanticAudit(nextAudit, workingHtml);
            if (nextSemantic) {
              workingSemantic = nextSemantic;
            }
          }

          const semanticFailCount =
            nextSemantic && nextSemantic.configured
              ? nextSemantic.failingGateIds.length
              : 0;

          turnData.status = "verified";
          collectedTurns.push(turnData);
          setPatchTurns([...collectedTurns]);
          setCompileStatusMessage(
            nextSemantic && nextSemantic.configured
              ? `Verified in ${turn} turn${turn > 1 ? "s" : ""} — 0 axe violations, 0 focus traps, ${semanticFailCount} human-level note${semanticFailCount === 1 ? "" : "s"}.`
              : `Verified in ${turn} turn${turn > 1 ? "s" : ""} — 0 axe violations, 0 focus traps.`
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
      window.clearInterval(elapsedInterval);
      pendingAuditResolverRef.current = null;
      setIsCompiling(false);
    }
  };

  // Export handlers
  const handleDownloadDiff = () => {
    const slug = activePresetId === "custom" ? "custom" : activePresetId;
    downloadTextFile(`sensepatch-${slug}.diff`, unifiedDiff, "text/plain");
  };

  const handleDownloadHtml = () => {
    const slug = activePresetId === "custom" ? "custom" : activePresetId;
    downloadTextFile(
      `sensepatch-${slug}-patched.html`,
      currentHtml,
      "text/html"
    );
  };

  const handleDownloadCertificate = () => {
    const slug = activePresetId === "custom" ? "custom" : activePresetId;
    const certificate = {
      tool: "SensePatch Live Accessibility Compiler",
      standard: "WCAG 2.2 AA / ADA Title II",
      generatedAt: new Date().toISOString(),
      presetId: activePresetId,
      deterministicAudit: auditResult
        ? {
            durationMs: auditResult.durationMs,
            violationsCount: auditResult.violations.length,
            focusTrapsCount: auditResult.focusTraps.length,
            passesCount: auditResult.passesCount,
            htmlLangMissing: auditResult.htmlLangMissing,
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
      semanticAudit: semanticResult
        ? {
            configured: semanticResult.configured,
            model: semanticResult.model,
            mode: semanticResult.mode,
            outputTokens: semanticResult.outputTokens,
            cacheHit: semanticResult.cacheHit,
            failingGateIds: semanticResult.failingGateIds,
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
  const failingGatesCount = semanticResult?.configured
    ? semanticResult.failingGateIds.length
    : null;
  const passesCount = auditResult?.passesCount ?? 0;
  const latestTurn = patchTurns[patchTurns.length - 1];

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
            <h1 className="truncate text-sm font-semibold tracking-tight text-zinc-100">
              SensePatch
            </h1>
            <p className="truncate font-mono text-[10px] uppercase tracking-wider text-zinc-400">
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
        <div className="relative flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSurfacesModal(true)}
            aria-label="Open Extension, CLI, and MCP integrations"
            className="hidden items-center gap-1.5 rounded-full border border-zinc-800 bg-[#18181b] px-2.5 py-1 font-mono text-[11px] text-zinc-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 sm:flex"
          >
            <Terminal className="h-3 w-3 text-emerald-400" aria-hidden="true" />
            <span>Ext · CLI · MCP</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTelemetryPopover((v) => !v)}
            aria-expanded={showTelemetryPopover}
            aria-label="Runtime telemetry details"
            className="flex items-center gap-2 rounded-full border border-zinc-800 bg-[#18181b] px-3 py-1 font-mono text-[11px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
          >
            {apiConfigured === null ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                <span>Checking API</span>
              </>
            ) : !apiConfigured ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                <span className="text-amber-300">
                  Local Mode (no API key)
                </span>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="tabular-nums">
                  {telemetry.auditMs !== null
                    ? `${Math.round(telemetry.auditMs)}ms`
                    : "—ms"}
                </span>
                {telemetry.decisionOutputTokens !== null && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    Decision 2: {telemetry.decisionOutputTokens} out tok
                  </span>
                )}
                {lastPatchOutputTokens !== null && (
                  <span className="hidden rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-200 xl:inline">
                    Patch: {lastPatchOutputTokens} tok
                  </span>
                )}
                {telemetry.cacheHit && (
                  <span className="hidden rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300 sm:inline">
                    cache hit
                  </span>
                )}
                {telemetry.fallbackTier && (
                  <span className="hidden rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300 lg:inline">
                    {telemetry.fallbackTier}
                  </span>
                )}
              </>
            )}
          </button>

          {showTelemetryPopover && (
            <div
              role="region"
              aria-label="Runtime telemetry breakdown"
              className="absolute right-0 top-10 z-50 w-72 rounded-lg border border-zinc-800 bg-[#111113] p-3 text-xs shadow-2xl"
            >
              <div className="mb-2 flex items-center justify-between border-b border-zinc-800 pb-2">
                <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                  Runtime Telemetry
                </span>
                <button
                  type="button"
                  onClick={() => setShowTelemetryPopover(false)}
                  aria-label="Close telemetry details"
                  className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <dl className="space-y-1.5 font-mono text-[11px]">
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Mode</dt>
                  <dd className="text-zinc-200">
                    {apiConfigured ? telemetry.decisionMode : "local-only"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Audit Latency</dt>
                  <dd className="tabular-nums text-zinc-200">
                    {telemetry.auditMs !== null
                      ? `${Math.round(telemetry.auditMs)} ms`
                      : "pending"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Decision Model</dt>
                  <dd className="text-zinc-200">
                    {telemetry.decisionModel ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Decision Output Tok</dt>
                  <dd className="tabular-nums text-emerald-300">
                    {telemetry.decisionOutputTokens ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Patch Model</dt>
                  <dd className="text-zinc-200">
                    {telemetry.activePatchModel ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">TTS Engine</dt>
                  <dd className="text-zinc-200">
                    {lastTtsModel ??
                      (ttsStatus === "web-speech" ? "web-speech" : "—")}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Cache</dt>
                  <dd className="text-zinc-200">
                    {telemetry.cacheHit ? "hit" : "miss"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Fallback Tier</dt>
                  <dd className="text-zinc-200">
                    {telemetry.fallbackTier ?? "none"}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </header>

      {/* Plain-English Value Banner */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-[#0d0d10] px-4 py-1.5 text-xs text-zinc-200">
        <p>
          <span className="font-semibold text-emerald-300">SensePatch:</span>{" "}
          See and hear how disabled users experience this page, then fix every
          barrier in one click.
        </p>
        <span className="hidden font-mono text-[11px] text-zinc-400 md:inline">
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
                    title={lens.label}
                    aria-pressed={active}
                    className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    <span className="hidden xl:inline">{lens.label}</span>
                    <span className="xl:hidden">{lens.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Experience Barrier hero controls */}
            <div className="flex items-center gap-1.5">
              {!isExperiencing ? (
                <button
                  type="button"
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
                    onClick={handleExperienceBarrier}
                    className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25"
                  >
                    <StepForward className="h-3 w-3" aria-hidden="true" />
                    Next Focus
                  </button>
                  <button
                    type="button"
                    onClick={handleStopExperience}
                    aria-label="Stop Experience Barrier mode"
                    className="flex items-center gap-1 rounded-md border border-zinc-700 bg-[#18181b] px-2 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                  >
                    <Square className="h-3 w-3" aria-hidden="true" />
                    Stop
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Active vision lens explanation */}
          {LENS_CAPTIONS[visionLens] && (
            <div className="shrink-0 border-b border-zinc-800 bg-zinc-900/90 px-3 py-1.5 text-xs text-zinc-200">
              {LENS_CAPTIONS[visionLens]}
            </div>
          )}

          {/* Live screen-reader announcement banner */}
          {focusStep && focusStep.node && (
            <div
              role="status"
              aria-live="polite"
              className="flex shrink-0 items-center justify-between gap-3 border-b border-emerald-500/25 bg-emerald-950/30 px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Volume2
                  className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                  aria-hidden="true"
                />
                <span className="truncate font-mono text-zinc-100">
                  {focusStep.node.announcement}
                </span>
                {focusStep.node.isNameless && (
                  <span className="shrink-0 rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-300">
                    NAMELESS
                  </span>
                )}
                {focusStep.node.isAmbiguousLink && (
                  <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                    AMBIGUOUS
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-zinc-200">
                <span className="tabular-nums">
                  {focusStep.index + 1}/{focusStep.total}
                </span>
                <button
                  type="button"
                  aria-pressed={!audioMuted}
                  onClick={() => {
                    const nextMuted = !audioMuted;
                    setAudioMuted(nextMuted);
                    if (nextMuted) {
                      if (audioRef.current) {
                        audioRef.current.pause();
                        audioRef.current = null;
                      }
                      if (typeof window !== "undefined" && "speechSynthesis" in window) {
                        window.speechSynthesis.cancel();
                      }
                    } else if (focusStep?.node?.announcement) {
                      void speakAnnouncement(focusStep.node.announcement);
                    }
                  }}
                  className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    audioMuted
                      ? "border-zinc-600 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                      : "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                  }`}
                >
                  {audioMuted ? (
                    <>
                      <VolumeX className="h-3 w-3" aria-hidden="true" />
                      Voice off
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3 w-3" aria-hidden="true" />
                      {ttsStatus === "gemini" ? "Gemini TTS" : "Web Speech"}
                    </>
                  )}
                </button>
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
                <div className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                  <Lock className="h-2.5 w-2.5 text-zinc-500" aria-hidden="true" />
                  <span>
                    sandbox://
                    {activePresetId === "custom"
                      ? "custom-document"
                      : activePresetId}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[10px]">
                  {axeStatus === "loading" && (
                    <span className="flex items-center gap-1 text-amber-300">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      loading axe
                    </span>
                  )}
                  {axeStatus === "ready" && (
                    <span className="text-emerald-400">axe ready</span>
                  )}
                  {axeStatus === "error" && (
                    <span className="text-rose-400">axe error</span>
                  )}
                </div>
              </div>

              {axeStatus === "loading" ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[#111113] text-zinc-400">
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
                  <span className="font-mono text-xs">
                    Loading local /axe.min.js engine...
                  </span>
                </div>
              ) : axeStatus === "error" ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[#111113] p-6 text-center text-rose-300">
                  <ShieldAlert className="h-6 w-6" />
                  <p className="text-sm font-medium">
                    Failed to load local /axe.min.js
                  </p>
                  <p className="max-w-xs text-xs text-zinc-400">
                    Ensure axe.min.js is present in public/ and reload the
                    studio.
                  </p>
                </div>
              ) : (
                <iframe
                  ref={iframeRef}
                  sandbox="allow-scripts"
                  srcDoc={srcdoc}
                  title="SensePatch Live Preview"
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
              <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                Violations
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
              <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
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
              <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                Semantic
              </p>
              <p className="mt-0.5 flex items-baseline gap-1 font-mono text-lg font-semibold tabular-nums text-zinc-200">
                {isAuditingSemantic ? (
                  <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                ) : failingGatesCount !== null ? (
                  <span
                    className={
                      failingGatesCount > 0
                        ? "text-amber-400"
                        : "text-emerald-400"
                    }
                  >
                    {failingGatesCount}
                  </span>
                ) : (
                  <span className="text-zinc-500">—</span>
                )}
                {failingGatesCount !== null && !isAuditingSemantic && (
                  <span className="text-[10px] font-normal text-zinc-500">
                    fail
                  </span>
                )}
              </p>
            </div>
            <div className="px-3 py-2.5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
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
                No <code className="font-mono text-[11px]">GEMINI_API_KEY</code>{" "}
                configured on the server. Deterministic{" "}
                <span className="font-medium">axe-core</span> auditing, modal
                focus-trap probing, and Web Speech barrier playback remain 100%
                live.
              </p>
            </div>
          )}

          {/* Primary Action Bar: Compile Verified Patch */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 bg-[#111113]/60 px-3 py-2">
            <div className="min-w-0">
              {compileStatusMessage ? (
                <p className="truncate font-mono text-[11px] text-zinc-300">
                  {compileStatusMessage}
                </p>
              ) : (
                <p className="truncate text-xs text-zinc-400">
                  {violationsCount === 0 && focusTrapsCount === 0 && auditResult
                    ? "No deterministic barriers detected in current document."
                    : "Closed-loop Turn 1–3 compiler with live iframe re-audit."}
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
                disabled={isCompiling || !auditResult}
                className="flex items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {isCompiling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isCompiling
                  ? `Patching (${compileElapsedSec.toFixed(1)}s)`
                  : "2. Compile Verified Patch"}
              </button>
            </div>
          </div>

          {/* Live Compiler Turn Trace */}
          {patchTurns.length > 0 && (
            <div className="shrink-0 space-y-1.5 border-b border-zinc-800 bg-[#0c0c0e] px-3 py-2">
              {patchTurns.map((turn) => (
                <div
                  key={`${turn.turn}-${turn.interactionId ?? turn.model}`}
                  className="flex items-start justify-between gap-3 rounded border border-zinc-800/80 bg-[#111113] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-zinc-200">
                        Turn {turn.turn}
                      </span>
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        {turn.model}
                      </span>
                      {turn.fallbackTier && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                          fallback: {turn.fallbackTier}
                        </span>
                      )}
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                          turn.status === "verified"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : turn.status === "needs_repair"
                            ? "bg-amber-500/15 text-amber-300"
                            : turn.status === "unconfigured"
                            ? "bg-zinc-800 text-zinc-400"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {turn.status}
                      </span>
                    </div>
                    <p className="mt-0.5 text-zinc-300">
                      {turn.status === "needs_repair" ? (
                        <>
                          <span className="font-medium text-zinc-400">
                            Model claimed:{" "}
                          </span>
                          {turn.summary}
                        </>
                      ) : (
                        turn.summary
                      )}
                    </p>
                    {turn.status === "needs_repair" &&
                      turn.deterministicAfter?.remainingIssues &&
                      turn.deterministicAfter.remainingIssues.length > 0 && (
                        <p className="mt-1 text-[11px] font-medium text-amber-300">
                          Browser re-audit still found:{" "}
                          {turn.deterministicAfter.remainingIssues.join(", ")}
                        </p>
                      )}
                  </div>
                  <div className="shrink-0 text-right font-mono text-[10px] text-zinc-500">
                    <div className="tabular-nums">{turn.latencyMs}ms</div>
                    {turn.deterministicAfter && (
                      <div
                        className={
                          turn.deterministicAfter.violationCount === 0 &&
                          turn.deterministicAfter.focusTrapCount === 0
                            ? "text-emerald-400"
                            : "text-amber-400"
                        }
                      >
                        {turn.deterministicAfter.violationCount}v /{" "}
                        {turn.deterministicAfter.focusTrapCount}t
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {latestTurn?.needsHumanReview &&
                latestTurn.needsHumanReview.length > 0 && (
                  <div className="rounded border border-amber-500/35 bg-amber-950/20 px-2.5 py-2 text-[11px]">
                    <p className="font-semibold text-amber-300">
                      Needs human review ({latestTurn.needsHumanReview.length})
                    </p>
                    <ul className="mt-1 space-y-1 text-zinc-200">
                      {latestTurn.needsHumanReview.map((item, idx) => (
                        <li key={`${item.target}-${idx}`}>
                          <span className="font-mono text-amber-200">
                            {item.target}:
                          </span>{" "}
                          {item.suggestion}{" "}
                          <span className="text-zinc-400">({item.reason})</span>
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
                    className="font-mono text-[10px] text-emerald-400 hover:underline"
                  >
                    Inspect verified diff &amp; certificate →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 4-Tab Bar */}
          <div
            role="tablist"
            aria-label="Audit workspace views"
            className="flex shrink-0 items-center border-b border-zinc-800 bg-[#111113] px-2"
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
                { id: "tree", label: "Compact A11y Tree", icon: Trees },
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
                  className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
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
                      Running deterministic audit inside sandbox...
                    </span>
                  </div>
                ) : (
                  <>
                    {/* All-clear state */}
                    {auditResult.violations.length === 0 &&
                      auditResult.focusTraps.length === 0 && (
                        <div className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3.5">
                          <ShieldCheck
                            className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
                            aria-hidden="true"
                          />
                          <div>
                            <h2 className="text-sm font-semibold text-emerald-300">
                              0 Deterministic Barriers Remaining
                            </h2>
                            <p className="mt-0.5 text-xs text-zinc-400">
                              All {auditResult.passesCount} active axe-core
                              rules passed and no modal keyboard focus traps
                              were detected.
                            </p>
                          </div>
                        </div>
                      )}

                    {/* Focus Traps Section */}
                    {auditResult.focusTraps.length > 0 && (
                      <div>
                        <h2 className="mb-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-amber-400">
                          <Zap className="h-3 w-3" aria-hidden="true" />
                          Modal Focus Traps ({auditResult.focusTraps.length})
                        </h2>
                        <div className="space-y-2">
                          {auditResult.focusTraps.map(
                            (trap: FocusTrapFinding) => (
                              <button
                                key={trap.id}
                                type="button"
                                onClick={() =>
                                  handleHighlightSelector(trap.selector)
                                }
                                className={`w-full rounded-lg border p-3 text-left transition-colors ${
                                  selectedSelector === trap.selector
                                    ? "border-amber-500/60 bg-amber-950/25"
                                    : "border-zinc-800 bg-[#111113] hover:border-amber-500/40"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-zinc-100">
                                    {trap.title}
                                  </span>
                                  <span className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-amber-300">
                                    {trap.severity}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                                  {trap.description}
                                </p>
                                <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                                  <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-400">
                                    {trap.selector}
                                  </span>
                                  {trap.blocksEscape && (
                                    <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                                      blocks Escape
                                    </span>
                                  )}
                                  {trap.blocksTabEscape && (
                                    <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                                      blocks Tab exit
                                    </span>
                                  )}
                                  {!trap.hasFocusableClose && (
                                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                                      non-focusable close
                                    </span>
                                  )}
                                </div>
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {/* axe-core Violations */}
                    {auditResult.violations.length > 0 && (
                      <div>
                        <h2 className="mb-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-rose-400">
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                          axe-core Violations ({auditResult.violations.length})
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
                                  handleHighlightSelector(primarySelector)
                                }
                                className={`w-full rounded-lg border p-3 text-left transition-colors ${
                                  selectedSelector === primarySelector
                                    ? "border-rose-500/60 bg-rose-950/20"
                                    : "border-zinc-800 bg-[#111113] hover:border-zinc-700"
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-semibold text-zinc-100">
                                        {showTechnicalDetails ? v.id : plain.title}
                                      </span>
                                      <span
                                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${impactBadgeClasses(
                                          v.impact
                                        )}`}
                                      >
                                        {v.impact ?? "minor"}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                                      {showTechnicalDetails ? v.help : plain.explanation}
                                    </p>
                                  </div>
                                  <span className="shrink-0 font-mono text-[11px] text-zinc-400 tabular-nums">
                                    {v.nodes.length}{" "}
                                    {v.nodes.length === 1 ? "place" : "places"}
                                  </span>
                                </div>
                                {showTechnicalDetails && (
                                  <>
                                    {v.nodes[0]?.failureSummary && (
                                      <p className="mt-2 line-clamp-2 font-mono text-[11px] leading-relaxed text-zinc-300">
                                        {v.nodes[0].failureSummary}
                                      </p>
                                    )}
                                    <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                                        {primarySelector}
                                      </span>
                                      {v.tags.slice(0, 3).map((tag) => (
                                        <span
                                          key={tag}
                                          className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-400"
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
                        <div className="mb-2 flex items-center justify-between">
                          <h2 className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-300">
                            <Sparkles
                              className="h-3.5 w-3.5 text-emerald-400"
                              aria-hidden="true"
                            />
                            {showTechnicalDetails
                              ? `Decision 2 Semantic Gates (${semanticResult.gates.length})`
                              : `Human-Level Checks (${semanticResult.gates.length} applicable)`}
                          </h2>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {semanticResult.skippedGateCount && semanticResult.skippedGateCount > 0
                              ? `${semanticResult.skippedGateCount} skipped (not applicable) · `
                              : ""}
                            {showTechnicalDetails
                              ? `${semanticResult.mode} · ${semanticResult.latencyMs}ms · 0 out tok`
                              : `${semanticResult.latencyMs}ms`}
                          </span>
                        </div>
                        {showTechnicalDetails && (
                          <p className="mb-2 text-[11px] text-zinc-400">
                            Decision 2 compliance confidence: 100% = clearly passes, under 50% = likely barrier.
                          </p>
                        )}
                        <div className="space-y-1.5">
                          {semanticResult.gates
                            .slice()
                            .sort((a, b) => Number(a.passed) - Number(b.passed))
                            .map((gate: SemanticGateItem) => (
                              <div
                                key={gate.id}
                                className={`rounded-md border px-2.5 py-2 text-xs ${
                                  gate.passed
                                    ? "border-zinc-800/70 bg-[#111113]/60"
                                    : "border-amber-500/30 bg-amber-950/15"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    {gate.passed ? (
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                    ) : (
                                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                    )}
                                    <span className="truncate font-medium text-zinc-200">
                                      {gate.label}
                                    </span>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                                    <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-400">
                                      {gate.wcagCriterion}
                                    </span>
                                    <span className="tabular-nums text-zinc-300">
                                      {gate.type === "score" &&
                                      gate.score !== undefined
                                        ? `${gate.score}/3`
                                        : `${Math.round(
                                            gate.probability * 100
                                          )}%`}
                                    </span>
                                  </div>
                                </div>
                                {!gate.passed && gate.reason && (
                                  <p className="mt-1 pl-5 text-[11px] text-zinc-400">
                                    {gate.reason}
                                  </p>
                                )}
                              </div>
                            ))}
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
                  <span className="font-mono text-[11px] text-zinc-400">
                    Editable source (400ms debounced live re-audit)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCustomHtmlInput(sourceDraft);
                        setShowCustomModal(true);
                      }}
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2 py-1 text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
                    >
                      <Upload className="h-3 w-3" aria-hidden="true" />
                      Paste Custom
                    </button>
                    <button
                      type="button"
                      onClick={handleResetPreset}
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2 py-1 text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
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
                    <span className="font-mono text-[11px] text-zinc-400">
                      Unified Patch Diff
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        diffHasChanges
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-zinc-800 text-zinc-400"
                      }`}
                    >
                      {diffHasChanges ? "modified" : "unchanged"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadDiff}
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      .diff
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadHtml}
                      className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      .html
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCertificate}
                      className="flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                    >
                      <FileJson className="h-3 w-3" aria-hidden="true" />
                      Certificate .json
                    </button>
                  </div>
                </div>

                <div className="min-h-[300px] flex-1 overflow-auto rounded-lg border border-zinc-800 bg-[#111113] p-3 font-mono text-[11px] leading-relaxed">
                  {diffHasChanges ? (
                    unifiedDiff.split("\n").map((line, i) => {
                      let colorClass = "text-zinc-400";
                      let bgClass = "";
                      if (line.startsWith("+++") || line.startsWith("---")) {
                        colorClass = "text-zinc-500";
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
                    <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-center text-zinc-500">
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
                    <span className="font-mono text-[11px] text-zinc-300">
                      Serialized Accessibility Tree
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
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
                    className="flex items-center gap-1 rounded border border-zinc-800 bg-[#18181b] px-2 py-1 text-[11px] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-50"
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
                <pre className="min-h-[300px] flex-1 overflow-auto rounded-lg border border-zinc-800 bg-[#111113] p-3 font-mono text-[11px] leading-relaxed text-zinc-300 whitespace-pre-wrap">
                  {auditResult?.compactA11yTree ||
                    "Waiting for deterministic audit to serialize compact tree..."}
                </pre>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Paste Custom HTML Modal */}
      {showSurfacesModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="surfaces-modal-title"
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
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  4 surfaces powered by one live Cloudflare Worker (Gemini Decision 2 + Helium + 3.8 Flash TTS).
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
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                    LIVE
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  You are here. Zero-login sandboxed preview, 4 sensory lenses, live Gemini TTS, and Turn 1–3 verified patching.
                </p>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-[#09090b] p-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-100">
                    2. Chrome Extension (MV3)
                  </span>
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    extension/
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Audit any real JS SPA or authenticated tab. Load unpacked from <code className="font-mono text-zinc-200">chrome://extensions</code>.
                </p>
                <a
                  href="https://github.com/arunjagadishsd/sensepatch/tree/main/extension"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-[11px] font-medium text-emerald-400 underline underline-offset-2 hover:text-emerald-300"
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
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-[#18181b] px-2 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    {copiedSurfaceKey === "cli" ? (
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
                <pre className="overflow-x-auto rounded border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-[11px] text-emerald-300">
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
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-[#18181b] px-2 py-0.5 font-mono text-[10px] text-zinc-300 hover:bg-zinc-800"
                  >
                    {copiedSurfaceKey === "mcp" ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        Copied JSON
                      </>
                    ) : (
                      <>
                        <Clipboard className="h-3 w-3" />
                        Copy MCP JSON
                      </>
                    )}
                  </button>
                </div>
                <p className="mb-2 text-[11px] text-zinc-400">
                  Install skill: <code className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-200">npx skills add arunjagadishsd/sensepatch</code>
                </p>
                <pre className="overflow-x-auto rounded border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-[10px] text-zinc-300">{`{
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
                Paste a full HTML document or snippet. SensePatch audits it
                inside a sandboxed iframe using local axe-core and focus-trap
                probing.
              </label>
              <textarea
                id="custom-html-textarea"
                value={customHtmlInput}
                onChange={(e) => setCustomHtmlInput(e.target.value)}
                placeholder="<html><body><button><svg>...</svg></button></body></html>"
                spellCheck={false}
                className="h-64 w-full resize-none rounded-lg border border-zinc-800 bg-[#09090b] p-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/50 focus:outline-none"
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
