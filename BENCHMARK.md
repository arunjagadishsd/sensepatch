# SensePatch 25-Case Accessibility Benchmark

Generated: 2027-01-01T13:29:29.802Z

- **Code revision:** HEAD `ee71edbe44275475ac762ace11f06b9f53b9edc3` (commit date 2027-01-01T17:51:33+05:30)
- **Working tree at run time:** **dirty** — tracked modifications: `M README.md`, `M package.json`, `M src/components/SensePatchStudio.tsx`, `M src/lib/iframe-harness.ts`, `M src/types/audit.ts`, `M tests/unit/iframe-harness.test.ts`
- **Source fingerprint (SHA-256):** `713ae75347d98339d93928e852b9d39e7d6e9d6357f231cf768a7641dfd68198` (`src/lib/iframe-harness.ts`), `c54bcff6e1f7432585039387087633aadb5153b67dd140c4d0a6aa11f34015fc` (`benchmark/cases.mjs`), `cb6b100a07b29b275d41e093edcb4a428e7d2ca9dbfee84ae7cff61398c5c5e5` (`benchmark/run-benchmark.mjs`); all file hashes are in `benchmark/results.json`.
- **Runtime:** Node `v26.3.0`, Playwright Chromium `161.0.8219.4`, axe-core `4.14.1`, platform `win32 10.0.26300 x64`, base URL `http://localhost:3000`
- **Server API configured (from `/api/health`):** `true`
- **Run nonce:** `f3d4c423ff2c`
- **Machine-readable evidence:** `benchmark/results.json` (observed violations, traps, compact a11y trees, semantic gate outputs, repair turns, functional snapshots).

## 1. Case set and ground truth

The benchmark contains **25 independent, self-contained HTML documents** (`benchmark/cases.mjs`): **20 broken cases** across 6 categories and **5 clean negative controls**. No case loads external URLs or contains medical advice. Expected barriers are authored independently of detector output.

| Category | Broken cases | Clean controls |
| --- | ---: | ---: |
| modal | 4 | 0 |
| clickable | 3 | 0 |
| color | 3 | 0 |
| alt | 4 | 0 |
| links-forms | 3 | 0 |
| structure | 3 | 0 |
| clean | 0 | 5 |
| **Total** | **20** | **5** |

## 2. Exact measurement methodology

### Baseline: raw axe-core only

- Playwright headless Chromium loads each case HTML directly (no harness, no overlays) and injects local `/axe.min.js` served by the running app. `axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } })` is called in the browser. Only raw axe violations are counted.

### SensePatch: actual harness + real live semantic endpoint

- `src/lib/iframe-harness.ts` is transpiled at run time from the working tree and `buildSandboxedSrcdoc(html, axeSource)` builds the exact production srcdoc (harness overlay, local axe source, runtime-error capture, behavioral probes).
- The srcdoc is rendered in a Chromium iframe with `sandbox="allow-scripts"`. The harness runs its own initial audit; the benchmark waits for the real `AUDIT_RESULT` postMessage in the browser.
- A real PNG screenshot of the rendered iframe is captured in Chromium and sent with `compactA11yTree` and `features` to the real local `/api/audit-semantic` endpoint via same-origin browser `fetch()`, matching the Studio's multimodal request shape. Each run/case uses a unique `htmlHash` (`${RUN_NONCE}:<caseId>:...`) so latency measurements are live, not stale LRU cache hits.
- Semantic requests are paced with at least **1200 ms** between starts (clean rate pacing). The screen-reader TTS endpoint is never called (see network count below).
- A case counts as **SensePatch deterministic** when a barrier-specific axe/harness violation, focus-trap predicate, explicit compact-tree signal, or focus-node flag matches the expected barrier. A case counts as **SensePatch full** when deterministic matches **or** a live semantic gate relevant to that barrier is in `failingGateIds`.
- **Expected relevant issue matching:** unrelated axe rules, unrelated semantic gates, or generic non-empty findings never count toward recall. The per-case expected rules/gates/predicates are declared in `benchmark/cases.mjs`.

### Clean-control false positives

- **Baseline deterministic FP:** any raw axe violation on a clean page. **SensePatch deterministic FP:** any harness/axe violation or focus trap on a clean page. **Semantic FP:** any failing semantic gate on a clean page (page-level rate and gate-level rate reported separately).

### Closed-loop repair verification

- Curated subset (one broken case per category): `modal-escape-blocked`, `clickable-div-card`, `color-status-dots`, `alt-filename-svg`, `ambiguous-links`, `heading-skip`.
- Each case calls the real local `/api/compile-patch` from the browser, hot-reloads the returned `patchedHtml` into a fresh harness iframe, and re-audits in Chromium for up to 3 turns (feeding remaining deterministic findings back as `failureReport` on repair turns). Compile requests are paced with at least **400 ms** between starts.
- **Repair pass** requires all three: final Code Issues (`violations.length`) = 0, final Keyboard Traps (`focusTraps.length`) = 0, and `functionalRegressionCheck.passed === true` using the same rules as Studio: `runtimeErrorCount === 0`, `formCount >= baseline.formCount`, `buttonCount >= baseline.buttonCount`, `modalCount >= baseline.modalCount`, and `visibleWordCount >= floor(baseline.visibleWordCount * 0.7)`.

### Latency definitions

- **Raw axe ms:** browser-reported `axe.run` duration inside each raw baseline page. **Harness audit wall ms:** wall clock from assigning `iframe.srcdoc` until the real `AUDIT_RESULT` arrives. **Semantic API ms:** server-reported `latencyMs` on successful live `/api/audit-semantic` responses (browser fetch wall ms also stored in JSON). **End-to-end audit ms:** harness audit wall + screenshot capture wall + semantic browser fetch wall for cases with a successful semantic response. **Repair latency s:** wall clock per curated case from first compile request to final re-audit/semantic check.

## 3. Detection recall (20 broken cases)

| Category | Broken n | axe-core alone detected | axe-core recall | SensePatch deterministic (axe + probe) | SensePatch full (+ live Gemini) | SensePatch recall | Gain over axe |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| modal | 4 | 0/4 | 0.0% | 4/4 | 4/4 | 100.0% | 100.0 pp |
| clickable | 3 | 0/3 | 0.0% | 3/3 | 3/3 | 100.0% | 100.0 pp |
| color | 3 | 0/3 | 0.0% | 1/3 | 3/3 | 100.0% | 100.0 pp |
| alt | 4 | 1/4 | 25.0% | 4/4 | 4/4 | 100.0% | 75.0 pp |
| links-forms | 3 | 1/3 | 33.3% | 3/3 | 3/3 | 100.0% | 66.7 pp |
| structure | 3 | 3/3 | 100.0% | 3/3 | 3/3 | 100.0% | 0.0 pp |
| **Overall** | **20** | **5/20** | **25.0%** | **18/20** | **20/20** | **100.0%** | **75.0 pp** |

## 4. Per-case expected-barrier evidence (broken cases)

| Case | Category | Expected barrier | Baseline raw axe match | SensePatch deterministic evidence | Live semantic relevant failing gates | Full detected? |
| --- | --- | --- | --- | --- | --- | --- |
| `modal-escape-blocked` | modal | Dialog ignores the Escape key, so keyboard users cannot dismiss it. | — | focusTrap:#rules-dialog(blocksEscape) | focus_escape_dismissal (2%); focus_no_modal_trap (20%) | yes |
| `modal-tab-trap` | modal | Dialog intercepts Tab while offering only one focusable control, trapping keyboard focus. | — | focusTrap:#tab-dialog(blocksTabEscape) | focus_no_modal_trap (21%) | yes |
| `modal-nonfocusable-close-div` | modal | Dialog close control cannot receive keyboard focus. | — | focusTrap:#close-dialog(hasFocusableClose=false) | focus_close_control_focusable (1%) | yes |
| `modal-negative-tabindex-close` | modal | Dialog close button exists but tabindex=-1 keeps it out of the keyboard order. | — | focusTrap:#minus-dialog(hasFocusableClose=false) | focus_close_control_focusable (1%) | yes |
| `clickable-div-card` | clickable | A plan card responds to mouse clicks but is not keyboard reachable or semantic. | — | violation:non-semantic-clickable; tree:[NON-SEMANTIC-CLICKABLE] | icon_interactive_semantics (1%) | yes |
| `clickable-span-action` | clickable | A span acts as a menu toggle but cannot be focused or activated by keyboard. | — | violation:non-semantic-clickable; tree:[NON-SEMANTIC-CLICKABLE] | icon_interactive_semantics (1%) | yes |
| `clickable-li-step` | clickable | A list item opens a review step on click but is not a keyboard operable control. | — | violation:non-semantic-clickable; tree:[NON-SEMANTIC-CLICKABLE] | icon_interactive_semantics (3%) | yes |
| `color-status-dots` | color | Status meaning is encoded only in colored dots with no text or shape alternative. | — | tree:status-dots x3 [COLOR-ONLY] | color_only_status_cue (1%) | yes |
| `color-form-error` | color | Invalid input state relies solely on a red border with no text or ARIA error state. | — | — | color_only_form_error (3%) | yes |
| `color-deadline-urgency` | color | Urgency of a renewal cutoff is conveyed only by red color and weight, not by explicit wording. | — | — | color_only_deadline_urgency (5%) | yes |
| `alt-filename-svg` | alt | The chart's alt text is a filename instead of a description of the data. | — | tree:[FILENAME-ALT] | alt_no_filename_text (0%); alt_meaningful_visual_info (1%) | yes |
| `alt-generic-svg` | alt | The chart's alt text says only 'image', providing no equivalent information. | — | tree:img alt="image" | alt_no_generic_placeholder (0%); alt_meaningful_visual_info (1%) | yes |
| `alt-missing-svg` | alt | The chart has no alt attribute at all. | image-alt (1 node) | violation:image-alt; tree:[NO-ALT] | alt_meaningful_visual_info (1%) | yes |
| `alt-empty-svg` | alt | An informative chart is marked with empty alt text, hiding its content from screen readers. | — | tree:[NO-ALT] | alt_meaningful_visual_info (1%) | yes |
| `ambiguous-links` | links-forms | Vague link labels ('Click here', repeated 'Read more') do not describe their destinations. | — | tree:[AMBIGUOUS]; focusNode:isAmbiguousLink:body > main > ul > li:nth-of-type(1) > a | link_ambiguous_text (0%); link_generic_learn_more (1%) | yes |
| `unlabeled-text-input` | links-forms | The full-name input has no label, aria-label, or aria-labelledby. | label (1 node) | violation:label; tree:[NAMELESS]; focusNode:isNameless:#full-name | cognitive_label_comprehension (27%) | yes |
| `placeholder-only-input` | links-forms | The account number field has no persistent label and only a disappearing placeholder. | — | tree:[placeholder-only]; focusNode:isNameless:#account-number | cognitive_label_comprehension (41%) | yes |
| `missing-landmarks` | structure | No main, header, or footer landmark exists around the primary content. | region (1 node); landmark-one-main (1 node) | violation:region; violation:landmark-one-main; tree:landmarks: NONE | hierarchy_landmark_coherence (2%) | yes |
| `heading-skip` | structure | Section headings jump from h1 to h3, skipping the h2 level. | heading-order (1 node) | violation:heading-order | hierarchy_heading_semantics (41%) | yes |
| `low-contrast-notice` | structure | An informational notice has text contrast far below 4.5:1. | color-contrast (1 node) | violation:color-contrast | color_muted_hint_legibility (1%) | yes |

## 5. Clean negative controls (5 pages)

| Clean case | Baseline raw axe violations | SensePatch deterministic findings | Semantic status | Failing semantic gates |
| --- | --- | --- | --- | --- |
| `clean-informational` | 0 | 0 | ok (gemini-decision-2) | 0 |
| `clean-form` | 0 | 0 | ok (gemini-decision-2) | 0 |
| `clean-apg-dialog` | 0 | 0 | ok (gemini-decision-2) | 0 |
| `clean-chart-alt` | 0 | 0 | ok (gemini-decision-2) | alt_meaningful_visual_info |
| `clean-status-cards` | 0 | 0 | ok (gemini-decision-2) | 0 |

- **Baseline deterministic false-positive rate:** 0/5 pages (0.0%); total raw axe violation nodes: 0.
- **SensePatch deterministic false-positive rate:** 0/5 pages (0.0%); total deterministic findings: 0.
- **Semantic false-positive rate:** 1/5 clean pages with ≥1 failing gate (20.0%); gate-level 1/57 gates failed (1.8%).

| Clean semantic false positive | Gate | Probability | Reason | Evidence |
| --- | --- | ---: | --- | --- |
| `clean-chart-alt` | `alt_meaningful_visual_info` | 20% | Essential visual details are missing from accessible names or captions. (20% compliant) | — |

## 6. Closed-loop repair verification (curated subset)

| Case | Category | Turns | Final compile status | Models used | Final Code Issues | Final Keyboard Traps | Functional preservation | Final semantic failing gates | Repair latency | Outcome |
| --- | --- | ---: | --- | --- | ---: | ---: | --- | --- | ---: | --- |
| `modal-escape-blocked` | modal | 1 | verified | gemini-4-hydrogen | 0 | 0 | passed | focus_escape_dismissal | 9.83 s | **PASS** |
| `clickable-div-card` | clickable | 2 | verified | gemini-4-hydrogen, gemini-helium | 0 | 0 | passed | 0 | 19.79 s | **PASS** |
| `color-status-dots` | color | 1 | verified | gemini-4-hydrogen | 0 | 0 | passed | 0 | 9.48 s | **PASS** |
| `alt-filename-svg` | alt | 1 | verified | gemini-4-hydrogen | 0 | 0 | passed | alt_meaningful_visual_info | 13.25 s | **PASS** |
| `ambiguous-links` | links-forms | 1 | verified | gemini-4-hydrogen | 0 | 0 | passed | focus_logical_order | 7.95 s | **PASS** |
| `heading-skip` | structure | 1 | verified | gemini-4-hydrogen | 0 | 0 | passed | 0 | 6.76 s | **PASS** |

- **Repair pass rate:** 6/6 curated cases (100.0%).
- **Repair pass definition:** Code Issues = 0, Keyboard Traps = 0, and functional preservation passed.

### Functional snapshot comparison (baseline → after)

| Case | Forms | Buttons | Modals | Visible words | Runtime errors | Checks | Passed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `modal-escape-blocked` | 0 → 0 | 2 → 2 | 1 → 1 | 59 → 59 | 0 → 0 | all 5 true | yes |
| `clickable-div-card` | 0 → 0 | 0 → 1 | 0 → 0 | 30 → 33 | 0 → 0 | all 5 true | yes |
| `color-status-dots` | 0 → 0 | 0 → 0 | 0 → 0 | 24 → 27 | 0 → 0 | all 5 true | yes |
| `alt-filename-svg` | 0 → 0 | 0 → 0 | 0 → 0 | 27 → 27 | 0 → 0 | all 5 true | yes |
| `ambiguous-links` | 0 → 0 | 0 → 0 | 0 → 0 | 49 → 43 | 0 → 0 | all 5 true | yes |
| `heading-skip` | 0 → 0 | 0 → 0 | 0 → 0 | 52 → 52 | 0 → 0 | all 5 true | yes |

## 7. Latency

| Metric | n | Median | Min | Max | Definition |
| --- | ---: | ---: | ---: | ---: | --- |
| Baseline raw axe run | 25 | 60 ms | 48 ms | 1143 ms | Browser-reported `axe.run` duration on raw case HTML |
| Harness deterministic audit wall | 25 | 238 ms | 214 ms | 257 ms | srcdoc assignment → real `AUDIT_RESULT` postMessage in headless Chromium |
| Semantic API server latency | 25 | 457 ms | 361 ms | 710 ms | Server-reported `latencyMs` on successful live `/api/audit-semantic` responses |
| SensePatch end-to-end audit wall | 25 | 865 ms | 767 ms | 1126 ms | Harness wall + screenshot capture + browser semantic fetch wall (successful semantic cases) |
| Closed-loop repair latency | 6 | 9.66 s | 6.76 s | 19.79 s | First compile request → final re-audit/semantic verification (curated attempted cases) |

## 8. Live API observations and failure disclosures

- **Semantic API status:** health configured = `true`; attempted = 25; ok = 25; errors = 0; blocked/unconfigured = 0; cache hits = 0; models = `gemini-decision-2`.
- **Token telemetry (successful calls):** median input tokens = 1770; median output tokens = 0.
- **Network calls observed in Chromium:** `/axe.min.js` = 25, `/api/audit-semantic` = 31, `/api/compile-patch` = 7. TTS calls to `/api/screen-reader-tts`: **0** (never invoked by this benchmark).

### Explicit failures and blockers observed in this run

- **SensePatch full-recall misses:** none among the 20 broken cases.
- **Clean-control deterministic false positives:** 0 pages.
- **Clean-control semantic false positives:** `clean-chart-alt` → `alt_meaningful_visual_info` (full reasons/evidence in section 5 and JSON).
- **Semantic API errors:** none.
- **Repair failures:** none among the curated subset.
- **Residual semantic gates after deterministic repair pass (disclosed separately; not part of the Code Issues = 0 / Keyboard Traps = 0 / functional preservation pass criteria):** `modal-escape-blocked` → `focus_escape_dismissal`; `alt-filename-svg` → `alt_meaningful_visual_info`; `ambiguous-links` → `focus_logical_order`.
- **Browser/runtime diagnostics:** 0 page errors, 0 console errors, and no screenshot failures during case evaluation.

**Known methodological limits (not hidden by the numbers above):** single measured run per case; live semantic gates are probabilistic model outputs and can vary between runs; baseline is raw axe-core with the listed tag set only; the benchmark measures detection of the declared expected barrier per case and does not claim exhaustive WCAG conformance. If the working tree was dirty at run time, the source SHA-256 fingerprints above identify the exact code measured even though no commit SHA exists yet for those edits.

## 9. Reproducibility

PowerShell-safe sequence:

```powershell
npm install
npm run lint
npm test
npm run build
npm run start   # keep this server running in one terminal
```

In a second PowerShell terminal (from the repo root):

```powershell
npm run benchmark
```

- Default base URL: `http://localhost:3000` (override with `BENCHMARK_BASE_URL`). Optional controls: `BENCHMARK_SEMANTIC_PACING_MS` (default 1200), `BENCHMARK_COMPILE_PACING_MS` (default 400), `BENCHMARK_SKIP_REPAIR=1`.
- Requires a server-only `GEMINI_API_KEY` configured for the local server (for example in `.env.local`); the benchmark itself never reads `.env*` or the key value, and checks `/api/health` only for a boolean `configured` flag. If unconfigured, semantic/repair results are marked blocked rather than invented.
- Outputs overwritten by each run: `benchmark/results.json`, `BENCHMARK.md`, and the marked `BENCHMARK:START/END` block in `README.md`. Re-run after committing to record a clean commit identity.

