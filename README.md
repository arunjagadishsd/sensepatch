# SensePatch — Live Accessibility Compiler

**Live Demo (no login required):** https://sensepatch.arunjagadishsd-843.workers.dev

**SensePatch** is a zero-login, live accessibility compiler that detects both deterministic and semantic WCAG 2.2 AA barriers inside a sandboxed HTML preview, lets you experience them through sensory lenses and a Tab-focus walker, and compiles verified unified `.diff` patches with a closed-loop repair cycle.

## Why SensePatch Exists

- **95.9% failure rate** — According to the WebAIM Million 2026 report, 95.9% of home pages still fail automated WCAG checks, and automated rule engines alone miss critical semantic barriers (color-only indicators, ambiguous link text, deceptive icons, filename `alt` text, and real JavaScript focus traps).
- **April 26, 2027 deadline** — Public entities and civic portals face the federal **ADA Title II** web and mobile accessibility compliance deadline requiring conformance with **WCAG 2.2 Level AA**.

SensePatch closes the gap between static linters and real human accessibility by pairing deterministic browser verification (`axe-core` + a live focus-trap engine) with atomic semantic evaluation (`gemini-decision-2`), multi-turn patch compilation (`gemini-helium` via the Interactions API), and native screen-reader audio synthesis (`gemini-3.8-flash-tts`).

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser Studio (Next.js 16 + React 19)"]
    Iframe["Sandboxed Live iframe\n(srcdoc + Vision Lenses)"]
    Axe["axe-core 4.14.1\n(WCAG 2.2 AA Rules)"]
    Trap["Focus-Order & Focus-Trap Engine\n(Tab / Escape Probes + A11y Tree)"]
    Diff["Verified Diff & Export\n(.diff / .html / .json)"]
  end

  subgraph Server["Next.js App Router API (Server-Only Key)"]
    Decision["POST /api/audit-semantic\ngemini-decision-2\n(28 Atomic Gates, <=950 Input Tok)"]
    Patch["POST /api/compile-patch\ngemini-helium Interactions API\n(429/503 Cascade + Self-Repair)"]
    TTS["POST /api/screen-reader-tts\ngemini-3.8-flash-tts\n(Web Speech Fallback)"]
  end

  Iframe --> Axe
  Iframe --> Trap
  Axe --> Decision
  Trap -->|"Compact A11y Tree (<=270 tok)"| Decision
  Decision --> Patch
  Patch -->|"Hot-Reload Patched HTML\n(Turns 1-3 via previous_interaction_id)"| Iframe
  Patch --> Diff
  Trap --> TTS
```

## Gemini Models Used (Dec 2026)

SensePatch strictly uses the following server-side models via `@google/genai` (`v1beta`):

| Role | Model ID | Purpose |
| --- | --- | --- |
| Semantic Gate Engine | `gemini-decision-2` | Evaluates 28 atomic `noul` and `score` WCAG 2.2 AA gates with calibrated probabilities and `0` output tokens. |
| Primary Patch Compiler | `gemini-helium` | Multi-turn Interactions API (`store: true`, `previous_interaction_id`) generating structured patches. |
| Fallback Tier 1 | `gemini-4-hydrogen` | Automatic cascade fallback on HTTP 429/503. |
| Fallback Tier 2 | `gemini-3.5-flash-lite` | Low-latency cascade fallback on HTTP 429/503. |
| Fallback Tier 3 | `gemma-4-31b-it` | Open-weight fallback with automatic prompt trimming (`<= 2,500` tokens). |
| Fallback Tier 4 | `gemma-4-26b-a4b-it` | Final cascade fallback with automatic prompt trimming (`<= 2,500` tokens). |
| Screen-Reader Voice | `gemini-3.8-flash-tts` | Synthesizes verbatim focus-node announcements with instant Web Speech fallback. |

When `GEMINI_API_KEY` is unset, SensePatch runs honestly in **Local Mode** (`configured: false`): no scores or latencies are fabricated, while the sandboxed preview, `axe-core` audit, focus-trap detector, sensory lenses, diff viewer, and Web Speech synthesis remain 100% live.

## Open-Source Dependencies

- **axe-core** (`^4.14.1`) — Deterministic WCAG 2.2 AA rule engine served same-origin from `/axe.min.js`.
- **Next.js** (`16.5.3`) & **React** (`19.3.1`) — Full-stack App Router framework.
- **Tailwind CSS** (`4.3.3`) — Utility-first dark developer-tool styling.
- **diff** (`^10.0.1`) — Unified patch generation (`createTwoFilesPatch`).
- **Zod** (`^4.6.7`) — Strict runtime schema validation for API requests and model outputs.
- **Lucide React** (`^1.98.0`) — Crisp UI iconography.

## Local Setup (PowerShell-Safe)

```powershell
npm install; npm run dev
```

Open `http://localhost:3000`. To enable live Gemini semantic gates, patch compilation, and neural TTS, copy `.env.example` to `.env.local` and set `GEMINI_API_KEY`.

### Verification Commands

```powershell
# Unit tests (Vitest)
npm test

# End-to-end tests (Playwright headless Chromium, requires server running)
npm run test:e2e

# Concurrent burst load test (20 parallel judge sessions, requires server running)
npm run test:load
```

## 4 Ways to Use SensePatch

1. **Web Studio (Zero Install):** Open https://sensepatch.arunjagadishsd-843.workers.dev in any browser (no login required).
2. **Chrome Extension (Manifest V3 — Any Live Site / SPA):** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select [`extension/`](extension/). Audits the real rendered DOM of any tab, projects live sensory lenses, plays screen-reader audio, and compiles `.diff` patches.
3. **CLI & GitHub Action (CI / Terminal):**
   ```powershell
   node cli/sensepatch.mjs health
   node cli/sensepatch.mjs audit tests/fixtures/sample-broken.html --fail-on-error
   node cli/sensepatch.mjs fix path/to/page.html --diff-out patch.diff
   ```
   Copy [`examples/github-action/sensepatch-a11y.yml`](examples/github-action/sensepatch-a11y.yml) into `.github/workflows/` to gate PRs automatically.
4. **Universal MCP Server & Cross-Harness Agent Skill (Antigravity, Claude Code, Cursor, Codex, Windsurf, VS Code Copilot):**
   - Install skill: `npx skills add arunjagadishsd/sensepatch` (ships [`skills/sensepatch/SKILL.md`](skills/sensepatch/SKILL.md)).
   - Zero-dependency stdio MCP server (`mcp/server.mjs`):
     ```json
     {
       "mcpServers": {
         "sensepatch": {
           "command": "node",
           "args": ["/ABSOLUTE/PATH/TO/sensepatch/mcp/server.mjs"],
           "env": {
             "SENSEPATCH_API_URL": "https://sensepatch.arunjagadishsd-843.workers.dev"
           }
         }
       }
     }
     ```

## Deploying to Cloudflare Workers (`vinext`)

SensePatch runs on Cloudflare Workers using [`vinext`](https://github.com/cloudflare/vinext) + `@cloudflare/vite-plugin`:

```powershell
# 1. Build the Cloudflare Workers bundle (RSC + SSR + client assets)
npm run build:vinext

# 2. Preview locally inside workerd (copy .env.local to .dev.vars for local secrets)
npm run dev:vinext

# 3. Deploy to Cloudflare Workers
npm run deploy:vinext
```

Set your server-only `GEMINI_API_KEY` secret in Cloudflare (never commit `.env.local` or `.dev.vars`):

```powershell
npx cf workers secrets update GEMINI_API_KEY --worker sensepatch --type secret_text --text <YOUR_KEY>
```

Verify live status via `GET /api/health` (returns `{ "configured": true }` or `{ "configured": false }` without exposing any secret details). `next.config.ts` and `npm run build` also remain intact if you ever want to run or host on Node/Vercel.

## Reproducible 25-Case Benchmark

<!-- BENCHMARK:START -->
### SensePatch 25-Case Benchmark (measured)

Run: 2027-01-01T13:29:29.802Z · Commit `ee71edb` (working tree dirty; fingerprints in BENCHMARK.md) · [Full methodology, evidence, failures, and reproducibility](BENCHMARK.md)

| Metric | axe-core alone | SensePatch + Gemini |
| --- | ---: | ---: |
| Detection recall (20 broken cases) | 5/20 (25.0%) | 20/20 (100.0%) |
| Clean-control deterministic false-positive rate (5 pages) | 0/5 (0.0%) | 0/5 (0.0%) |
| Clean-control semantic false positives (5 pages) | — | 1/5 pages (20.0%); 1/57 gates |
| Closed-loop repair pass rate (6 curated cases) | — | 6/6 (100.0%) |

- Semantic API: 25/25 live calls ok; 0 cache hits; TTS calls: 0.
- Latency medians: 60 ms raw axe · 238 ms harness audit · 457 ms semantic API · 865 ms end-to-end audit; 9.66 s repair.
- Reproduce locally: run `npm run build`, then `npm run start`, then `npm run benchmark` in another PowerShell terminal (details: [BENCHMARK.md](BENCHMARK.md)).
<!-- BENCHMARK:END -->
