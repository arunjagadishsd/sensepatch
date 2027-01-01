#!/usr/bin/env node
/**
 * SensePatch Universal MCP Server (Zero-Dependency Node ESM, stdio JSON-RPC 2.0)
 *
 * Works across Google Antigravity, Claude Code, Cursor, Codex, Windsurf,
 * and VS Code Copilot with zero extra package installs.
 */

import readline from "node:readline";

const API_BASE = (
  process.env.SENSEPATCH_API_URL ||
  "https://sensepatch.arunjagadishsd-843.workers.dev"
).replace(/\/+$/, "");

const TOOLS = [
  {
    name: "sensepatch_health",
    description:
      "Check whether the live SensePatch backend is reachable and configured with GEMINI_API_KEY.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "sensepatch_audit_html",
    description:
      "Audit an HTML snippet or document across 28 atomic WCAG 2.2 AA semantic gates using Gemini Decision 2 (zero output tokens).",
    inputSchema: {
      type: "object",
      properties: {
        html: {
          type: "string",
          description: "Raw HTML document or component snippet to audit.",
        },
        presetId: {
          type: "string",
          description: "Optional preset identifier for caching.",
        },
      },
      required: ["html"],
      additionalProperties: false,
    },
  },
  {
    name: "sensepatch_compile_patch",
    description:
      "Compile a visually faithful, WCAG 2.2 AA patched HTML document and unified .diff using Gemini Helium over the stateful Interactions API.",
    inputSchema: {
      type: "object",
      properties: {
        html: {
          type: "string",
          description: "Source HTML to repair.",
        },
        failureReport: {
          type: "string",
          description: "Optional deterministic verification failure report for Turn 2+ self-repair.",
        },
        previousInteractionId: {
          type: "string",
          description: "Optional previous_interaction_id from a prior compile turn.",
        },
        turn: {
          type: "number",
          description: "Repair turn number (1-5). Defaults to 1.",
        },
      },
      required: ["html"],
      additionalProperties: false,
    },
  },
  {
    name: "sensepatch_screen_reader_tts",
    description:
      "Synthesize neural screen-reader narration for a barrier or element announcement via Gemini 3.8 Flash TTS.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Screen-reader announcement text (max 2000 chars).",
        },
        includeBase64: {
          type: "boolean",
          description: "Include full base64 WAV audio in response (default false to save tokens).",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
];

function extractCompactA11yTree(html) {
  const langMatch = html.match(/<html[^>]*\blang\s*=\s*["']([^"']*)["']/i);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const lines = [
    `html[lang="${langMatch?.[1] || "MISSING"}"] title="${(titleMatch?.[1] || "MISSING").replace(/\s+/g, " ").trim().slice(0, 40)}"`,
  ];
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");
  for (const m of stripped.matchAll(/<(a|button|h[1-3])\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
    if (lines.join("\n").length >= 940) break;
    const tag = m[1].toLowerCase();
    const aria = m[2].match(/\baria-label\s*=\s*["']([^"']*)["']/i)?.[1];
    const txt = m[3].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const name = (aria || txt).slice(0, 40);
    const flag =
      tag === "button" && !name
        ? " [NAMELESS]"
        : tag === "a" && /^(click here|here|read more|learn more|more|link)$/i.test(name)
          ? " [AMBIGUOUS]"
          : "";
    lines.push(`- ${tag}: "${name}"${flag}`);
  }
  for (const m of stripped.matchAll(/<img\b([^>]*)>/gi)) {
    if (lines.join("\n").length >= 940) break;
    const alt = m[1].match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] ?? null;
    const flag =
      alt === null
        ? " [NO_ALT]"
        : /\.(png|jpe?g|gif|webp|svg)$/i.test(alt.trim())
          ? " [FILENAME_ALT]"
          : "";
    lines.push(`- img: "${(alt ?? "").slice(0, 40)}"${flag}`);
  }
  return lines.join("\n").slice(0, 1000);
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function ok(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function toolText(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

async function callTool(name, args = {}) {
  if (name === "sensepatch_health") {
    const res = await fetch(`${API_BASE}/api/health`);
    const data = await res.json();
    return toolText({ apiBase: API_BASE, httpStatus: res.status, ...data }, !res.ok);
  }

  if (name === "sensepatch_audit_html") {
    const html = String(args.html || "");
    if (!html.trim()) return toolText({ error: "html is required" }, true);
    const compactA11yTree = extractCompactA11yTree(html);
    const res = await fetch(`${API_BASE}/api/audit-semantic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        compactA11yTree,
        presetId: args.presetId,
      }),
    });
    const data = await res.json();
    return toolText({ httpStatus: res.status, ...data }, !res.ok);
  }

  if (name === "sensepatch_compile_patch") {
    const html = String(args.html || "");
    if (!html.trim()) return toolText({ error: "html is required" }, true);
    const compactA11yTree = extractCompactA11yTree(html);
    const auditRes = await fetch(`${API_BASE}/api/audit-semantic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ compactA11yTree }),
    });
    const auditData = await auditRes.json();
    const res = await fetch(`${API_BASE}/api/compile-patch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        html,
        semanticGateIds: auditData.failingGateIds || [],
        compactA11yTree,
        failureReport: args.failureReport,
        previousInteractionId: args.previousInteractionId,
        turn: args.turn ?? 1,
      }),
    });
    const data = await res.json();
    return toolText({ httpStatus: res.status, ...data }, !res.ok);
  }

  if (name === "sensepatch_screen_reader_tts") {
    const text = String(args.text || "");
    if (!text.trim()) return toolText({ error: "text is required" }, true);
    const res = await fetch(`${API_BASE}/api/screen-reader-tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text.slice(0, 2000) }),
    });
    const data = await res.json();
    const audioBytes = data.audioBase64
      ? Math.floor((data.audioBase64.length * 3) / 4)
      : 0;
    const summary = {
      httpStatus: res.status,
      configured: data.configured,
      model: data.model,
      mimeType: data.mimeType,
      latencyMs: data.latencyMs,
      audioBytes,
      fallback: data.fallback,
      reason: data.reason,
      ...(args.includeBase64 ? { audioBase64: data.audioBase64 } : {}),
    };
    return toolText(summary, !res.ok);
  }

  return toolText({ error: `Unknown tool: ${name}` }, true);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    fail(null, -32700, "Parse error");
    return;
  }

  const { id, method, params } = req;
  if (method === "initialize") {
    ok(id, {
      protocolVersion: params?.protocolVersion || "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "sensepatch-mcp", version: "1.0.0" },
    });
    return;
  }
  if (method === "notifications/initialized" || method === "initialized") {
    return;
  }
  if (method === "ping") {
    ok(id, {});
    return;
  }
  if (method === "tools/list") {
    ok(id, { tools: TOOLS });
    return;
  }
  if (method === "tools/call") {
    try {
      const result = await callTool(params?.name, params?.arguments);
      ok(id, result);
    } catch (err) {
      ok(
        id,
        toolText(
          { error: err instanceof Error ? err.message : String(err) },
          true
        )
      );
    }
    return;
  }
  if (id !== undefined && id !== null) {
    fail(id, -32601, `Method not found: ${method}`);
  }
});
