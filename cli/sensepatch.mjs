#!/usr/bin/env node
/**
 * SensePatch CLI — Audit & auto-patch HTML files for WCAG 2.2 AA compliance
 * using the live SensePatch Cloudflare Worker (Gemini Decision 2 + Helium).
 *
 * Usage:
 *   sensepatch health [--api <url>]
 *   sensepatch audit <file.html> [--json] [--fail-on-error] [--api <url>]
 *   sensepatch fix <file.html> [--write] [--out <file>] [--diff-out <file>] [--json] [--api <url>]
 */

import fs from "node:fs";
import path from "node:path";

const DEFAULT_API_URL =
  process.env.SENSEPATCH_API_URL ||
  "https://sensepatch.arunjagadishsd-843.workers.dev";

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] || "--help";
  const flags = {
    api: DEFAULT_API_URL,
    json: false,
    failOnError: false,
    write: false,
    out: null,
    diffOut: null,
  };
  const positionals = [];

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--api" && args[i + 1]) {
      flags.api = args[++i];
    } else if (a === "--json") {
      flags.json = true;
    } else if (a === "--fail-on-error") {
      flags.failOnError = true;
    } else if (a === "--write" || a === "-w") {
      flags.write = true;
    } else if (a === "--out" && args[i + 1]) {
      flags.out = args[++i];
    } else if (a === "--diff-out" && args[i + 1]) {
      flags.diffOut = args[++i];
    } else if (a === "--help" || a === "-h") {
      return { command: "--help", flags, positionals };
    } else {
      positionals.push(a);
    }
  }

  flags.api = flags.api.replace(/\/+$/, "");
  return { command, flags, positionals };
}

function extractCompactA11yTree(html) {
  const langMatch = html.match(/<html[^>]*\blang\s*=\s*["']([^"']*)["']/i);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const lines = [
    `html[lang="${langMatch?.[1] || "MISSING"}"] title="${(titleMatch?.[1] || "MISSING").replace(/\s+/g, " ").trim().slice(0, 40)}"`,
  ];

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  const patterns = [
    { re: /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi, role: (m) => `h${m[1]}` },
    { re: /<a\b[^>]*>([\s\S]*?)<\/a>/gi, role: () => "a" },
    { re: /<button\b([^>]*)>([\s\S]*?)<\/button>/gi, role: () => "button" },
    { re: /<img\b([^>]*)>/gi, role: () => "img" },
    { re: /<input\b([^>]*)>/gi, role: () => "input" },
  ];

  for (const { re, role } of patterns) {
    let m;
    while ((m = re.exec(stripped)) !== null) {
      if (lines.join("\n").length >= 940) break;
      const r = role(m);
      if (r === "img") {
        const alt = m[1].match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] ?? null;
        const flag =
          alt === null
            ? " [NO_ALT]"
            : /\.(png|jpe?g|gif|webp|svg)$/i.test(alt.trim())
              ? " [FILENAME_ALT]"
              : "";
        lines.push(`- img: "${(alt ?? "").slice(0, 40)}"${flag}`);
      } else if (r === "input") {
        const aria = m[1].match(/\baria-label\s*=\s*["']([^"']*)["']/i)?.[1];
        const ph = m[1].match(/\bplaceholder\s*=\s*["']([^"']*)["']/i)?.[1];
        const flag = aria ? "" : " [UNLABELED]";
        lines.push(`- input: "${(aria || ph || "").slice(0, 40)}"${flag}`);
      } else if (r === "button") {
        const aria = m[1].match(/\baria-label\s*=\s*["']([^"']*)["']/i)?.[1];
        const txt = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const name = (aria || txt).slice(0, 40);
        lines.push(`- button: "${name}"${name ? "" : " [NAMELESS]"}`);
      } else {
        const txt = (m[2] || m[1] || "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 40);
        const flag =
          r === "a" && /^(click here|here|read more|learn more|more|link)$/i.test(txt)
            ? " [AMBIGUOUS]"
            : "";
        lines.push(`- ${r}: "${txt}"${flag}`);
      }
    }
  }

  return lines.join("\n").slice(0, 1000);
}

function printHelp() {
  console.log(`SensePatch CLI — Live WCAG 2.2 AA Accessibility Compiler

Usage:
  sensepatch health [--api <url>]
  sensepatch audit <file.html> [--json] [--fail-on-error] [--api <url>]
  sensepatch fix <file.html> [--write] [--out <file>] [--diff-out <file>] [--json] [--api <url>]

Env:
  SENSEPATCH_API_URL  Backend URL (default: ${DEFAULT_API_URL})
`);
}

async function cmdHealth(flags) {
  const res = await fetch(`${flags.api}/api/health`);
  const data = await res.json();
  if (flags.json) {
    console.log(JSON.stringify({ api: flags.api, status: res.status, ...data }, null, 2));
  } else {
    console.log(`SensePatch API: ${flags.api}`);
    console.log(`Status: HTTP ${res.status} | configured: ${data.configured}`);
  }
  process.exit(res.ok ? 0 : 1);
}

async function cmdAudit(flags, filePath) {
  if (!filePath) {
    console.error("Error: missing <file.html> argument.");
    process.exit(1);
  }
  const resolved = path.resolve(filePath);
  const html = fs.readFileSync(resolved, "utf8");
  const compactA11yTree = extractCompactA11yTree(html);

  const res = await fetch(`${flags.api}/api/audit-semantic`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ compactA11yTree }),
  });
  const data = await res.json();

  if (flags.json) {
    console.log(JSON.stringify({ file: filePath, ...data }, null, 2));
  } else {
    console.log(`\nSensePatch Audit: ${filePath}`);
    console.log(
      `Model: ${data.model} | Mode: ${data.mode} | Latency: ${data.latencyMs}ms | Output Tokens: ${data.outputTokens}`
    );
    const gates = Array.isArray(data.gates) ? data.gates : [];
    const failing = gates.filter((g) => !g.passed);
    console.log(`Gates: ${gates.length} total | ${gates.length - failing.length} pass | ${failing.length} fail\n`);
    for (const g of failing) {
      console.log(`  [FAIL] ${g.wcagCriterion}  ${g.label} — ${g.reason}`);
    }
    if (failing.length === 0) {
      console.log("  [PASS] All semantic WCAG 2.2 AA gates cleared.");
    }
  }

  if (!res.ok) process.exit(1);
  if (flags.failOnError && (data.failingGateIds?.length ?? 0) > 0) {
    process.exit(1);
  }
}

async function cmdFix(flags, filePath) {
  if (!filePath) {
    console.error("Error: missing <file.html> argument.");
    process.exit(1);
  }
  const resolved = path.resolve(filePath);
  const html = fs.readFileSync(resolved, "utf8");
  const compactA11yTree = extractCompactA11yTree(html);

  const auditRes = await fetch(`${flags.api}/api/audit-semantic`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ compactA11yTree }),
  });
  const auditData = await auditRes.json();

  const patchRes = await fetch(`${flags.api}/api/compile-patch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      html,
      semanticGateIds: auditData.failingGateIds || [],
      compactA11yTree,
      turn: 1,
    }),
  });
  const patchData = await patchRes.json();

  if (!patchRes.ok || patchData.status === "failed") {
    console.error(`Patch failed: ${patchData.error || patchData.summary}`);
    process.exit(1);
  }

  if (flags.write && patchData.patchedHtml) {
    fs.writeFileSync(resolved, patchData.patchedHtml, "utf8");
  } else if (flags.out && patchData.patchedHtml) {
    fs.writeFileSync(path.resolve(flags.out), patchData.patchedHtml, "utf8");
  }
  if (flags.diffOut && patchData.unifiedDiff) {
    fs.writeFileSync(path.resolve(flags.diffOut), patchData.unifiedDiff, "utf8");
  }

  if (flags.json) {
    console.log(JSON.stringify(patchData, null, 2));
  } else {
    console.log(`\nSensePatch Fix: ${filePath}`);
    console.log(`Model: ${patchData.model} | Latency: ${patchData.latencyMs}ms | Summary: ${patchData.summary}`);
    console.log("\n" + (patchData.unifiedDiff || "(no diff)"));
    if (flags.write) console.log(`\nWrote patched HTML to ${resolved}`);
    if (flags.out) console.log(`\nWrote patched HTML to ${path.resolve(flags.out)}`);
    if (flags.diffOut) console.log(`Wrote unified diff to ${path.resolve(flags.diffOut)}`);
  }
}

async function main() {
  const { command, flags, positionals } = parseArgs(process.argv);
  if (command === "--help" || command === "-h" || command === "help") {
    printHelp();
    return;
  }
  if (command === "health") return cmdHealth(flags);
  if (command === "audit") return cmdAudit(flags, positionals[0]);
  if (command === "fix") return cmdFix(flags, positionals[0]);

  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
