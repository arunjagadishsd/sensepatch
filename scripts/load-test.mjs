#!/usr/bin/env node

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const CONCURRENCY = Number(process.env.CONCURRENCY || 20);

const COMPACT_PAYLOAD = {
  compactA11yTree: [
    "html[no-lang]",
    "main > h1: Utility Aid Application",
    "form > input[type=text][no-label]",
    "button[no-name]",
    "a: Click here",
    "img[alt='chart1.png']",
    "div[role=dialog] > div.close: x",
  ].join("\n"),
  presetId: "municipal-aid",
  htmlHash: "load-test-compact-v1",
};

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Math.round(sorted[idx] * 100) / 100;
}

async function timedFetch(url, init) {
  const start = performance.now();
  try {
    const res = await fetch(url, init);
    const bodyText = await res.text();
    const latencyMs = performance.now() - start;
    let json = null;
    try {
      json = JSON.parse(bodyText);
    } catch {
      // Non-JSON responses (HTML on `/`) are expected.
    }
    return { ok: res.ok, status: res.status, latencyMs, json, error: null };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: performance.now() - start,
      json: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runSession(sessionIndex) {
  const home = await timedFetch(`${BASE_URL}/`, { method: "GET" });
  const health = await timedFetch(`${BASE_URL}/api/health`, { method: "GET" });
  const audit = await timedFetch(`${BASE_URL}/api/audit-semantic`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(COMPACT_PAYLOAD),
  });
  return { sessionIndex, home, health, audit };
}

function summarizeEndpoint(name, results) {
  const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const statusCounts = new Map();
  let networkErrors = 0;
  for (const r of results) {
    if (r.status === 0) {
      networkErrors += 1;
    } else {
      statusCounts.set(r.status, (statusCounts.get(r.status) || 0) + 1);
    }
  }
  const c429 = statusCounts.get(429) || 0;
  const c500 = statusCounts.get(500) || 0;
  const statuses = Array.from(statusCounts.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([code, count]) => `${code}:${count}`)
    .join(", ");

  console.log(
    `[${name}] count=${results.length} p50=${percentile(latencies, 50)}ms p95=${percentile(latencies, 95)}ms statuses={${statuses || "none"}} networkErrors=${networkErrors} 429=${c429} 500=${c500}`
  );
  return { c429, c500, networkErrors };
}

async function main() {
  console.log(
    `SensePatch load test: ${CONCURRENCY} concurrent judge sessions against ${BASE_URL}`
  );

  // Quick pre-flight health check to report configured mode honestly.
  const preflight = await timedFetch(`${BASE_URL}/api/health`, { method: "GET" });
  if (preflight.status === 0) {
    console.error(
      `FATAL: Could not reach ${BASE_URL}/api/health (${preflight.error}). Start the server before running load tests.`
    );
    process.exit(1);
  }
  const configured = Boolean(preflight.json && preflight.json.configured === true);
  console.log(
    `Server mode: ${configured ? "KEYED (configured: true)" : "UNKEYED (configured: false)"}`
  );

  const burstStart = performance.now();
  const sessions = await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) => runSession(i))
  );
  const totalMs = Math.round(performance.now() - burstStart);

  const homeStats = summarizeEndpoint(
    "GET /",
    sessions.map((s) => s.home)
  );
  const healthStats = summarizeEndpoint(
    "GET /api/health",
    sessions.map((s) => s.health)
  );
  const auditStats = summarizeEndpoint(
    "POST /api/audit-semantic",
    sessions.map((s) => s.audit)
  );

  const total429 = homeStats.c429 + healthStats.c429 + auditStats.c429;
  const total500 = homeStats.c500 + healthStats.c500 + auditStats.c500;
  const totalNetErr =
    homeStats.networkErrors + healthStats.networkErrors + auditStats.networkErrors;

  console.log(
    `Completed ${CONCURRENCY} sessions (${CONCURRENCY * 3} requests) in ${totalMs}ms.`
  );

  if (total429 > 0 || total500 > 0 || totalNetErr > 0) {
    console.error(
      `FAIL: 429=${total429}, 500=${total500}, networkErrors=${totalNetErr}`
    );
    process.exit(1);
  }

  console.log("PASS: 0% HTTP 429 and 0% HTTP 500 across all concurrent sessions.");
}

main().catch((err) => {
  console.error("Load test crashed:", err);
  process.exit(1);
});
