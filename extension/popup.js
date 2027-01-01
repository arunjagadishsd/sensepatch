const DEFAULT_API_URL = "https://sensepatch.arunjagadishsd-843.workers.dev";

const statusPill = document.getElementById("status-pill");
const auditBtn = document.getElementById("audit-btn");
const speakBtn = document.getElementById("speak-btn");
const patchBtn = document.getElementById("patch-btn");
const metricsEl = document.getElementById("metrics");
const findingsEl = document.getElementById("findings");
const diffPanel = document.getElementById("diff-panel");
const diffOut = document.getElementById("diff-out");
const copyDiffBtn = document.getElementById("copy-diff-btn");
const apiInput = document.getElementById("api-url");
const lensButtons = Array.from(document.querySelectorAll(".lens-btn"));

let lastAudit = null;
let lastSemantic = null;
let activeTabId = null;

function setStatus(text, tone = "") {
  statusPill.textContent = text;
  statusPill.className = tone ? `pill ${tone}` : "pill";
}

function getApiBase() {
  return (apiInput.value || DEFAULT_API_URL).trim().replace(/\/+$/, "");
}

chrome.storage.local.get(["sensepatchApiUrl"], (data) => {
  if (data.sensepatchApiUrl) apiInput.value = data.sensepatchApiUrl;
});

apiInput.addEventListener("change", () => {
  chrome.storage.local.set({ sensepatchApiUrl: getApiBase() });
});

async function captureResizedPng() {
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(null, { format: "png" });
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 360;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(undefined);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 512, 360);
        ctx.drawImage(img, 0, 0, 512, 360);
        const out = canvas.toDataURL("image/png");
        const comma = out.indexOf(",");
        resolve(comma === -1 ? undefined : out.slice(comma + 1));
      };
      img.onerror = () => resolve(undefined);
      img.src = dataUrl;
    });
  } catch {
    return undefined;
  }
}

async function injectAuditScripts(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["axe.min.js", "content-audit.js"],
  });
}

function renderFindings(audit, semantic) {
  findingsEl.innerHTML = "";
  const items = [];

  for (const trap of audit.focusTraps || []) {
    items.push({
      badge: "trap",
      warn: false,
      title: trap.title,
      desc: `${trap.description} (${trap.selector})`,
      selector: trap.selector,
    });
  }

  for (const v of audit.violations || []) {
    const selector = v.nodes?.[0]?.target?.join(" ") || "";
    items.push({
      badge: v.impact || "axe",
      warn: v.impact === "moderate" || v.impact === "minor",
      title: v.id,
      desc: `${v.help}${selector ? ` — ${selector}` : ""}`,
      selector,
    });
  }

  if (semantic?.gates?.length) {
    for (const g of semantic.gates.filter((gate) => !gate.passed).slice(0, 10)) {
      items.push({
        badge: g.wcagCriterion || "semantic",
        warn: true,
        title: g.label,
        desc: g.reason,
        selector: "",
      });
    }
  }

  if (items.length === 0) {
    findingsEl.innerHTML =
      '<div class="empty">Zero deterministic violations or semantic failures reported on this view.</div>';
    return;
  }

  for (const item of items) {
    const btn = document.createElement("button");
    btn.className = "item";
    btn.innerHTML = `<div class="item-title"><span>${escapeHtml(item.title)}</span><span class="badge ${item.warn ? "warn" : ""}">${escapeHtml(item.badge)}</span></div><div class="item-desc">${escapeHtml(item.desc)}</div>`;
    if (item.selector && activeTabId !== null) {
      btn.addEventListener("click", () => {
        chrome.scripting.executeScript({
          target: { tabId: activeTabId },
          func: (sel) => window.__sensepatchHighlight?.(sel),
          args: [item.selector],
        });
      });
    }
    findingsEl.appendChild(btn);
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

auditBtn.addEventListener("click", async () => {
  auditBtn.disabled = true;
  diffPanel.classList.add("hidden");
  setStatus("Auditing...");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab.");
    activeTabId = tab.id;

    await injectAuditScripts(tab.id);
    const [{ result: audit }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.__sensepatchAudit(),
    });
    lastAudit = audit;

    const imageBase64 = await captureResizedPng();
    const res = await fetch(`${getApiBase()}/api/audit-semantic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        compactA11yTree: audit.compactA11yTree,
        imageBase64,
        imageMimeType: imageBase64 ? "image/png" : undefined,
      }),
    });
    const semantic = await res.json();
    lastSemantic = semantic;

    metricsEl.classList.remove("hidden");
    document.getElementById("m-axe").textContent = String(audit.violations.length);
    document.getElementById("m-traps").textContent = String(audit.focusTraps.length);
    document.getElementById("m-sem").textContent = semantic.configured
      ? String(semantic.failingGateIds?.length ?? 0)
      : "local";
    document.getElementById("m-tok").textContent = semantic.configured
      ? String(semantic.outputTokens ?? 0)
      : "—";

    renderFindings(audit, semantic);
    speakBtn.disabled = false;
    patchBtn.disabled = false;
    setStatus(semantic.configured ? `${semantic.mode}` : "local-only", "ok");
  } catch (err) {
    setStatus("Error", "err");
    findingsEl.innerHTML = `<div class="empty">${escapeHtml(err.message || "Audit failed on this tab (chrome:// pages cannot be audited).")}</div>`;
  } finally {
    auditBtn.disabled = false;
  }
});

for (const btn of lensButtons) {
  btn.addEventListener("click", async () => {
    const lens = btn.dataset.lens;
    for (const b of lensButtons) b.classList.toggle("active", b === btn);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    await injectAuditScripts(tab.id);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (mode) => window.__sensepatchApplyLens?.(mode),
      args: [lens],
    });
  });
}

speakBtn.addEventListener("click", async () => {
  if (!lastAudit) return;
  const topViolation = lastAudit.violations[0]?.help || "No critical violations found";
  const trapNote = lastAudit.focusTraps.length
    ? ` Also found ${lastAudit.focusTraps.length} modal focus trap.`
    : "";
  const text = `SensePatch audit of ${lastAudit.title || "this page"}. Found ${lastAudit.violations.length} axe violations. Top issue: ${topViolation}.${trapNote}`;
  setStatus("Speaking...");
  try {
    const res = await fetch(`${getApiBase()}/api/screen-reader-tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text.slice(0, 500) }),
    });
    const data = await res.json();
    if (data.audioBase64 && data.mimeType) {
      const audio = new Audio(`data:${data.mimeType};base64,${data.audioBase64}`);
      await audio.play();
      setStatus("Gemini TTS", "ok");
    } else if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
      setStatus("Web Speech", "ok");
    }
  } catch {
    setStatus("TTS fallback", "err");
  }
});

patchBtn.addEventListener("click", async () => {
  if (!lastAudit) return;
  patchBtn.disabled = true;
  setStatus("Compiling...");
  try {
    const res = await fetch(`${getApiBase()}/api/compile-patch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        html: lastAudit.htmlSnapshot,
        violations: lastAudit.violations,
        focusTraps: lastAudit.focusTraps,
        semanticGateIds: lastSemantic?.failingGateIds || [],
        compactA11yTree: lastAudit.compactA11yTree,
        turn: 1,
      }),
    });
    const data = await res.json();
    if (!res.ok || data.status === "failed") {
      throw new Error(data.error || data.summary || "Patch compilation failed.");
    }
    diffOut.textContent = data.unifiedDiff || "(No diff generated)";
    diffPanel.classList.remove("hidden");
    setStatus("Diff ready", "ok");
  } catch (err) {
    setStatus("Patch error", "err");
    diffOut.textContent = err.message || "Patch compilation failed.";
    diffPanel.classList.remove("hidden");
  } finally {
    patchBtn.disabled = false;
  }
});

copyDiffBtn.addEventListener("click", async () => {
  await navigator.clipboard.writeText(diffOut.textContent || "");
  copyDiffBtn.textContent = "Copied!";
  setTimeout(() => {
    copyDiffBtn.textContent = "Copy .diff";
  }, 1500);
});
