#!/usr/bin/env node
/**
 * Reproducible 25-case SensePatch accessibility benchmark.
 *
 * Requirements:
 *   - Local SensePatch server already running (default http://localhost:3000)
 *   - Playwright Chromium installed (`npx playwright install chromium` if needed)
 *   - Server `.env.local` / `.dev.vars` may provide GEMINI_API_KEY; this script
 *     NEVER reads those files or the environment variable value.
 *
 * What it does:
 *   1. Evaluates all 25 cases with raw axe-core in headless Chromium (baseline).
 *   2. Evaluates all 25 cases through the real sandboxed harness built from
 *      src/lib/iframe-harness.ts (buildSandboxedSrcdoc + local /axe.min.js),
 *      captures an actual iframe screenshot, and calls the real local
 *      /api/audit-semantic endpoint from the browser with clean rate pacing.
 *   3. Runs a closed-loop repair verification via real /api/compile-patch +
 *      fresh browser re-audit + functional-regression snapshot check on 6
 *      curated broken cases (one per category, up to 3 turns each).
 *   4. Writes measured results to benchmark/results.json, BENCHMARK.md, and
 *      a concise summary block in README.md.
 *
 * TTS is never called by this benchmark.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { chromium } from "playwright";
import { BENCHMARK_CASES, REPAIR_SUBSET_IDS } from "./cases.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE_URL = (
  process.env.BENCHMARK_BASE_URL ||
  process.env.BASE_URL ||
  "http://localhost:3000"
).replace(/\/$/, "");
const SEMANTIC_PACING_MS = Math.max(
  0,
  Number(process.env.BENCHMARK_SEMANTIC_PACING_MS ?? 1200) || 0
);
const COMPILE_PACING_MS = Math.max(
  0,
  Number(process.env.BENCHMARK_COMPILE_PACING_MS ?? 400) || 0
);
const SKIP_REPAIR = process.env.BENCHMARK_SKIP_REPAIR === "1";
const RUN_NONCE = crypto.randomBytes(6).toString("hex");
const GENERATED_AT = new Date().toISOString();

const AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
  "best-practice",
];

const SHRED_ENDPOINT = "/api/screen-reader-tts";
const SHELL_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>SensePatch Benchmark Shell</title>
  <style>
    html, body { margin: 0; padding: 0; background: #ffffff; }
    #bench-frame { display: block; width: 1024px; height: 720px; border: 0; background: #ffffff; }
  </style>
</head>
<body>
  <iframe id="bench-frame" sandbox="allow-scripts" title="SensePatch Benchmark Preview"></iframe>
</body>
</html>`;

const API_SHELL_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>SensePatch Benchmark API Origin</title></head><body></body></html>`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function median(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (nums.length === 0) return null;
  const sorted = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function minOf(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  return nums.length ? Math.min(...nums) : null;
}

function maxOf(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  return nums.length ? Math.max(...nums) : null;
}

function round(value, digits = 0) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function fmtMs(value) {
  return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)} ms` : "N/A";
}

function fmtSec(value) {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(2)} s` : "N/A";
}

function pct(numerator, denominator) {
  if (!denominator) return "N/A";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function md(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

function truncate(value, max = 140) {
  const text = md(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function createPacer(intervalMs) {
  let lastStart = 0;
  return async function waitTurn() {
    const now = Date.now();
    const waitMs = intervalMs - (now - lastStart);
    if (waitMs > 0) await sleep(waitMs);
    lastStart = Date.now();
  };
}

function runGit(args) {
  try {
    return execFileSync("git", args, {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function getCodeIdentity() {
  const files = [
    "src/lib/iframe-harness.ts",
    "src/app/api/audit-semantic/route.ts",
    "src/app/api/compile-patch/route.ts",
    "src/lib/wcag-gates.ts",
    "benchmark/cases.mjs",
    "benchmark/run-benchmark.mjs",
    "package.json",
    "public/axe.min.js",
  ];
  const sourceSha256 = {};
  for (const file of files) {
    const abs = path.join(ROOT, file);
    sourceSha256[file] = fs.existsSync(abs)
      ? sha256(fs.readFileSync(abs))
      : "missing";
  }
  const head = runGit(["rev-parse", "HEAD"]);
  const shortHead = runGit(["rev-parse", "--short", "HEAD"]);
  const commitDate = runGit(["show", "-s", "--format=%cI", "HEAD"]);
  const trackedStatusRaw = runGit(["status", "--porcelain", "--untracked-files=no"]);
  const trackedChanges = trackedStatusRaw
    ? trackedStatusRaw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  return {
    head: head || "unavailable",
    shortHead: shortHead || "unavailable",
    commitDate: commitDate || "unavailable",
    dirty: trackedChanges.length > 0,
    trackedChanges,
    sourceSha256,
  };
}

async function loadHarnessBuilder() {
  const harnessPath = path.join(ROOT, "src/lib/iframe-harness.ts");
  const source = fs.readFileSync(harnessPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      removeComments: true,
    },
    fileName: harnessPath,
  }).outputText;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(transpiled, "utf8").toString("base64")}`;
  const mod = await import(dataUrl);
  if (typeof mod.buildSandboxedSrcdoc !== "function") {
    throw new Error("Could not load buildSandboxedSrcdoc from src/lib/iframe-harness.ts");
  }
  return {
    buildSandboxedSrcdoc: mod.buildSandboxedSrcdoc,
    harnessSha256: sha256(source),
  };
}

function summarizeAudit(audit) {
  return {
    timestamp: audit.timestamp ?? null,
    durationMs: audit.durationMs ?? null,
    passesCount: audit.passesCount ?? 0,
    incompleteCount: audit.incompleteCount ?? 0,
    violations: (audit.violations || []).map((v) => ({
      id: v.id,
      impact: v.impact ?? null,
      nodeCount: Array.isArray(v.nodes) ? v.nodes.length : 0,
      targets: (v.nodes || []).slice(0, 8).map((n) => n.target || []),
    })),
    focusTraps: audit.focusTraps || [],
    modalVerification: audit.modalVerification || [],
    compactA11yTree: audit.compactA11yTree || "",
    estimatedA11yTokens: audit.estimatedA11yTokens ?? null,
    features: audit.features || null,
    runtimeErrors: audit.runtimeErrors || [],
    functionalSnapshot: audit.functionalSnapshot || null,
    focusNodesCount: Array.isArray(audit.focusNodes) ? audit.focusNodes.length : 0,
    flaggedFocusNodes: (audit.focusNodes || [])
      .filter((n) => n.isNameless || n.isAmbiguousLink)
      .map((n) => ({
        selector: n.selector,
        tagName: n.tagName,
        role: n.role,
        accessibleName: n.accessibleName,
        isNameless: n.isNameless,
        isAmbiguousLink: n.isAmbiguousLink,
        announcement: n.announcement,
      })),
  };
}

function summarizeRawAxe(raw) {
  return {
    version: raw.version ?? null,
    durationMs: raw.durationMs ?? null,
    passesCount: raw.passesCount ?? 0,
    incompleteCount: raw.incompleteCount ?? 0,
    violations: raw.violations || [],
  };
}

function normalizeSemantic(fetchResult, extra = {}) {
  const json = fetchResult.json;
  if (!json || typeof json !== "object") {
    return {
      status: "error",
      httpStatus: fetchResult.httpStatus ?? 0,
      error:
        fetchResult.error ||
        fetchResult.parseError ||
        fetchResult.bodySnippet ||
        "Semantic endpoint returned no JSON body.",
      configured: null,
      model: null,
      latencyMs: null,
      wallMs: fetchResult.wallMs ?? null,
      inputTokens: null,
      outputTokens: null,
      mode: null,
      cacheHit: false,
      gates: [],
      failingGateIds: [],
      overallScore: null,
      skippedGateCount: null,
      ...extra,
    };
  }
  const gates = Array.isArray(json.gates)
    ? json.gates.map((g) => ({
        id: g.id,
        wcagCriterion: g.wcagCriterion ?? null,
        label: g.label ?? null,
        category: g.category ?? null,
        type: g.type ?? null,
        probability: typeof g.probability === "number" ? g.probability : null,
        score: typeof g.score === "number" ? g.score : null,
        passed: Boolean(g.passed),
        severity: g.severity ?? null,
        reason: g.reason ?? "",
        evidence: g.evidence ?? null,
      }))
    : [];
  const configured = Boolean(json.configured);
  const error = json.error || fetchResult.error || fetchResult.parseError || null;
  let status = "ok";
  if (!configured) status = "blocked-unconfigured";
  else if (error || !fetchResult.ok || fetchResult.httpStatus >= 400) status = "error";
  return {
    status,
    httpStatus: fetchResult.httpStatus ?? 0,
    configured,
    model: json.model ?? null,
    latencyMs: typeof json.latencyMs === "number" ? json.latencyMs : null,
    wallMs: fetchResult.wallMs ?? null,
    inputTokens: typeof json.inputTokens === "number" ? json.inputTokens : null,
    outputTokens: typeof json.outputTokens === "number" ? json.outputTokens : null,
    mode: json.mode ?? null,
    cacheHit: Boolean(json.cacheHit),
    gates,
    failingGateIds: Array.isArray(json.failingGateIds)
      ? json.failingGateIds.map(String)
      : gates.filter((g) => !g.passed && !g.advisory).map((g) => g.id),
    actionableFailingGateIds: Array.isArray(json.actionableFailingGateIds)
      ? json.actionableFailingGateIds.map(String)
      : Array.isArray(json.failingGateIds)
        ? json.failingGateIds.map(String)
        : [],
    advisoryGateIds: Array.isArray(json.advisoryGateIds)
      ? json.advisoryGateIds.map(String)
      : [],
    reconciledGateCount:
      typeof json.reconciledGateCount === "number" ? json.reconciledGateCount : 0,
    overallScore: typeof json.overallScore === "number" ? json.overallScore : null,
    skippedGateCount:
      typeof json.skippedGateCount === "number" ? json.skippedGateCount : null,
    error,
    ...extra,
  };
}

function buildSemanticPayload({ audit, screenshotBase64, htmlHash, presetId = "benchmark" }) {
  const payload = {
    compactA11yTree: audit.compactA11yTree,
    presetId,
    htmlHash,
    features: audit.features,
  };
  if (audit.deterministicFacts) {
    payload.deterministicFacts = audit.deterministicFacts;
  }
  if (screenshotBase64) {
    payload.imageBase64 = screenshotBase64;
    payload.imageMimeType = "image/png";
  }
  return payload;
}

function buildFunctionalRegressionCheck(baseline, after) {
  if (!baseline || !after) {
    return {
      passed: false,
      runtimeErrors: after?.runtimeErrors ?? [],
      baseline: baseline ?? null,
      after: after ?? null,
      checks: {
        runtimeErrorsClear: false,
        formCountPreserved: false,
        inputCountPreserved: false,
        buttonCountPreserved: false,
        linkCountPreserved: false,
        modalCountPreserved: false,
        modalTriggerPreserved: false,
        visibleWordCountPreserved: false,
      },
    };
  }
  const checks = {
    runtimeErrorsClear: after.runtimeErrorCount === 0,
    formCountPreserved: after.formCount >= baseline.formCount,
    inputCountPreserved: (after.inputCount ?? 0) >= (baseline.inputCount ?? 0),
    buttonCountPreserved: after.buttonCount >= baseline.buttonCount,
    linkCountPreserved: after.linkCount >= baseline.linkCount,
    modalCountPreserved: after.modalCount >= baseline.modalCount,
    modalTriggerPreserved:
      !baseline.modalTriggerOpensModal || after.modalTriggerOpensModal,
    visibleWordCountPreserved:
      after.visibleWordCount >= Math.floor(baseline.visibleWordCount * 0.7),
  };
  return {
    passed: Object.values(checks).every(Boolean),
    runtimeErrors: after.runtimeErrors ?? [],
    baseline,
    after,
    checks,
  };
}

function trapMatches(trap, predicate) {
  if (!trap || !predicate) return false;
  for (const [key, value] of Object.entries(predicate)) {
    if (key === "selector") {
      if (trap.selector !== value) return false;
    } else if (trap[key] !== value) {
      return false;
    }
  }
  return true;
}

function getBaselineMatch(expected, rawAxe) {
  const rules = expected.baselineAxeRules || [];
  const violations = rawAxe?.violations || [];
  const hits = [];
  for (const rule of rules) {
    const found = violations.find((v) => v.id === rule);
    if (found) {
      hits.push(
        `${rule} (${Array.isArray(found.nodes) ? found.nodes.length : found.nodeCount ?? 0} node)`
      );
    }
  }
  return hits;
}

function getDeterministicSensePatchEvidence(expected, audit) {
  const hits = [];
  const h = expected.harness || {};
  const violationIds = new Set((audit.violations || []).map((v) => v.id));
  const expectedViolationIds = [
    ...(h.violationIds || []),
    ...(expected.baselineAxeRules || []),
  ];
  for (const id of new Set(expectedViolationIds)) {
    if (violationIds.has(id)) hits.push(`violation:${id}`);
  }
  if (h.focusTrap) {
    const trap = (audit.focusTraps || []).find((t) => trapMatches(t, h.focusTrap));
    if (trap) {
      const flags = [
        trap.blocksEscape ? "blocksEscape" : null,
        trap.blocksTabEscape ? "blocksTabEscape" : null,
        trap.hasFocusableClose === false ? "hasFocusableClose=false" : null,
      ].filter(Boolean);
      hits.push(`focusTrap:${trap.selector}${flags.length ? `(${flags.join(",")})` : ""}`);
    }
  }
  if (Array.isArray(h.treeIncludes) && h.treeIncludes.length > 0) {
    const tree = audit.compactA11yTree || "";
    for (const signal of h.treeIncludes) {
      if (tree.includes(signal)) hits.push(`tree:${signal}`);
    }
  }
  if (h.focusNodeFlag) {
    const node = (audit.focusNodes || []).find((n) => Boolean(n[h.focusNodeFlag]));
    if (node) hits.push(`focusNode:${h.focusNodeFlag}:${node.selector}`);
  }
  return hits;
}

function getSemanticMatch(expected, semantic) {
  if (!semantic || !Array.isArray(semantic.failingGateIds)) return [];
  const failing = new Set(semantic.failingGateIds);
  const relevant = expected.semanticGateIds || [];
  return relevant.filter((id) => failing.has(id));
}

function openPageWithDiagnostics(context) {
  const pageErrors = [];
  const consoleErrors = [];
  const page = context.newPage();
  return page.then((p) => {
    p.on("pageerror", (err) => pageErrors.push(err.message));
    p.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    return { page: p, pageErrors, consoleErrors };
  });
}

async function runRawAxeCase(context, baseUrl, caseDef) {
  const { page, pageErrors, consoleErrors } = await openPageWithDiagnostics(context);
  try {
    await page.route("**/__benchmark_case__", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: caseDef.html,
      })
    );
    await page.goto(`${baseUrl}/__benchmark_case__`, {
      waitUntil: "load",
      timeout: 30_000,
    });
    const loadStart = Date.now();
    await page.addScriptTag({ url: `${baseUrl}/axe.min.js` });
    const result = await page.evaluate(async ({ tags }) => {
      const started = performance.now();
      const run = await window.axe.run(document, {
        runOnly: { type: "tag", values: tags },
      });
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      return {
        version: window.axe.version || null,
        durationMs,
        passesCount: (run.passes || []).length,
        incompleteCount: (run.incomplete || []).length,
        violations: (run.violations || []).map((v) => ({
          id: v.id,
          impact: v.impact || null,
          help: v.help || "",
          nodes: (v.nodes || []).map((n) => ({
            target: Array.isArray(n.target) ? n.target.map(String) : [],
            html: String(n.html || "").slice(0, 200),
            failureSummary: n.failureSummary || "",
          })),
        })),
      };
    }, { tags: AXE_TAGS });
    return {
      raw: result,
      wallMs: Date.now() - loadStart,
      pageErrors,
      consoleErrors,
    };
  } finally {
    await page.close().catch(() => {});
  }
}

async function runHarnessCase({
  context,
  baseUrl,
  html,
  axeSource,
  buildSandboxedSrcdoc,
  captureScreenshot = true,
}) {
  const { page, pageErrors, consoleErrors } = await openPageWithDiagnostics(context);
  try {
    await page.route("**/__benchmark_shell__", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: SHELL_HTML,
      })
    );
    await page.goto(`${baseUrl}/__benchmark_shell__`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await page.evaluate(() => {
      window.__benchAuditPayload = null;
      window.addEventListener("message", (event) => {
        const data = event && event.data;
        if (
          data &&
          typeof data === "object" &&
          data.type === "AUDIT_RESULT" &&
          data.payload
        ) {
          window.__benchAuditPayload = data.payload;
        }
      });
    });
    const srcdoc = buildSandboxedSrcdoc(html, axeSource);
    const auditStart = Date.now();
    await page.evaluate((doc) => {
      document.getElementById("bench-frame").srcdoc = doc;
    }, srcdoc);
    await page.waitForFunction(() => window.__benchAuditPayload !== null, null, {
      timeout: 30_000,
    });
    const harnessWallMs = Date.now() - auditStart;
    const audit = await page.evaluate(() => window.__benchAuditPayload);

    let screenshotBase64 = null;
    let screenshotBytes = 0;
    let screenshotWallMs = 0;
    let screenshotError = null;
    if (captureScreenshot) {
      const shotStart = Date.now();
      try {
        const png = await page.locator("#bench-frame").screenshot({
          type: "png",
          timeout: 10_000,
        });
        screenshotWallMs = Date.now() - shotStart;
        screenshotBytes = png.length;
        screenshotBase64 = png.toString("base64");
      } catch (err) {
        screenshotWallMs = Date.now() - shotStart;
        screenshotError = err instanceof Error ? err.message : String(err);
      }
    }
    return {
      page,
      audit,
      harnessWallMs,
      screenshotBase64,
      screenshotBytes,
      screenshotWallMs,
      screenshotError,
      pageErrors,
      consoleErrors,
    };
  } catch (err) {
    await page.close().catch(() => {});
    throw err;
  }
}

async function fetchSemanticOnPage(page, payload, pacer) {
  if (pacer) await pacer();
  const started = Date.now();
  const result = await page.evaluate(async ({ requestPayload }) => {
    try {
      const res = await fetch("/api/audit-semantic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestPayload),
      });
      const text = await res.text();
      let json = null;
      let parseError = null;
      try {
        json = JSON.parse(text);
      } catch {
        parseError = "Semantic endpoint returned non-JSON response.";
      }
      return {
        httpStatus: res.status,
        ok: res.ok,
        json,
        parseError,
        bodySnippet: json ? null : text.slice(0, 300),
      };
    } catch (err) {
      return {
        httpStatus: 0,
        ok: false,
        json: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, { requestPayload: payload });
  return {
    ...result,
    wallMs: Date.now() - started,
  };
}

async function fetchCompilePatchOnPage(page, requestPayload, pacer) {
  if (pacer) await pacer();
  const started = Date.now();
  const result = await page.evaluate(async ({ body }) => {
    try {
      const res = await fetch("/api/compile-patch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      let parseError = null;
      try {
        json = JSON.parse(text);
      } catch {
        parseError = "Compile endpoint returned non-JSON response.";
      }
      return {
        httpStatus: res.status,
        ok: res.ok,
        json,
        parseError,
        bodySnippet: json ? null : text.slice(0, 300),
      };
    } catch (err) {
      return {
        httpStatus: 0,
        ok: false,
        json: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, { body: requestPayload });
  const wallMs = Date.now() - started;
  const json = result.json;
  return {
    ...result,
    wallMs,
    normalized: json
      ? {
          turn: json.turn ?? requestPayload.turn,
          status: json.status ?? "failed",
          model: json.model ?? null,
          fallbackTier: json.fallbackTier ?? null,
          interactionId: json.interactionId ?? null,
          previousInteractionId: json.previousInteractionId ?? null,
          latencyMs: typeof json.latencyMs === "number" ? json.latencyMs : wallMs,
          outputTokens: typeof json.outputTokens === "number" ? json.outputTokens : null,
          summary: json.summary ?? "",
          rationale: Array.isArray(json.rationale) ? json.rationale : [],
          needsHumanReviewCount: Array.isArray(json.needsHumanReview)
            ? json.needsHumanReview.length
            : 0,
          patchedHtml: typeof json.patchedHtml === "string" ? json.patchedHtml : "",
          unifiedDiff: typeof json.unifiedDiff === "string" ? json.unifiedDiff : null,
          error: json.error ?? result.error ?? result.parseError ?? null,
        }
      : null,
  };
}

async function openApiPage(context, baseUrl) {
  const { page, pageErrors, consoleErrors } = await openPageWithDiagnostics(context);
  await page.route("**/__benchmark_api__", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: API_SHELL_HTML,
    })
  );
  await page.goto(`${baseUrl}/__benchmark_api__`, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  return { page, pageErrors, consoleErrors };
}

function getCaseById(id) {
  const found = BENCHMARK_CASES.find((c) => c.id === id);
  if (!found) throw new Error(`Unknown case id in REPAIR_SUBSET_IDS: ${id}`);
  return found;
}

async function runRepairCase({
  caseDef,
  baseRecord,
  context,
  baseUrl,
  axeSource,
  buildSandboxedSrcdoc,
  semanticPacer,
  compilePacer,
  apiPageInfo,
  healthConfigured,
}) {
  const startWall = Date.now();
  const turns = [];
  let workingHtml = caseDef.html;
  let workingAudit = baseRecord.harness.rawAudit;
  let workingSemantic = baseRecord.semantic;
  let previousInteractionId = undefined;
  let failureReport = undefined;
  let functionalCheck = null;
  let finalSemanticAfter = null;
  let attempted = false;
  let outcome = "failed";
  let failureReason = null;

  for (let turn = 1; turn <= 3; turn += 1) {
    const failingSemanticDetails = (workingSemantic?.gates || [])
      .filter((g) => !g.passed)
      .map((g) => ({ id: g.id, label: g.label || g.id, reason: g.reason || "" }));
    const requestBody = {
      html: workingHtml,
      violations: workingAudit.violations || [],
      focusTraps: workingAudit.focusTraps || [],
      semanticGateIds: workingSemantic?.failingGateIds || [],
      failingSemanticDetails,
      compactA11yTree: workingAudit.compactA11yTree || "",
      previousInteractionId,
      turn,
      failureReport,
    };
    attempted = true;
    const compileResult = await fetchCompilePatchOnPage(
      apiPageInfo.page,
      requestBody,
      compilePacer
    );
    const turnRecord = {
      turn,
      httpStatus: compileResult.httpStatus,
      wallMs: compileResult.wallMs,
      status: compileResult.normalized?.status ?? "failed",
      model: compileResult.normalized?.model ?? null,
      fallbackTier: compileResult.normalized?.fallbackTier ?? null,
      interactionId: compileResult.normalized?.interactionId ?? null,
      previousInteractionId: compileResult.normalized?.previousInteractionId ?? null,
      latencyMs: compileResult.normalized?.latencyMs ?? compileResult.wallMs,
      outputTokens: compileResult.normalized?.outputTokens ?? null,
      summary: compileResult.normalized?.summary ?? "",
      needsHumanReviewCount: compileResult.normalized?.needsHumanReviewCount ?? 0,
      patchedHtmlLength: compileResult.normalized?.patchedHtml?.length ?? 0,
      error:
        compileResult.normalized?.error ||
        compileResult.error ||
        compileResult.parseError ||
        (compileResult.ok ? null : `HTTP ${compileResult.httpStatus}`),
      deterministicAfter: null,
      semanticAfter: null,
    };
    turns.push(turnRecord);

    if (!compileResult.normalized) {
      outcome = "blocked";
      failureReason = turnRecord.error || "Compile request failed.";
      break;
    }
    if (compileResult.normalized.status === "unconfigured") {
      outcome = "blocked";
      failureReason = "Patch compiler is unconfigured on the server.";
      break;
    }
    if (
      compileResult.normalized.status === "failed" ||
      !compileResult.normalized.patchedHtml
    ) {
      outcome = "failed";
      failureReason = turnRecord.error || "Patch compile did not return usable HTML.";
      break;
    }

    if (compileResult.normalized.interactionId) {
      previousInteractionId = compileResult.normalized.interactionId;
    }
    workingHtml = compileResult.normalized.patchedHtml;

    const reAudit = await runHarnessCase({
      context,
      baseUrl,
      html: workingHtml,
      axeSource,
      buildSandboxedSrcdoc,
      captureScreenshot: true,
    });
    let remainingIssues = [];
    try {
      workingAudit = reAudit.audit;
      remainingIssues = [
        ...(workingAudit.violations || []).map(
          (v) => `${v.id} (${v.nodes.length} node)`
        ),
        ...(workingAudit.focusTraps || []).map((t) => `focus-trap: ${t.title}`),
      ];
      turnRecord.deterministicAfter = {
        violationCount: (workingAudit.violations || []).length,
        focusTrapCount: (workingAudit.focusTraps || []).length,
        passesCount: workingAudit.passesCount ?? 0,
        remainingIssues,
        harnessWallMs: reAudit.harnessWallMs,
        screenshotBytes: reAudit.screenshotBytes,
        screenshotError: reAudit.screenshotError,
        pageErrors: reAudit.pageErrors,
      };

      if (remainingIssues.length === 0) {
        if (healthConfigured) {
          const semanticFetch = await fetchSemanticOnPage(
            apiPageInfo.page,
            buildSemanticPayload({
              audit: workingAudit,
              screenshotBase64: reAudit.screenshotBase64,
              htmlHash: `${RUN_NONCE}:${caseDef.id}:after-turn-${turn}`,
            }),
            semanticPacer
          );
          const semanticAfter = normalizeSemantic(semanticFetch, {
            phase: `after-turn-${turn}`,
          });
          finalSemanticAfter = semanticAfter;
          workingSemantic = semanticAfter;
          turnRecord.semanticAfter = {
            status: semanticAfter.status,
            configured: semanticAfter.configured,
            model: semanticAfter.model,
            latencyMs: semanticAfter.latencyMs,
            wallMs: semanticAfter.wallMs,
            failingGateCount: semanticAfter.failingGateIds.length,
            remainingGateIds: semanticAfter.failingGateIds,
            overallScore: semanticAfter.overallScore,
            error: semanticAfter.error,
          };
        } else {
          turnRecord.semanticAfter = {
            status: "blocked-unconfigured",
            configured: false,
            failingGateCount: null,
            remainingGateIds: [],
            error: "Semantic API not configured.",
          };
        }
        functionalCheck = buildFunctionalRegressionCheck(
          baseRecord.harness.rawAudit.functionalSnapshot,
          workingAudit.functionalSnapshot
        );
        turnRecord.status = "verified";
        outcome = functionalCheck.passed ? "passed" : "failed-functional";
        failureReason = functionalCheck.passed
          ? null
          : "Deterministic findings cleared but functional preservation check failed.";
        break;
      }

      if (turn === 3) {
        functionalCheck = buildFunctionalRegressionCheck(
          baseRecord.harness.rawAudit.functionalSnapshot,
          workingAudit.functionalSnapshot
        );
        turnRecord.status = "max-turns";
        outcome = "failed";
        failureReason = `Deterministic issues remain after 3 turns: ${remainingIssues.join("; ")}`;
        break;
      }

      turnRecord.status = "needs_repair";
      failureReport = `After Turn ${turn}, re-audit still found: ${remainingIssues.join(
        "; "
      )}. Fix every remaining issue without introducing regressions.`;
    } finally {
      await reAudit.page.close().catch(() => {});
    }
  }

  if (!functionalCheck) {
    functionalCheck = buildFunctionalRegressionCheck(
      baseRecord.harness.rawAudit.functionalSnapshot,
      workingAudit?.functionalSnapshot
    );
  }
  const finalViolations = workingAudit?.violations || [];
  const finalFocusTraps = workingAudit?.focusTraps || [];
  const deterministicClean =
    finalViolations.length === 0 && finalFocusTraps.length === 0;
  const passed = deterministicClean && Boolean(functionalCheck?.passed);
  if (!passed && outcome === "passed") outcome = "failed";

  const repairLatencySec = round((Date.now() - startWall) / 1000, 2);
  return {
    caseId: caseDef.id,
    category: caseDef.category,
    attempted,
    outcome,
    passed,
    turnsUsed: turns.length,
    turns,
    finalCodeIssues: finalViolations.map((v) => v.id),
    finalFocusTraps: finalFocusTraps.map((t) => ({ selector: t.selector, title: t.title })),
    finalSemantic: finalSemanticAfter
      ? {
          status: finalSemanticAfter.status,
          configured: finalSemanticAfter.configured,
          model: finalSemanticAfter.model,
          failingGateIds: finalSemanticAfter.failingGateIds,
          overallScore: finalSemanticAfter.overallScore,
          error: finalSemanticAfter.error,
        }
      : null,
    functionalRegressionCheck: functionalCheck,
    repairLatencySec,
    failureReason,
  };
}

function computeSummary(records, repairResults, networkCounts) {
  const categories = [
    "modal",
    "clickable",
    "color",
    "alt",
    "links-forms",
    "structure",
  ];
  const broken = records.filter((r) => r.kind === "broken");
  const clean = records.filter((r) => r.kind === "clean");

  const recallByCategory = categories.map((category) => {
    const rows = broken.filter((r) => r.category === category);
    const baseline = rows.filter((r) => r.detection.baselineDetected).length;
    const deterministic = rows.filter(
      (r) => r.detection.sensePatchDeterministicDetected
    ).length;
    const full = rows.filter((r) => r.detection.sensePatchFullDetected).length;
    return {
      category,
      total: rows.length,
      baseline,
      deterministic,
      full,
      baselineRecall: rows.length ? baseline / rows.length : 0,
      deterministicRecall: rows.length ? deterministic / rows.length : 0,
      fullRecall: rows.length ? full / rows.length : 0,
    };
  });
  const overallRecall = {
    total: broken.length,
    baseline: broken.filter((r) => r.detection.baselineDetected).length,
    deterministic: broken.filter(
      (r) => r.detection.sensePatchDeterministicDetected
    ).length,
    full: broken.filter((r) => r.detection.sensePatchFullDetected).length,
  };

  const baselineFpPages = clean.filter(
    (r) => (r.baselineAxe?.violations || []).length > 0
  );
  const baselineFpFindings = clean.reduce(
    (sum, r) => sum + (r.baselineAxe?.violations || []).reduce((n, v) => n + (v.nodeCount || 0), 0),
    0
  );
  const deterministicFpPages = clean.filter(
    (r) =>
      (r.harness?.violations || []).length > 0 ||
      (r.harness?.focusTraps || []).length > 0
  );
  const deterministicFpFindings = clean.reduce(
    (sum, r) =>
      sum + (r.harness?.violations || []).length + (r.harness?.focusTraps || []).length,
    0
  );
  const semanticEvaluated = clean.filter((r) => r.semantic?.status === "ok");
  const semanticFpPages = semanticEvaluated.filter(
    (r) => (r.semantic?.failingGateIds || []).length > 0
  );
  const semanticTotalGates = semanticEvaluated.reduce(
    (sum, r) => sum + (r.semantic?.gates || []).length,
    0
  );
  const semanticTotalFailingGates = semanticEvaluated.reduce(
    (sum, r) => sum + (r.semantic?.failingGateIds || []).length,
    0
  );
  const semanticFailingGateDetails = [];
  for (const r of semanticFpPages) {
    for (const gate of r.semantic.gates || []) {
      if (!gate.passed) {
        semanticFailingGateDetails.push({
          caseId: r.id,
          gateId: gate.id,
          probability: gate.probability,
          reason: gate.reason,
          evidence: gate.evidence,
        });
      }
    }
  }

  const repairPassed = repairResults.filter((r) => r.passed).length;
  const repairAttempted = repairResults.filter((r) => r.attempted);
  const repairBlocked = repairResults.filter((r) => r.outcome === "blocked");
  const repairLatencies = repairAttempted.map((r) => r.repairLatencySec);

  const semanticCalls = records
    .map((r) => r.semantic)
    .filter((s) => s && s.status !== "blocked-unconfigured");
  const semanticOk = records
    .map((r) => r.semantic)
    .filter((s) => s && s.status === "ok");
  const semanticErrors = records
    .map((r) => r.semantic)
    .filter((s) => s && s.status === "error");

  const auditLatency = {
    rawAxeMs: median(records.map((r) => r.baselineAxe?.durationMs)),
    rawAxeMinMs: minOf(records.map((r) => r.baselineAxe?.durationMs)),
    rawAxeMaxMs: maxOf(records.map((r) => r.baselineAxe?.durationMs)),
    harnessWallMs: median(records.map((r) => r.harness?.harnessWallMs)),
    harnessWallMinMs: minOf(records.map((r) => r.harness?.harnessWallMs)),
    harnessWallMaxMs: maxOf(records.map((r) => r.harness?.harnessWallMs)),
    semanticLatencyMs: median(semanticOk.map((s) => s.latencyMs)),
    semanticLatencyMinMs: minOf(semanticOk.map((s) => s.latencyMs)),
    semanticLatencyMaxMs: maxOf(semanticOk.map((s) => s.latencyMs)),
    endToEndMs: median(
      records
        .filter((r) => r.semantic && r.semantic.status === "ok")
        .map((r) => r.endToEndAuditMs)
    ),
    endToEndMinMs: minOf(
      records
        .filter((r) => r.semantic && r.semantic.status === "ok")
        .map((r) => r.endToEndAuditMs)
    ),
    endToEndMaxMs: maxOf(
      records
        .filter((r) => r.semantic && r.semantic.status === "ok")
        .map((r) => r.endToEndAuditMs)
    ),
    endToEndCount: records.filter(
      (r) => r.semantic && r.semantic.status === "ok"
    ).length,
    repairMedianSec: median(repairLatencies),
    repairMinSec: minOf(repairLatencies),
    repairMaxSec: maxOf(repairLatencies),
    repairLatencyCount: repairLatencies.length,
  };

  return {
    recallByCategory,
    overallRecall,
    cleanControls: {
      pageCount: clean.length,
      baselineFpPages: baselineFpPages.length,
      baselineFpRate: clean.length ? baselineFpPages.length / clean.length : 0,
      baselineFpFindings,
      deterministicFpPages: deterministicFpPages.length,
      deterministicFpRate: clean.length ? deterministicFpPages.length / clean.length : 0,
      deterministicFpFindings,
      semanticEvaluatedPages: semanticEvaluated.length,
      semanticFpPages: semanticFpPages.length,
      semanticFpRate: semanticEvaluated.length
        ? semanticFpPages.length / semanticEvaluated.length
        : null,
      semanticTotalGates,
      semanticTotalFailingGates,
      semanticGateFpRate: semanticTotalGates
        ? semanticTotalFailingGates / semanticTotalGates
        : null,
      semanticFailingGateDetails,
    },
    repair: {
      curatedIds: REPAIR_SUBSET_IDS,
      total: repairResults.length,
      attempted: repairAttempted.length,
      passed: repairPassed,
      passRate: repairResults.length ? repairPassed / repairResults.length : 0,
      blocked: repairBlocked.length,
      latencyCount: repairLatencies.length,
    },
    semanticApi: {
      callsAttempted: semanticCalls.length,
      ok: semanticOk.length,
      errors: semanticErrors.length,
      blocked: records.filter(
        (r) => r.semantic && r.semantic.status === "blocked-unconfigured"
      ).length,
      cacheHits: semanticCalls.filter((s) => s.cacheHit).length,
      models: Array.from(new Set(semanticOk.map((s) => s.model).filter(Boolean))),
      inputTokensMedian: median(semanticOk.map((s) => s.inputTokens)),
      outputTokensMedian: median(semanticOk.map((s) => s.outputTokens)),
      errorDetails: records
        .filter((r) => r.semantic && r.semantic.status === "error")
        .map((r) => ({
          caseId: r.id,
          httpStatus: r.semantic.httpStatus,
          error: r.semantic.error,
        })),
    },
    latency: auditLatency,
    networkCounts,
  };
}

function generateBenchmarkMarkdown(results) {
  const { meta, cases, repair, summary } = results;
  const { codeIdentity, health, runtime } = meta;
  const lines = [];
  const push = (line = "") => lines.push(line);

  push("# SensePatch 25-Case Accessibility Benchmark");
  push();
  push(`Generated: ${meta.generatedAt}`);
  push();
  push(`- **Code revision:** HEAD \`${codeIdentity.head}\` (commit date ${codeIdentity.commitDate})`);
  push(
    `- **Working tree at run time:** ${
      codeIdentity.dirty
        ? `**dirty** — tracked modifications: ${codeIdentity.trackedChanges
            .map((c) => `\`${md(c)}\``)
            .join(", ")}`
        : "clean (no tracked modifications)"
    }`
  );
  push(
    `- **Source fingerprint (SHA-256):** \`${codeIdentity.sourceSha256["src/lib/iframe-harness.ts"]}\` (\`src/lib/iframe-harness.ts\`), \`${codeIdentity.sourceSha256["benchmark/cases.mjs"]}\` (\`benchmark/cases.mjs\`), \`${codeIdentity.sourceSha256["benchmark/run-benchmark.mjs"]}\` (\`benchmark/run-benchmark.mjs\`); all file hashes are in \`benchmark/results.json\`.`
  );
  push(
    `- **Runtime:** Node \`${runtime.node}\`, Playwright Chromium \`${runtime.chromiumVersion}\`, axe-core \`${runtime.axeVersion}\`, platform \`${runtime.platform}\`, base URL \`${meta.baseUrl}\``
  );
  push(
    `- **Server API configured (from \`/api/health\`):** \`${health.configured}\`${
      health.configured
        ? ""
        : " — live semantic/compile calls were blocked and are reported as unconfigured, never fabricated."
    }`
  );
  push(`- **Run nonce:** \`${meta.runNonce}\``);
  push(
    `- **Machine-readable evidence:** \`benchmark/results.json\` (observed violations, traps, compact a11y trees, semantic gate outputs, repair turns, functional snapshots).`
  );
  push();

  push("## 1. Case set and ground truth");
  push();
  push(
    "The benchmark contains **25 independent, self-contained HTML documents** (`benchmark/cases.mjs`): **20 broken cases** across 6 categories and **5 clean negative controls**. No case loads external URLs or contains medical advice. Expected barriers are authored independently of detector output."
  );
  push();
  push("| Category | Broken cases | Clean controls |");
  push("| --- | ---: | ---: |");
  for (const category of [
    "modal",
    "clickable",
    "color",
    "alt",
    "links-forms",
    "structure",
  ]) {
    const brokenCount = cases.filter((c) => c.kind === "broken" && c.category === category).length;
    push(`| ${category} | ${brokenCount} | 0 |`);
  }
  const cleanCount = cases.filter((c) => c.kind === "clean").length;
  push(`| clean | 0 | ${cleanCount} |`);
  push(`| **Total** | **${cases.filter((c) => c.kind === "broken").length}** | **${cleanCount}** |`);
  push();

  push("## 2. Exact measurement methodology");
  push();
  push("### Baseline: raw axe-core only");
  push();
  push(
    `- Playwright headless Chromium loads each case HTML directly (no harness, no overlays) and injects local \`/axe.min.js\` served by the running app. \`axe.run(document, { runOnly: { type: \"tag\", values: [${AXE_TAGS.map(
      (t) => `\"${t}\"`
    ).join(", ")}] } })\` is called in the browser. Only raw axe violations are counted.`
  );
  push();
  push("### SensePatch: actual harness + real live semantic endpoint");
  push();
  push(
    "- `src/lib/iframe-harness.ts` is transpiled at run time from the working tree and `buildSandboxedSrcdoc(html, axeSource)` builds the exact production srcdoc (harness overlay, local axe source, runtime-error capture, behavioral probes)."
  );
  push(
    "- The srcdoc is rendered in a Chromium iframe with `sandbox=\"allow-scripts\"`. The harness runs its own initial audit; the benchmark waits for the real `AUDIT_RESULT` postMessage in the browser."
  );
  push(
    "- A real PNG screenshot of the rendered iframe is captured in Chromium and sent with `compactA11yTree` and `features` to the real local `/api/audit-semantic` endpoint via same-origin browser `fetch()`, matching the Studio's multimodal request shape. Each run/case uses a unique `htmlHash` (`${RUN_NONCE}:<caseId>:...`) so latency measurements are live, not stale LRU cache hits."
  );
  push(
    `- Semantic requests are paced with at least **${SEMANTIC_PACING_MS} ms** between starts (clean rate pacing). The screen-reader TTS endpoint is never called (see network count below).`
  );
  push(
    "- A case counts as **SensePatch deterministic** when a barrier-specific axe/harness violation, focus-trap predicate, explicit compact-tree signal, or focus-node flag matches the expected barrier. A case counts as **SensePatch full** when deterministic matches **or** a live semantic gate relevant to that barrier is in `failingGateIds`."
  );
  push(
    "- **Expected relevant issue matching:** unrelated axe rules, unrelated semantic gates, or generic non-empty findings never count toward recall. The per-case expected rules/gates/predicates are declared in `benchmark/cases.mjs`."
  );
  push();
  push("### Clean-control false positives");
  push();
  push(
    "- **Baseline deterministic FP:** any raw axe violation on a clean page. **SensePatch deterministic FP:** any harness/axe violation or focus trap on a clean page. **Semantic FP:** any failing semantic gate on a clean page (page-level rate and gate-level rate reported separately)."
  );
  push();
  push("### Closed-loop repair verification");
  push();
  push(
    `- Curated subset (one broken case per category): ${REPAIR_SUBSET_IDS.map((id) => `\`${id}\``).join(
      ", "
    )}.`
  );
  push(
    `- Each case calls the real local \`/api/compile-patch\` from the browser, hot-reloads the returned \`patchedHtml\` into a fresh harness iframe, and re-audits in Chromium for up to 3 turns (feeding remaining deterministic findings back as \`failureReport\` on repair turns). Compile requests are paced with at least **${COMPILE_PACING_MS} ms** between starts.`
  );
  push(
    "- **Repair pass** requires all three: final Code Issues (`violations.length`) = 0, final Keyboard Traps (`focusTraps.length`) = 0, and `functionalRegressionCheck.passed === true` using the same rules as Studio: `runtimeErrorCount === 0`, `formCount >= baseline.formCount`, `buttonCount >= baseline.buttonCount`, `modalCount >= baseline.modalCount`, and `visibleWordCount >= floor(baseline.visibleWordCount * 0.7)`."
  );
  push();
  push("### Latency definitions");
  push();
  push(
    "- **Raw axe ms:** browser-reported `axe.run` duration inside each raw baseline page. **Harness audit wall ms:** wall clock from assigning `iframe.srcdoc` until the real `AUDIT_RESULT` arrives. **Semantic API ms:** server-reported `latencyMs` on successful live `/api/audit-semantic` responses (browser fetch wall ms also stored in JSON). **End-to-end audit ms:** harness audit wall + screenshot capture wall + semantic browser fetch wall for cases with a successful semantic response. **Repair latency s:** wall clock per curated case from first compile request to final re-audit/semantic check."
  );
  push();

  push("## 3. Detection recall (20 broken cases)");
  push();
  push("| Category | Broken n | axe-core alone detected | axe-core recall | SensePatch deterministic (axe + probe) | SensePatch full (+ live Gemini) | SensePatch recall | Gain over axe |");
  push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const row of summary.recallByCategory) {
    push(
      `| ${row.category} | ${row.total} | ${row.baseline}/${row.total} | ${pct(
        row.baseline,
        row.total
      )} | ${row.deterministic}/${row.total} | ${row.full}/${row.total} | ${pct(
        row.full,
        row.total
      )} | ${(
        (row.fullRecall - row.baselineRecall) *
        100
      ).toFixed(1)} pp |`
    );
  }
  const overall = summary.overallRecall;
  push(
    `| **Overall** | **${overall.total}** | **${overall.baseline}/${overall.total}** | **${pct(
      overall.baseline,
      overall.total
    )}** | **${overall.deterministic}/${overall.total}** | **${overall.full}/${overall.total}** | **${pct(
      overall.full,
      overall.total
    )}** | **${(
      ((overall.full - overall.baseline) / overall.total) *
      100
    ).toFixed(1)} pp** |`
  );
  push();

  push("## 4. Per-case expected-barrier evidence (broken cases)");
  push();
  push("| Case | Category | Expected barrier | Baseline raw axe match | SensePatch deterministic evidence | Live semantic relevant failing gates | Full detected? |");
  push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const c of cases.filter((x) => x.kind === "broken")) {
    const det = c.detection;
    const baselineText = det.baselineHits.length ? det.baselineHits.join("; ") : "—";
    const deterministicText = det.deterministicHits.length
      ? det.deterministicHits.join("; ")
      : "—";
    let semanticText = "—";
    if (c.semantic && c.semantic.status === "ok") {
      if (det.semanticHits.length) {
        const parts = det.semanticHits.map((id) => {
          const gate = (c.semantic.gates || []).find((g) => g.id === id);
          const p = gate && typeof gate.probability === "number"
            ? ` (${Math.round(gate.probability * 100)}%)`
            : "";
          return `${id}${p}`;
        });
        semanticText = parts.join("; ");
      } else {
        semanticText = `none (${(c.semantic.failingGateIds || []).length} other gate failures)`;
      }
    } else if (c.semantic && c.semantic.status === "error") {
      semanticText = `API error: ${truncate(c.semantic.error || "unknown", 80)}`;
    } else {
      semanticText = "blocked/unconfigured";
    }
    push(
      `| \`${c.id}\` | ${c.category} | ${md(c.expected.description)} | ${md(
        baselineText
      )} | ${md(deterministicText)} | ${md(semanticText)} | ${
        det.sensePatchFullDetected ? "yes" : "**no**"
      } |`
    );
  }
  push();

  push("## 5. Clean negative controls (5 pages)");
  push();
  push("| Clean case | Baseline raw axe violations | SensePatch deterministic findings | Semantic status | Failing semantic gates |");
  push("| --- | --- | --- | --- | --- |");
  for (const c of cases.filter((x) => x.kind === "clean")) {
    const baseline = c.baselineAxe.violations.length
      ? c.baselineAxe.violations
          .map((v) => `${v.id} (${v.nodeCount} node)`)
          .join("; ")
      : "0";
    const deterministicFindings = [
      ...(c.harness.violations || []).map((v) => `violation:${v.id}`),
      ...(c.harness.focusTraps || []).map((t) => `trap:${t.selector}`),
    ];
    const deterministic = deterministicFindings.length
      ? deterministicFindings.join("; ")
      : "0";
    const semanticStatus = c.semantic
      ? `${c.semantic.status}${c.semantic.configured ? ` (${c.semantic.model})` : ""}`
      : "not run";
    let semantic = "—";
    if (c.semantic && c.semantic.status === "ok") {
      semantic = c.semantic.failingGateIds.length
        ? c.semantic.failingGateIds.join("; ")
        : "0";
    } else if (c.semantic && c.semantic.status === "error") {
      semantic = `error: ${truncate(c.semantic.error || "unknown", 80)}`;
    } else if (c.semantic) {
      semantic = "blocked";
    }
    push(
      `| \`${c.id}\` | ${md(baseline)} | ${md(deterministic)} | ${md(
        semanticStatus
      )} | ${md(semantic)} |`
    );
  }
  push();
  const cc = summary.cleanControls;
  push(
    `- **Baseline deterministic false-positive rate:** ${cc.baselineFpPages}/${cc.pageCount} pages (${pct(
      cc.baselineFpPages,
      cc.pageCount
    )}); total raw axe violation nodes: ${cc.baselineFpFindings}.`
  );
  push(
    `- **SensePatch deterministic false-positive rate:** ${cc.deterministicFpPages}/${cc.pageCount} pages (${pct(
      cc.deterministicFpPages,
      cc.pageCount
    )}); total deterministic findings: ${cc.deterministicFpFindings}.`
  );
  if (cc.semanticEvaluatedPages > 0) {
    push(
      `- **Semantic false-positive rate:** ${cc.semanticFpPages}/${cc.semanticEvaluatedPages} clean pages with ≥1 failing gate (${pct(
        cc.semanticFpPages,
        cc.semanticEvaluatedPages
      )}); gate-level ${cc.semanticTotalFailingGates}/${cc.semanticTotalGates} gates failed (${pct(
        cc.semanticTotalFailingGates,
        cc.semanticTotalGates
      )}).`
    );
    if (cc.semanticFailingGateDetails.length) {
      push();
      push("| Clean semantic false positive | Gate | Probability | Reason | Evidence |");
      push("| --- | --- | ---: | --- | --- |");
      for (const d of cc.semanticFailingGateDetails) {
        push(
          `| \`${d.caseId}\` | \`${d.gateId}\` | ${
            typeof d.probability === "number"
              ? `${Math.round(d.probability * 100)}%`
              : "—"
          } | ${truncate(d.reason, 160)} | ${truncate(d.evidence ?? "—", 120)} |`
        );
      }
    }
  } else {
    push(
      `- **Semantic false-positive rate:** not measured (semantic API status: ${
        health.configured ? "blocked/unavailable" : "unconfigured"
      }).`
    );
  }
  push();

  push("## 6. Closed-loop repair verification (curated subset)");
  push();
  if (repair.length === 0) {
    push(
      SKIP_REPAIR
        ? "Repair verification skipped via `BENCHMARK_SKIP_REPAIR=1`."
        : "Repair verification did not run."
    );
  } else {
    push("| Case | Category | Turns | Final compile status | Models used | Final Code Issues | Final Keyboard Traps | Functional preservation | Final semantic failing gates | Repair latency | Outcome |");
    push("| --- | --- | ---: | --- | --- | ---: | ---: | --- | --- | ---: | --- |");
    for (const r of repair) {
      const models = Array.from(
        new Set(r.turns.map((t) => t.model).filter(Boolean))
      ).join(", ");
      const lastStatus = r.turns.length
        ? r.turns[r.turns.length - 1].status
        : "not attempted";
      const functional = r.functionalRegressionCheck
        ? r.functionalRegressionCheck.passed
          ? "passed"
          : `**failed** (${Object.entries(r.functionalRegressionCheck.checks)
              .filter(([, v]) => !v)
              .map(([k]) => k)
              .join(", ") || "unknown"})`
        : "not run";
      const sem = r.finalSemantic
        ? r.finalSemantic.status === "ok"
          ? r.finalSemantic.failingGateIds.length
            ? r.finalSemantic.failingGateIds.join("; ")
            : "0"
          : `${r.finalSemantic.status}${
              r.finalSemantic.error ? `: ${truncate(r.finalSemantic.error, 60)}` : ""
            }`
        : "—";
      const outcome = r.passed
        ? "**PASS**"
        : `**FAIL**${r.failureReason ? ` — ${truncate(r.failureReason, 120)}` : ""}`;
      push(
        `| \`${r.caseId}\` | ${r.category} | ${r.turnsUsed} | ${md(
          lastStatus
        )} | ${md(models || "—")} | ${r.finalCodeIssues.length} | ${
          r.finalFocusTraps.length
        } | ${md(functional)} | ${md(sem)} | ${fmtSec(r.repairLatencySec)} | ${md(
          outcome
        )} |`
      );
    }
    push();
    const rs = summary.repair;
    push(
      `- **Repair pass rate:** ${rs.passed}/${rs.total} curated cases (${pct(
        rs.passed,
        rs.total
      )})${rs.blocked ? `; ${rs.blocked} blocked by unconfigured/failed compile API` : ""}.`
    );
    push(
      `- **Repair pass definition:** Code Issues = 0, Keyboard Traps = 0, and functional preservation passed.`
    );
    push();
    push("### Functional snapshot comparison (baseline → after)");
    push();
    push("| Case | Forms | Buttons | Modals | Visible words | Runtime errors | Checks | Passed |");
    push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of repair) {
      const fc = r.functionalRegressionCheck;
      if (!fc || !fc.baseline || !fc.after) {
        push(`| \`${r.caseId}\` | — | — | — | — | — | — | no |`);
        continue;
      }
      const b = fc.baseline;
      const a = fc.after;
      const failedChecks = Object.entries(fc.checks)
        .filter(([, ok]) => !ok)
        .map(([k]) => k);
      push(
        `| \`${r.caseId}\` | ${b.formCount} → ${a.formCount} | ${b.buttonCount} → ${
          a.buttonCount
        } | ${b.modalCount} → ${a.modalCount} | ${b.visibleWordCount} → ${
          a.visibleWordCount
        } | ${b.runtimeErrorCount} → ${a.runtimeErrorCount} | ${
          failedChecks.length ? `failed: ${failedChecks.join(", ")}` : "all 5 true"
        } | ${fc.passed ? "yes" : "**no**"} |`
      );
    }
  }
  push();

  push("## 7. Latency");
  push();
  const lat = summary.latency;
  push("| Metric | n | Median | Min | Max | Definition |");
  push("| --- | ---: | ---: | ---: | ---: | --- |");
  push(
    `| Baseline raw axe run | ${cases.length} | ${fmtMs(lat.rawAxeMs)} | ${fmtMs(
      lat.rawAxeMinMs
    )} | ${fmtMs(lat.rawAxeMaxMs)} | Browser-reported \`axe.run\` duration on raw case HTML |`
  );
  push(
    `| Harness deterministic audit wall | ${cases.length} | ${fmtMs(
      lat.harnessWallMs
    )} | ${fmtMs(lat.harnessWallMinMs)} | ${fmtMs(
      lat.harnessWallMaxMs
    )} | srcdoc assignment → real \`AUDIT_RESULT\` postMessage in headless Chromium |`
  );
  push(
    `| Semantic API server latency | ${summary.semanticApi.ok} | ${fmtMs(
      lat.semanticLatencyMs
    )} | ${fmtMs(lat.semanticLatencyMinMs)} | ${fmtMs(
      lat.semanticLatencyMaxMs
    )} | Server-reported \`latencyMs\` on successful live \`/api/audit-semantic\` responses |`
  );
  push(
    `| SensePatch end-to-end audit wall | ${lat.endToEndCount} | ${fmtMs(
      lat.endToEndMs
    )} | ${fmtMs(lat.endToEndMinMs)} | ${fmtMs(
      lat.endToEndMaxMs
    )} | Harness wall + screenshot capture + browser semantic fetch wall (successful semantic cases) |`
  );
  push(
    `| Closed-loop repair latency | ${lat.repairLatencyCount} | ${fmtSec(
      lat.repairMedianSec
    )} | ${fmtSec(lat.repairMinSec)} | ${fmtSec(
      lat.repairMaxSec
    )} | First compile request → final re-audit/semantic verification (curated attempted cases) |`
  );
  push();

  push("## 8. Live API observations and failure disclosures");
  push();
  const sa = summary.semanticApi;
  push(
    `- **Semantic API status:** health configured = \`${health.configured}\`; attempted = ${sa.callsAttempted}; ok = ${sa.ok}; errors = ${sa.errors}; blocked/unconfigured = ${sa.blocked}; cache hits = ${sa.cacheHits}; models = ${
      sa.models.length ? sa.models.map((m) => `\`${m}\``).join(", ") : "none"
    }.`
  );
  push(
    `- **Token telemetry (successful calls):** median input tokens = ${
      sa.inputTokensMedian ?? "N/A"
    }; median output tokens = ${sa.outputTokensMedian ?? "N/A"}.`
  );
  push(
    `- **Network calls observed in Chromium:** ${Object.entries(meta.networkCountsTotal)
      .filter(([p]) => p.startsWith("/api/") || p === "/axe.min.js")
      .map(([p, n]) => `\`${p}\` = ${n}`)
      .join(", ")}. TTS calls to \`${SHRED_ENDPOINT}\`: **${
      meta.networkCountsTotal[SHRED_ENDPOINT] || 0
    }** (never invoked by this benchmark).`
  );
  push();

  push("### Explicit failures and blockers observed in this run");
  push();
  const failureLines = [];
  const missedBroken = cases.filter(
    (c) => c.kind === "broken" && !c.detection.sensePatchFullDetected
  );
  if (missedBroken.length) {
    failureLines.push(
      `- **SensePatch full-recall misses (${missedBroken.length}):** ${missedBroken
        .map((c) => `\`${c.id}\` (${c.detection.expectedId})`)
        .join(", ")}.`
    );
  } else {
    failureLines.push("- **SensePatch full-recall misses:** none among the 20 broken cases.");
  }
  if (summary.cleanControls.deterministicFpPages > 0) {
    const ids = cases
      .filter(
        (c) =>
          c.kind === "clean" &&
          ((c.harness?.violations || []).length > 0 ||
            (c.harness?.focusTraps || []).length > 0)
      )
      .map((c) => `\`${c.id}\``);
    failureLines.push(
      `- **Clean-control deterministic false positives:** ${summary.cleanControls.deterministicFpPages} page(s) — ${ids.join(", ")}.`
    );
  } else {
    failureLines.push("- **Clean-control deterministic false positives:** 0 pages.");
  }
  if (summary.cleanControls.semanticFailingGateDetails.length) {
    failureLines.push(
      `- **Clean-control semantic false positives:** ${summary.cleanControls.semanticFailingGateDetails
        .map((d) => `\`${d.caseId}\` → \`${d.gateId}\``)
        .join(", ")} (full reasons/evidence in section 5 and JSON).`
    );
  } else if (summary.cleanControls.semanticEvaluatedPages > 0) {
    failureLines.push("- **Clean-control semantic false positives:** 0 gates failed.");
  } else {
    failureLines.push(
      "- **Clean-control semantic false positives:** not measured because live semantic calls were unavailable."
    );
  }
  if (sa.errorDetails.length) {
    failureLines.push(
      `- **Semantic API errors:** ${sa.errorDetails
        .map(
          (e) =>
            `\`${e.caseId}\` HTTP ${e.httpStatus} (${truncate(e.error || "unknown", 100)})`
        )
        .join("; ")}.`
    );
  } else {
    failureLines.push("- **Semantic API errors:** none.");
  }
  if (repair.length) {
    const failedRepair = repair.filter((r) => !r.passed);
    if (failedRepair.length) {
      failureLines.push(
        `- **Repair failures (${failedRepair.length}/${repair.length}):** ${failedRepair
          .map(
            (r) =>
              `\`${r.caseId}\` (${r.outcome}${
                r.failureReason ? `: ${truncate(r.failureReason, 120)}` : ""
              })`
          )
          .join("; ")}.`
      );
    } else {
      failureLines.push("- **Repair failures:** none among the curated subset.");
    }
    const repairBlocked = repair.filter((r) => r.outcome === "blocked");
    if (repairBlocked.length) {
      failureLines.push(
        `- **Repair blocked:** ${repairBlocked.map((r) => `\`${r.caseId}\``).join(", ")}.`
      );
    }
    const residualSemantic = repair.filter(
      (r) => (r.finalSemantic?.failingGateIds || []).length > 0
    );
    if (residualSemantic.length) {
      failureLines.push(
        `- **Residual semantic gates after deterministic repair pass (disclosed separately; not part of the Code Issues = 0 / Keyboard Traps = 0 / functional preservation pass criteria):** ${residualSemantic
          .map(
            (r) =>
              `\`${r.caseId}\` → ${r.finalSemantic.failingGateIds
                .map((id) => `\`${id}\``)
                .join(", ")}`
          )
          .join("; ")}.`
      );
    } else {
      failureLines.push(
        "- **Residual semantic gates after repair:** none among curated cases."
      );
    }
  } else if (SKIP_REPAIR) {
    failureLines.push("- **Repair verification:** skipped via `BENCHMARK_SKIP_REPAIR=1`.");
  }
  const browserErrors = cases.filter(
    (c) =>
      (c.pageErrors?.length || 0) > 0 ||
      (c.consoleErrors?.length || 0) > 0 ||
      (c.harness?.pageErrors?.length || 0) > 0 ||
      (c.harness?.consoleErrors?.length || 0) > 0 ||
      c.harness?.screenshotError
  );
  if (browserErrors.length) {
    failureLines.push(
      `- **Browser/runtime diagnostics:** ${browserErrors
        .map((c) => `\`${c.id}\``)
        .join(", ")} (details in JSON).`
    );
  } else {
    failureLines.push(
      "- **Browser/runtime diagnostics:** 0 page errors, 0 console errors, and no screenshot failures during case evaluation."
    );
  }
  for (const line of failureLines) push(line);
  push();
  push(
    "**Known methodological limits (not hidden by the numbers above):** single measured run per case; live semantic gates are probabilistic model outputs and can vary between runs; baseline is raw axe-core with the listed tag set only; the benchmark measures detection of the declared expected barrier per case and does not claim exhaustive WCAG conformance. If the working tree was dirty at run time, the source SHA-256 fingerprints above identify the exact code measured even though no commit SHA exists yet for those edits."
  );
  push();

  push("## 9. Reproducibility");
  push();
  push("PowerShell-safe sequence:");
  push();
  push("```powershell");
  push("npm install");
  push("npm run lint");
  push("npm test");
  push("npm run build");
  push("npm run start   # keep this server running in one terminal");
  push("```");
  push();
  push("In a second PowerShell terminal (from the repo root):");
  push();
  push("```powershell");
  push("npm run benchmark");
  push("```");
  push();
  push(
    "- Default base URL: `http://localhost:3000` (override with `BENCHMARK_BASE_URL`). Optional controls: `BENCHMARK_SEMANTIC_PACING_MS` (default 1200), `BENCHMARK_COMPILE_PACING_MS` (default 400), `BENCHMARK_SKIP_REPAIR=1`."
  );
  push(
    "- Requires a server-only `GEMINI_API_KEY` configured for the local server (for example in `.env.local`); the benchmark itself never reads `.env*` or the key value, and checks `/api/health` only for a boolean `configured` flag. If unconfigured, semantic/repair results are marked blocked rather than invented."
  );
  push(
    "- Outputs overwritten by each run: `benchmark/results.json`, `BENCHMARK.md`, and the marked `BENCHMARK:START/END` block in `README.md`. Re-run after committing to record a clean commit identity."
  );
  push();
  return lines.join("\n");
}

function generateReadmeSummary(results) {
  const { meta, summary } = results;
  const o = summary.overallRecall;
  const cc = summary.cleanControls;
  const rs = summary.repair;
  const lat = summary.latency;
  const sa = summary.semanticApi;
  const semanticNote = meta.health.configured
    ? `${sa.ok}/${sa.callsAttempted} live calls ok${sa.errors ? `, ${sa.errors} errors` : ""}`
    : "blocked (server API unconfigured)";
  return [
    "<!-- BENCHMARK:START -->",
    "### SensePatch 25-Case Benchmark (measured)",
    "",
    `Run: ${meta.generatedAt} · Commit \`${meta.codeIdentity.shortHead}\`${
      meta.codeIdentity.dirty ? " (working tree dirty; fingerprints in BENCHMARK.md)" : ""
    } · [Full methodology, evidence, failures, and reproducibility](BENCHMARK.md)`,
    "",
    "| Metric | axe-core alone | SensePatch + Gemini |",
    "| --- | ---: | ---: |",
    `| Detection recall (20 broken cases) | ${o.baseline}/${o.total} (${pct(
      o.baseline,
      o.total
    )}) | ${o.full}/${o.total} (${pct(o.full, o.total)}) |`,
    `| Clean-control deterministic false-positive rate (5 pages) | ${cc.baselineFpPages}/${cc.pageCount} (${pct(
      cc.baselineFpPages,
      cc.pageCount
    )}) | ${cc.deterministicFpPages}/${cc.pageCount} (${pct(
      cc.deterministicFpPages,
      cc.pageCount
    )}) |`,
    `| Clean-control semantic false positives (5 pages) | — | ${cc.semanticEvaluatedPages > 0 ? `${cc.semanticFpPages}/${cc.semanticEvaluatedPages} pages (${pct(cc.semanticFpPages, cc.semanticEvaluatedPages)}); ${cc.semanticTotalFailingGates}/${cc.semanticTotalGates} gates` : "N/A (semantic unavailable)"} |`,
    `| Closed-loop repair pass rate (6 curated cases) | — | ${rs.passed}/${rs.total} (${pct(
      rs.passed,
      rs.total
    )}) |`,
    "",
    `- Semantic API: ${semanticNote}; ${sa.cacheHits} cache hits; TTS calls: 0.`,
    `- Latency medians: ${fmtMs(lat.rawAxeMs)} raw axe · ${fmtMs(
      lat.harnessWallMs
    )} harness audit · ${fmtMs(lat.semanticLatencyMs)} semantic API · ${fmtMs(
      lat.endToEndMs
    )} end-to-end audit; ${fmtSec(lat.repairMedianSec)} repair.`,
    "- Reproduce locally: run `npm run build`, then `npm run start`, then `npm run benchmark` in another PowerShell terminal (details: [BENCHMARK.md](BENCHMARK.md)).",
    "<!-- BENCHMARK:END -->",
  ].join("\n");
}

function updateReadme(readme, block) {
  const startMarker = "<!-- BENCHMARK:START -->";
  const endMarker = "<!-- BENCHMARK:END -->";
  const start = readme.indexOf(startMarker);
  const end = readme.indexOf(endMarker);
  if (start !== -1 && end !== -1 && end > start) {
    return (
      readme.slice(0, start) +
      block +
      readme.slice(end + endMarker.length)
    );
  }
  const base = readme.replace(/\s+$/, "");
  return `${base}\n\n## Reproducible 25-Case Benchmark\n\n${block}\n`;
}

async function main() {
  if (BENCHMARK_CASES.length !== 25) {
    throw new Error(`Expected 25 cases, found ${BENCHMARK_CASES.length}`);
  }
  const ids = BENCHMARK_CASES.map((c) => c.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error("Duplicate benchmark case IDs detected.");
  }
  const brokenCount = BENCHMARK_CASES.filter((c) => c.kind === "broken").length;
  const cleanCount = BENCHMARK_CASES.filter((c) => c.kind === "clean").length;
  if (brokenCount !== 20 || cleanCount !== 5) {
    throw new Error(`Expected 20 broken + 5 clean cases, got ${brokenCount} + ${cleanCount}`);
  }

  console.log(`[benchmark] base URL: ${BASE_URL}`);
  let healthRes;
  try {
    healthRes = await fetch(`${BASE_URL}/api/health`);
  } catch (err) {
    throw new Error(
      `Cannot reach ${BASE_URL}/api/health. Start the local server first (npm run start). ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!healthRes.ok) {
    throw new Error(`GET ${BASE_URL}/api/health returned HTTP ${healthRes.status}`);
  }
  const healthJson = await healthRes.json();
  const health = { configured: Boolean(healthJson.configured) };
  console.log(`[benchmark] server health configured: ${health.configured}`);

  const axeRes = await fetch(`${BASE_URL}/axe.min.js`);
  if (!axeRes.ok) {
    throw new Error(`GET ${BASE_URL}/axe.min.js returned HTTP ${axeRes.status}`);
  }
  const axeSource = await axeRes.text();
  if (!axeSource || axeSource.length < 1000) {
    throw new Error("Local /axe.min.js response was unexpectedly empty.");
  }
  const axeSha256 = sha256(axeSource);

  const { buildSandboxedSrcdoc, harnessSha256 } = await loadHarnessBuilder();
  const codeIdentity = getCodeIdentity();
  const semanticPacer = createPacer(SEMANTIC_PACING_MS);
  const compilePacer = createPacer(COMPILE_PACING_MS);

  const browser = await chromium.launch({ headless: true });
  const browserVersion = browser.version();
  const context = await browser.newContext({
    viewport: { width: 1024, height: 720 },
    deviceScaleFactor: 1,
  });
  const networkCounts = {};
  context.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(BASE_URL)) return;
    try {
      const pathname = new URL(url).pathname;
      networkCounts[pathname] = (networkCounts[pathname] || 0) + 1;
    } catch {
      // ignore malformed request URLs
    }
  });

  const records = [];
  let axeVersion = null;
  let networkCountsDetection = null;

  try {
    console.log("[benchmark] running 25-case detection (raw axe + harness + live semantic)...");
    for (let i = 0; i < BENCHMARK_CASES.length; i += 1) {
      const caseDef = BENCHMARK_CASES[i];
      const prefix = `[${String(i + 1).padStart(2, "0")}/25] ${caseDef.id}`;
      process.stdout.write(`${prefix} ... `);

      const rawStart = Date.now();
      const baseline = await runRawAxeCase(context, BASE_URL, caseDef);
      const rawWallMs = Date.now() - rawStart;
      if (!axeVersion && baseline.raw.version) axeVersion = baseline.raw.version;

      let harnessEval = null;
      let semantic = null;
      const flowStart = Date.now();
      try {
        harnessEval = await runHarnessCase({
          context,
          baseUrl: BASE_URL,
          html: caseDef.html,
          axeSource,
          buildSandboxedSrcdoc,
          captureScreenshot: true,
        });
        if (health.configured) {
          const semanticFetch = await fetchSemanticOnPage(
            harnessEval.page,
            buildSemanticPayload({
              audit: harnessEval.audit,
              screenshotBase64: harnessEval.screenshotBase64,
              htmlHash: `${RUN_NONCE}:${caseDef.id}:initial`,
            }),
            semanticPacer
          );
          semantic = normalizeSemantic(semanticFetch, { phase: "initial" });
        } else {
          semantic = {
            status: "blocked-unconfigured",
            httpStatus: 0,
            configured: false,
            model: null,
            latencyMs: null,
            wallMs: null,
            inputTokens: null,
            outputTokens: null,
            mode: null,
            cacheHit: false,
            gates: [],
            failingGateIds: [],
            overallScore: null,
            skippedGateCount: null,
            error: "Server /api/health reported configured=false; live semantic call not attempted.",
            phase: "initial",
          };
        }
      } finally {
        if (harnessEval) await harnessEval.page.close().catch(() => {});
      }
      const flowWallMs = Date.now() - flowStart;

      const audit = harnessEval.audit;
      const endToEndAuditMs =
        harnessEval.harnessWallMs +
        harnessEval.screenshotWallMs +
        (semantic && semantic.wallMs ? semantic.wallMs : 0);

      const detection = {
        expectedId: caseDef.expected?.id ?? null,
        baselineHits: caseDef.expected
          ? getBaselineMatch(caseDef.expected, baseline.raw)
          : [],
        deterministicHits: caseDef.expected
          ? getDeterministicSensePatchEvidence(caseDef.expected, audit)
          : [],
        semanticHits: caseDef.expected ? getSemanticMatch(caseDef.expected, semantic) : [],
      };
      detection.baselineDetected = detection.baselineHits.length > 0;
      detection.sensePatchDeterministicDetected = detection.deterministicHits.length > 0;
      detection.sensePatchFullDetected =
        detection.sensePatchDeterministicDetected || detection.semanticHits.length > 0;

      const record = {
        id: caseDef.id,
        title: caseDef.title,
        category: caseDef.category,
        kind: caseDef.kind,
        htmlSha256: sha256(caseDef.html),
        htmlBytes: Buffer.byteLength(caseDef.html, "utf8"),
        expected: caseDef.expected
          ? {
              id: caseDef.expected.id,
              description: caseDef.expected.description,
              baselineAxeRules: caseDef.expected.baselineAxeRules,
              semanticGateIds: caseDef.expected.semanticGateIds,
              harness: caseDef.expected.harness,
            }
          : null,
        baselineAxe: {
          ...summarizeRawAxe(baseline.raw),
          wallMs: rawWallMs,
          pageErrors: baseline.pageErrors,
          consoleErrors: baseline.consoleErrors,
        },
        harness: {
          ...summarizeAudit(audit),
          rawAudit: audit,
          harnessWallMs: harnessEval.harnessWallMs,
          screenshotBytes: harnessEval.screenshotBytes,
          screenshotSha256: harnessEval.screenshotBase64
            ? sha256(Buffer.from(harnessEval.screenshotBase64, "base64"))
            : null,
          screenshotWallMs: harnessEval.screenshotWallMs,
          screenshotError: harnessEval.screenshotError,
          pageErrors: harnessEval.pageErrors,
          consoleErrors: harnessEval.consoleErrors,
        },
        semantic,
        flowWallMs,
        endToEndAuditMs,
        detection,
      };
      records.push(record);

      const detSummary = `rawAxe=${detection.baselineDetected ? "hit" : "miss"} deterministic=${
        detection.sensePatchDeterministicDetected ? "hit" : "miss"
      } semantic=${detection.semanticHits.length ? "hit" : "miss"} (${semantic.status})`;
      console.log(detSummary);
    }

    networkCountsDetection = { ...networkCounts };

    const repair = [];
    if (!SKIP_REPAIR && health.configured) {
      console.log(
        `[benchmark] running closed-loop repair on ${REPAIR_SUBSET_IDS.length} curated cases...`
      );
      const apiPageInfo = await openApiPage(context, BASE_URL);
      try {
        for (const caseId of REPAIR_SUBSET_IDS) {
          const caseDef = getCaseById(caseId);
          const baseRecord = records.find((r) => r.id === caseId);
          process.stdout.write(`[repair] ${caseId} ... `);
          const repairResult = await runRepairCase({
            caseDef,
            baseRecord,
            context,
            baseUrl: BASE_URL,
            axeSource,
            buildSandboxedSrcdoc,
            semanticPacer,
            compilePacer,
            apiPageInfo,
            healthConfigured: health.configured,
          });
          repair.push(repairResult);
          console.log(
            `${repairResult.passed ? "PASS" : "FAIL"} (${repairResult.turnsUsed} turn(s), ${repairResult.repairLatencySec}s, outcome=${repairResult.outcome})`
          );
        }
      } finally {
        await apiPageInfo.page.close().catch(() => {});
        console.log(
          `[benchmark] repair API page errors: ${apiPageInfo.pageErrors.length}, console errors: ${apiPageInfo.consoleErrors.length}`
        );
      }
    } else if (SKIP_REPAIR) {
      console.log("[benchmark] repair skipped via BENCHMARK_SKIP_REPAIR=1");
    } else {
      console.log(
        "[benchmark] server API unconfigured — repair verification blocked and recorded as not run"
      );
      for (const caseId of REPAIR_SUBSET_IDS) {
        const caseDef = getCaseById(caseId);
        repair.push({
          caseId,
          category: caseDef.category,
          attempted: false,
          outcome: "blocked",
          passed: false,
          turnsUsed: 0,
          turns: [],
          finalCodeIssues: [],
          finalFocusTraps: [],
          finalSemantic: null,
          functionalRegressionCheck: null,
          repairLatencySec: null,
          failureReason:
            "Server /api/health reported configured=false; repair verification not attempted.",
        });
      }
    }

    const networkCountsTotal = { ...networkCounts };
    const summary = computeSummary(records, repair, networkCountsTotal);
    const meta = {
      generatedAt: GENERATED_AT,
      baseUrl: BASE_URL,
      runNonce: RUN_NONCE,
      health,
      codeIdentity,
      sourceHashes: {
        "src/lib/iframe-harness.ts": harnessSha256,
        "public/axe.min.js": axeSha256,
      },
      runtime: {
        node: process.version,
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        chromiumVersion: browserVersion,
        axeVersion: axeVersion || "unknown",
      },
      settings: {
        axeTags: AXE_TAGS,
        semanticPacingMs: SEMANTIC_PACING_MS,
        compilePacingMs: COMPILE_PACING_MS,
        skipRepair: SKIP_REPAIR,
      },
      networkCountsDetection,
      networkCountsTotal,
    };

    // Strip duplicate raw audit copies from results.json; summarized evidence remains.
    const jsonRecords = records.map((r) => {
      const harnessRest = { ...r.harness };
      delete harnessRest.rawAudit;
      return {
        ...r,
        harness: harnessRest,
      };
    });
    const resultsForJson = { meta, summary, cases: jsonRecords, repair };
    const resultsForDocs = { meta, summary, cases: records, repair };

    const benchmarkMd = generateBenchmarkMarkdown(resultsForDocs);
    const readmeBlock = generateReadmeSummary(resultsForDocs);

    fs.writeFileSync(
      path.join(ROOT, "benchmark", "results.json"),
      `${JSON.stringify(resultsForJson, null, 2)}\n`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(ROOT, "BENCHMARK.md"),
      `${benchmarkMd}\n`,
      "utf8"
    );
    const readmePath = path.join(ROOT, "README.md");
    const currentReadme = fs.readFileSync(readmePath, "utf8");
    fs.writeFileSync(readmePath, updateReadme(currentReadme, readmeBlock), "utf8");

    console.log("[benchmark] wrote benchmark/results.json, BENCHMARK.md, README.md");
    console.log(
      `[benchmark] recall: axe ${summary.overallRecall.baseline}/${summary.overallRecall.total} (${pct(
        summary.overallRecall.baseline,
        summary.overallRecall.total
      )}) vs SensePatch full ${summary.overallRecall.full}/${
        summary.overallRecall.total
      } (${pct(summary.overallRecall.full, summary.overallRecall.total)})`
    );
    console.log(
      `[benchmark] clean deterministic FP: axe ${summary.cleanControls.baselineFpPages}/5, SensePatch ${summary.cleanControls.deterministicFpPages}/5; semantic FP pages ${summary.cleanControls.semanticFpPages}/${summary.cleanControls.semanticEvaluatedPages}`
    );
    console.log(
      `[benchmark] repair pass: ${summary.repair.passed}/${summary.repair.total} (${pct(
        summary.repair.passed,
        summary.repair.total
      )}); TTS calls: ${networkCountsTotal[SHRED_ENDPOINT] || 0}`
    );
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error("[benchmark] fatal:", err instanceof Error ? err.stack || err.message : err);
  process.exitCode = 1;
});
