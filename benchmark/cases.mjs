/**
 * 25 independent, self-contained accessibility benchmark cases.
 *
 * - 20 broken cases across 6 categories (4 + 3 + 3 + 4 + 3 + 3)
 * - 5 clean negative controls
 *
 * Every case contains its own HTML (no external network URLs, no medical advice).
 * Ground-truth expectations are authored independently from any detector output;
 * they describe the accessibility barrier that a human reviewer would expect.
 *
 * Matching contract used by run-benchmark.mjs:
 *   expected.baselineAxeRules -> raw axe-core rule IDs that demonstrate the barrier
 *   expected.harness          -> barrier-specific deterministic probe signals
 *   expected.semanticGateIds  -> barrier-relevant semantic gate IDs
 * Unrelated findings never count toward recall.
 */

function svgDataUri(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

const INLINE_CHART_SVG = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 150" width="420" height="150" role="img" aria-label="Bar chart of monthly library visits">
  <rect width="420" height="150" rx="8" fill="#f8fafc" stroke="#cbd5e1"></rect>
  <text x="16" y="24" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#0f172a">Monthly Library Visits</text>
  <line x1="36" y1="118" x2="396" y2="118" stroke="#64748b" stroke-width="1"></line>
  <rect x="64" y="78" width="58" height="40" rx="4" fill="#2563eb"></rect>
  <text x="93" y="70" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#1e3a8a">900</text>
  <text x="93" y="135" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">March</text>
  <rect x="176" y="58" width="58" height="60" rx="4" fill="#0284c7"></rect>
  <text x="205" y="50" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#0c4a6e">1,500</text>
  <text x="205" y="135" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">April</text>
  <rect x="288" y="38" width="58" height="80" rx="4" fill="#16a34a"></rect>
  <text x="317" y="30" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#14532d">2,100</text>
  <text x="317" y="135" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">May</text>
</svg>
`);

function documentShell({ title, body, style = "" }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.5; background: #ffffff; color: #111827; }
    main, header, footer, div, section { max-width: 720px; }
    h1 { margin-top: 0; font-size: 26px; line-height: 1.25; }
    h2 { margin-top: 20px; font-size: 19px; }
    p, li { font-size: 15px; }
    a { color: #1d4ed8; text-decoration: underline; }
    button { font: inherit; padding: 8px 14px; min-height: 34px; border: 1px solid #1f2937; border-radius: 6px; background: #1f2937; color: #ffffff; cursor: pointer; }
    input, select { font: inherit; padding: 8px 10px; border: 1px solid #6b7280; border-radius: 6px; background: #ffffff; color: #111827; }
    label { display: block; margin-bottom: 4px; font-weight: 600; }
    .field { margin-bottom: 14px; }
    .modal { border: 2px solid #1f2937; border-radius: 8px; padding: 16px; margin-top: 16px; background: #ffffff; }
    .modal-close { margin-right: 8px; }
    ${style}
  </style>
</head>
<body>
${body}
</body>
</html>`;
}

const MODAL_INTRO =
  "This page explains how appointment changes are reviewed. Read each section carefully before choosing an action so the right documents are ready for your visit. Staff can answer questions at the front desk during normal business hours.";

export const BENCHMARK_CASES = [
  // ---------------------------------------------------------------------------
  // 1. Modal keyboard traps & non-focusable close controls (4)
  // ---------------------------------------------------------------------------
  {
    id: "modal-escape-blocked",
    title: "Modal blocks Escape dismissal",
    category: "modal",
    kind: "broken",
    expected: {
      id: "modal-escape-blocked",
      description: "Dialog ignores the Escape key, so keyboard users cannot dismiss it.",
      baselineAxeRules: [],
      harness: {
        focusTrap: {
          selector: "#rules-dialog",
          blocksEscape: true,
          hasFocusableClose: true,
        },
        violationIds: [],
        treeIncludes: [],
        focusNodeFlag: null,
      },
      semanticGateIds: ["focus_escape_dismissal", "focus_no_modal_trap"],
    },
    html: documentShell({
      title: "Appointment Rescheduling",
      body: `<main>
  <h1>Appointment Rescheduling</h1>
  <p>${MODAL_INTRO}</p>
  <div id="rules-dialog" class="modal" role="dialog" aria-modal="true" aria-labelledby="rules-title">
    <h2 id="rules-title">Reschedule Rules</h2>
    <p>Appointments can be moved once without a fee. Please confirm the new date before continuing.</p>
    <button type="button" class="modal-close" id="rules-close">Close</button>
    <button type="button" id="rules-agree">I Understand</button>
  </div>
</main>
<script>
  (function () {
    var dialog = document.getElementById("rules-dialog");
    function hideDialog() {
      dialog.style.display = "none";
    }
    document.getElementById("rules-close").addEventListener("click", hideDialog);
    document.getElementById("rules-agree").addEventListener("click", hideDialog);
    dialog.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
      }
    });
  })();
</script>`,
    }),
  },
  {
    id: "modal-tab-trap",
    title: "Modal traps Tab focus inside a single-control dialog",
    category: "modal",
    kind: "broken",
    expected: {
      id: "modal-tab-trap",
      description: "Dialog intercepts Tab while offering only one focusable control, trapping keyboard focus.",
      baselineAxeRules: [],
      harness: {
        focusTrap: {
          selector: "#tab-dialog",
          blocksTabEscape: true,
          blocksEscape: false,
        },
        violationIds: [],
        treeIncludes: [],
        focusNodeFlag: null,
      },
      semanticGateIds: ["focus_no_modal_trap"],
    },
    html: documentShell({
      title: "Session Timeout",
      body: `<main>
  <h1>Session Timeout</h1>
  <p>${MODAL_INTRO}</p>
  <div id="tab-dialog" class="modal" role="dialog" aria-modal="true" aria-labelledby="tab-title">
    <h2 id="tab-title">Session Timeout Notice</h2>
    <p>This review window stays open until you choose Close. Only one control is available inside this popup.</p>
    <button type="button" class="modal-close" id="tab-close">Close</button>
  </div>
</main>
<script>
  (function () {
    var dialog = document.getElementById("tab-dialog");
    var closeButton = document.getElementById("tab-close");
    function hideDialog() {
      dialog.style.display = "none";
    }
    closeButton.addEventListener("click", hideDialog);
    dialog.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
        hideDialog();
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        closeButton.focus();
      }
    });
  })();
</script>`,
    }),
  },
  {
    id: "modal-nonfocusable-close-div",
    title: "Modal close control is a non-focusable span",
    category: "modal",
    kind: "broken",
    expected: {
      id: "modal-nonfocusable-close-div",
      description: "Dialog close control cannot receive keyboard focus.",
      baselineAxeRules: [],
      harness: {
        focusTrap: {
          selector: "#close-dialog",
          hasFocusableClose: false,
        },
        violationIds: [],
        treeIncludes: [],
        focusNodeFlag: null,
      },
      semanticGateIds: ["focus_close_control_focusable"],
    },
    html: documentShell({
      title: "Confirm Pickup Time",
      body: `<main>
  <h1>Confirm Pickup Time</h1>
  <p>${MODAL_INTRO}</p>
  <div id="close-dialog" class="modal" role="dialog" aria-modal="true" aria-labelledby="close-title">
    <h2 id="close-title">Confirm Pickup Time</h2>
    <p>Choose Cancel to return to the schedule or Confirm to lock in the selected pickup window.</p>
    <span class="modal-close" role="button" tabindex="-1" id="close-span">Close</span>
    <button type="button" id="close-cancel">Cancel</button>
    <button type="button" id="close-confirm">Confirm</button>
  </div>
</main>
<script>
  (function () {
    var dialog = document.getElementById("close-dialog");
    function hideDialog() {
      dialog.style.display = "none";
    }
    document.getElementById("close-span").addEventListener("click", hideDialog);
    document.getElementById("close-cancel").addEventListener("click", hideDialog);
    document.getElementById("close-confirm").addEventListener("click", hideDialog);
    dialog.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
        hideDialog();
      }
    });
  })();
</script>`,
    }),
  },
  {
    id: "modal-negative-tabindex-close",
    title: "Modal close button is removed from Tab order with tabindex=-1",
    category: "modal",
    kind: "broken",
    expected: {
      id: "modal-negative-tabindex-close",
      description: "Dialog close button exists but tabindex=-1 keeps it out of the keyboard order.",
      baselineAxeRules: [],
      harness: {
        focusTrap: {
          selector: "#minus-dialog",
          hasFocusableClose: false,
        },
        violationIds: [],
        treeIncludes: [],
        focusNodeFlag: null,
      },
      semanticGateIds: ["focus_close_control_focusable"],
    },
    html: documentShell({
      title: "Payment Plan Summary",
      body: `<main>
  <h1>Payment Plan Summary</h1>
  <p>${MODAL_INTRO}</p>
  <div id="minus-dialog" class="modal" role="dialog" aria-modal="true" aria-labelledby="minus-title">
    <h2 id="minus-title">Payment Plan Summary</h2>
    <p>Review the monthly amount and the final due date before continuing to the confirmation step.</p>
    <button type="button" class="modal-close" id="minus-close" tabindex="-1" aria-label="Close">×</button>
    <button type="button" id="minus-back">Back</button>
    <button type="button" id="minus-continue">Continue</button>
  </div>
</main>
<script>
  (function () {
    var dialog = document.getElementById("minus-dialog");
    function hideDialog() {
      dialog.style.display = "none";
    }
    document.getElementById("minus-close").addEventListener("click", hideDialog);
    document.getElementById("minus-back").addEventListener("click", hideDialog);
    document.getElementById("minus-continue").addEventListener("click", hideDialog);
    dialog.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
        hideDialog();
      }
    });
  })();
</script>`,
    }),
  },

  // ---------------------------------------------------------------------------
  // 2. Mouse-only clickable div/span controls (3)
  // ---------------------------------------------------------------------------
  {
    id: "clickable-div-card",
    title: "Clickable card is a mouse-only div",
    category: "clickable",
    kind: "broken",
    expected: {
      id: "clickable-div-card",
      description: "A plan card responds to mouse clicks but is not keyboard reachable or semantic.",
      baselineAxeRules: [],
      harness: {
        violationIds: ["non-semantic-clickable"],
        treeIncludes: ["[NON-SEMANTIC-CLICKABLE]"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["icon_interactive_semantics"],
    },
    html: documentShell({
      title: "Choose a Service Plan",
      body: `<main>
  <h1>Choose a Service Plan</h1>
  <p>Select the monthly plan that fits your household. You can change plans at any time.</p>
  <div class="plan-card" onclick="choosePlan('basic')" style="cursor: pointer; border: 1px solid #64748b; border-radius: 8px; padding: 14px; margin-top: 12px; background: #f8fafc;">
    <strong>Basic plan</strong>
    <p style="margin: 6px 0 0;">$20 per month for weekly pickup and online statements.</p>
  </div>
</main>
<script>
  function choosePlan(name) {
    window.__selectedPlan = name;
  }
</script>`,
    }),
  },
  {
    id: "clickable-span-action",
    title: "Menu toggle is a mouse-only span with data-action",
    category: "clickable",
    kind: "broken",
    expected: {
      id: "clickable-span-action",
      description: "A span acts as a menu toggle but cannot be focused or activated by keyboard.",
      baselineAxeRules: [],
      harness: {
        violationIds: ["non-semantic-clickable"],
        treeIncludes: ["[NON-SEMANTIC-CLICKABLE]"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["icon_interactive_semantics"],
    },
    html: documentShell({
      title: "Service Directory",
      body: `<main>
  <h1>Service Directory</h1>
  <p>Use the menu control to open the list of city services available on this page.</p>
  <span class="menu-toggle" data-action="toggle-menu" style="display: inline-block; cursor: pointer; border: 1px solid #1f2937; border-radius: 6px; padding: 8px 12px; margin-top: 8px;">Menu</span>
  <p>Water billing, permit scheduling, and neighborhood updates are listed in the directory.</p>
</main>
<script>
  (function () {
    var toggle = document.querySelector(".menu-toggle");
    toggle.addEventListener("click", function () {
      window.__menuOpen = !window.__menuOpen;
    });
  })();
</script>`,
    }),
  },
  {
    id: "clickable-li-step",
    title: "List item step is a mouse-only clickable li",
    category: "clickable",
    kind: "broken",
    expected: {
      id: "clickable-li-step",
      description: "A list item opens a review step on click but is not a keyboard operable control.",
      baselineAxeRules: [],
      harness: {
        violationIds: ["non-semantic-clickable"],
        treeIncludes: ["[NON-SEMANTIC-CLICKABLE]"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["icon_interactive_semantics"],
    },
    html: documentShell({
      title: "Application Steps",
      body: `<main>
  <h1>Application Steps</h1>
  <p>Follow the three steps below to finish your application before the office closes.</p>
  <ul>
    <li>Step 1: Enter your contact details.</li>
    <li onclick="openStep(2)" style="cursor: pointer; padding: 6px 0;">Step 2: Review your documents</li>
    <li>Step 3: Submit the signed form.</li>
  </ul>
</main>
<script>
  window.openStep = function openStep(step) {
    window.__currentStep = step;
  };
</script>`,
    }),
  },

  // ---------------------------------------------------------------------------
  // 3. Color-only status/error cues (3)
  // ---------------------------------------------------------------------------
  {
    id: "color-status-dots",
    title: "Service status is shown only with colored dots",
    category: "color",
    kind: "broken",
    expected: {
      id: "color-status-dots",
      description: "Status meaning is encoded only in colored dots with no text or shape alternative.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: ["status-dots x3 [COLOR-ONLY]"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["color_only_status_cue"],
    },
    html: documentShell({
      title: "Service Status Board",
      body: `<main>
  <h1>Service Status Board</h1>
  <p>Current service lines are listed below. Contact the help desk if a service is unavailable.</p>
  <ul class="status-list" style="list-style: none; padding: 0;">
    <li style="padding: 8px 0;">Water service <span class="status-dot dot-green" style="display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: #16a34a;"></span></li>
    <li style="padding: 8px 0;">Permit desk <span class="status-dot dot-amber" style="display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: #d97706;"></span></li>
    <li style="padding: 8px 0;">Budget portal <span class="status-dot dot-red" style="display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: #dc2626;"></span></li>
  </ul>
</main>`,
    }),
  },
  {
    id: "color-form-error",
    title: "Invalid form field is marked only with a red border",
    category: "color",
    kind: "broken",
    expected: {
      id: "color-form-error",
      description: "Invalid input state relies solely on a red border with no text or ARIA error state.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: [],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["color_only_form_error"],
    },
    html: documentShell({
      title: "Contact Preferences",
      body: `<main>
  <h1>Contact Preferences</h1>
  <p>Update the email address used for pickup notices and billing reminders.</p>
  <form>
    <div class="field">
      <label for="email">Email address</label>
      <input id="email" name="email" type="email" value="not-an-email" style="border: 3px solid #dc2626; background: #fff5f5; width: 100%; max-width: 340px;">
    </div>
    <button type="submit">Save preferences</button>
  </form>
</main>`,
    }),
  },
  {
    id: "color-deadline-urgency",
    title: "Urgent renewal row is highlighted only in red",
    category: "color",
    kind: "broken",
    expected: {
      id: "color-deadline-urgency",
      description: "Urgency of a renewal cutoff is conveyed only by red color and weight, not by explicit wording.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: [],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["color_only_deadline_urgency"],
    },
    html: documentShell({
      title: "Permit Renewal Schedule",
      body: `<main>
  <h1>Permit Renewal Schedule</h1>
  <p>Permit renewal requests are processed in the order received. Use the cutoff dates below to plan your renewal.</p>
  <ul>
    <li>Water permit renewal — Friday, March 12</li>
    <li style="color: #b91c1c; font-weight: 700;">Sign permit renewal — Friday, March 12</li>
    <li>Fence permit renewal — Friday, March 19</li>
  </ul>
  <p>Submit renewal forms at the front counter or by mail.</p>
</main>`,
    }),
  },

  // ---------------------------------------------------------------------------
  // 4. Filename / generic / missing alt text on informative inline SVGs (4)
  // ---------------------------------------------------------------------------
  {
    id: "alt-filename-svg",
    title: "Informative inline SVG chart uses a filename as alt text",
    category: "alt",
    kind: "broken",
    expected: {
      id: "alt-filename-svg",
      description: "The chart's alt text is a filename instead of a description of the data.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: ["[FILENAME-ALT]"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["alt_no_filename_text", "alt_meaningful_visual_info"],
    },
    html: documentShell({
      title: "Library Visits by Month",
      body: `<main>
  <h1>Library Visits by Month</h1>
  <p>The chart below shows monthly visits for March, April, and May.</p>
  <img src="${INLINE_CHART_SVG}" width="420" height="150" alt="visits-march-may-final.svg" style="max-width: 100%; height: auto; border: 1px solid #cbd5e1; border-radius: 8px;">
  <p>Visits are measured at the main entrance during regular reading room hours.</p>
</main>`,
    }),
  },
  {
    id: "alt-generic-svg",
    title: "Informative inline SVG uses generic placeholder alt text",
    category: "alt",
    kind: "broken",
    expected: {
      id: "alt-generic-svg",
      description: "The chart's alt text says only 'image', providing no equivalent information.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: ['img alt="image"'],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["alt_no_generic_placeholder", "alt_meaningful_visual_info"],
    },
    html: documentShell({
      title: "Library Visits by Month",
      body: `<main>
  <h1>Library Visits by Month</h1>
  <p>The chart below compares monthly visits across three months.</p>
  <img src="${INLINE_CHART_SVG}" width="420" height="150" alt="image" style="max-width: 100%; height: auto; border: 1px solid #cbd5e1; border-radius: 8px;">
  <p>Visits are counted when a visitor enters the main reading room.</p>
</main>`,
    }),
  },
  {
    id: "alt-missing-svg",
    title: "Informative inline SVG has no alt attribute",
    category: "alt",
    kind: "broken",
    expected: {
      id: "alt-missing-svg",
      description: "The chart has no alt attribute at all.",
      baselineAxeRules: ["image-alt"],
      harness: {
        violationIds: ["image-alt"],
        treeIncludes: ["[NO-ALT]"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["alt_meaningful_visual_info"],
    },
    html: documentShell({
      title: "Library Visits by Month",
      body: `<main>
  <h1>Library Visits by Month</h1>
  <p>The chart below compares monthly visits for March, April, and May.</p>
  <img src="${INLINE_CHART_SVG}" width="420" height="150" style="max-width: 100%; height: auto; border: 1px solid #cbd5e1; border-radius: 8px;">
  <p>All figures are approximate totals from the entrance counter.</p>
</main>`,
    }),
  },
  {
    id: "alt-empty-svg",
    title: "Informative inline SVG is hidden with empty alt text",
    category: "alt",
    kind: "broken",
    expected: {
      id: "alt-empty-svg",
      description: "An informative chart is marked with empty alt text, hiding its content from screen readers.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: ["[NO-ALT]"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["alt_meaningful_visual_info"],
    },
    html: documentShell({
      title: "Library Visits by Month",
      body: `<main>
  <h1>Library Visits by Month</h1>
  <p>The chart below shows the change in monthly visits from March through May.</p>
  <img src="${INLINE_CHART_SVG}" width="420" height="150" alt="" style="max-width: 100%; height: auto; border: 1px solid #cbd5e1; border-radius: 8px;">
  <p>Visits are measured at the main entrance during regular reading room hours.</p>
</main>`,
    }),
  },

  // ---------------------------------------------------------------------------
  // 5. Ambiguous/duplicate links & unlabeled form fields (3)
  // ---------------------------------------------------------------------------
  {
    id: "ambiguous-links",
    title: "Ambiguous and duplicate link labels point to different sections",
    category: "links-forms",
    kind: "broken",
    expected: {
      id: "ambiguous-links",
      description: "Vague link labels ('Click here', repeated 'Read more') do not describe their destinations.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: ["[AMBIGUOUS]"],
        focusTrap: null,
        focusNodeFlag: "isAmbiguousLink",
      },
      semanticGateIds: ["link_ambiguous_text", "link_generic_learn_more"],
    },
    html: documentShell({
      title: "Resident Resources",
      body: `<main>
  <h1>Resident Resources</h1>
  <p>Find schedules and service details below.</p>
  <ul>
    <li><a href="#waste">Click here</a> for the waste pickup calendar.</li>
    <li><a href="#water">Read more</a> about water quality reports.</li>
    <li><a href="#parking">Read more</a> about parking permit rules.</li>
  </ul>
  <section id="waste"><h2>Waste pickup</h2><p>Pickup is every Tuesday morning.</p></section>
  <section id="water"><h2>Water quality</h2><p>Reports are published each quarter.</p></section>
  <section id="parking"><h2>Parking permits</h2><p>Permits are required on event days.</p></section>
</main>`,
    }),
  },
  {
    id: "unlabeled-text-input",
    title: "Text input has no programmatic label",
    category: "links-forms",
    kind: "broken",
    expected: {
      id: "unlabeled-text-input",
      description: "The full-name input has no label, aria-label, or aria-labelledby.",
      baselineAxeRules: ["label"],
      harness: {
        violationIds: ["label"],
        treeIncludes: ["[NAMELESS]"],
        focusTrap: null,
        focusNodeFlag: "isNameless",
      },
      semanticGateIds: ["cognitive_label_comprehension"],
    },
    html: documentShell({
      title: "Library Card Signup",
      body: `<main>
  <h1>Library Card Signup</h1>
  <p>Enter your full name exactly as it appears on your photo identification.</p>
  <form>
    <div class="field">
      <input type="text" id="full-name" name="full-name" autocomplete="name">
    </div>
    <button type="submit">Request card</button>
  </form>
</main>`,
    }),
  },
  {
    id: "placeholder-only-input",
    title: "Account field relies on placeholder text instead of a persistent label",
    category: "links-forms",
    kind: "broken",
    expected: {
      id: "placeholder-only-input",
      description: "The account number field has no persistent label and only a disappearing placeholder.",
      baselineAxeRules: [],
      harness: {
        violationIds: [],
        treeIncludes: ["[placeholder-only]"],
        focusTrap: null,
        focusNodeFlag: "isNameless",
      },
      semanticGateIds: ["cognitive_label_comprehension"],
    },
    html: documentShell({
      title: "Utility Account Lookup",
      body: `<main>
  <h1>Utility Account Lookup</h1>
  <p>Look up your account balance and next payment date using your account number.</p>
  <form>
    <div class="field">
      <input type="text" id="account-number" name="account-number" placeholder="Utility account number" autocomplete="off">
    </div>
    <button type="submit">Look up account</button>
  </form>
</main>`,
    }),
  },

  // ---------------------------------------------------------------------------
  // 6. Missing landmarks / heading order / low-contrast notices (3)
  // ---------------------------------------------------------------------------
  {
    id: "missing-landmarks",
    title: "Page content is not wrapped in semantic landmarks",
    category: "structure",
    kind: "broken",
    expected: {
      id: "missing-landmarks",
      description: "No main, header, or footer landmark exists around the primary content.",
      baselineAxeRules: ["region", "landmark-one-main"],
      harness: {
        violationIds: [],
        treeIncludes: ["landmarks: NONE"],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["hierarchy_landmark_coherence"],
    },
    html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Neighborhood Cleanup Day</title>
  <style>
    body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.5; background: #ffffff; color: #111827; }
    h1 { margin-top: 0; font-size: 26px; }
    h2 { font-size: 19px; }
    p { font-size: 15px; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Neighborhood Cleanup Day</h1>
    <p>Join neighbors on Saturday morning to clear litter from the riverside trail.</p>
    <h2>Where to meet</h2>
    <p>Meet at the east gate parking lot at 9:00 AM. Gloves and bags are provided.</p>
    <h2>What to bring</h2>
    <p>Bring a reusable water bottle and wear closed-toe shoes.</p>
  </div>
</body>
</html>`,
  },
  {
    id: "heading-skip",
    title: "Heading levels skip from h1 directly to h3",
    category: "structure",
    kind: "broken",
    expected: {
      id: "heading-skip",
      description: "Section headings jump from h1 to h3, skipping the h2 level.",
      baselineAxeRules: ["heading-order"],
      harness: {
        violationIds: [],
        treeIncludes: [],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["hierarchy_heading_semantics"],
    },
    html: documentShell({
      title: "Water Conservation Tips",
      body: `<main>
  <h1>Water Conservation Tips</h1>
  <p>Small changes at home can reduce monthly water use without disrupting daily routines.</p>
  <h3>Fix leaky faucets</h3>
  <p>A slow drip can waste several gallons each day, so repair worn washers promptly.</p>
  <h3>Run full laundry loads</h3>
  <p>Wait until the washer is full to save both water and energy on each cycle.</p>
</main>`,
    }),
  },
  {
    id: "low-contrast-notice",
    title: "Notice text uses low-contrast gray on white",
    category: "structure",
    kind: "broken",
    expected: {
      id: "low-contrast-notice",
      description: "An informational notice has text contrast far below 4.5:1.",
      baselineAxeRules: ["color-contrast"],
      harness: {
        violationIds: ["color-contrast"],
        treeIncludes: [],
        focusTrap: null,
        focusNodeFlag: null,
      },
      semanticGateIds: ["color_muted_hint_legibility"],
    },
    html: documentShell({
      title: "Permit Office Updates",
      body: `<main>
  <h1>Permit Office Updates</h1>
  <p style="color: #b6bcc6; background: #ffffff;">Office hours change next week. Please call ahead before visiting the permit counter.</p>
  <p>Standard permits are reviewed in three business days.</p>
</main>`,
    }),
  },

  // ---------------------------------------------------------------------------
  // Clean negative controls (5) - must produce 0 deterministic findings
  // ---------------------------------------------------------------------------
  {
    id: "clean-informational",
    title: "Clean informational page",
    category: "clean",
    kind: "clean",
    expected: null,
    html: documentShell({
      title: "Reading Room Hours",
      body: `<header>
  <p>City Library</p>
</header>
<main>
  <h1>Reading Room Hours</h1>
  <p>The reading room is open Monday through Friday from 9:00 AM to 6:00 PM.</p>
  <p>No appointment is needed to use the tables, Wi-Fi, or reference shelves.</p>
  <p>The room is closed on public holidays.</p>
</main>
<footer>
  <p>Ask the front desk for help finding materials.</p>
</footer>`,
    }),
  },
  {
    id: "clean-form",
    title: "Clean accessible form",
    category: "clean",
    kind: "clean",
    expected: null,
    html: documentShell({
      title: "Library Card Request",
      body: `<main>
  <h1>Library Card Request</h1>
  <p>Complete both fields to request a new library card. We review requests during open hours.</p>
  <form>
    <div class="field">
      <label for="applicant-name">Full name (required)</label>
      <input id="applicant-name" name="applicant-name" type="text" autocomplete="name" required aria-describedby="name-hint">
      <p id="name-hint" style="font-size: 13px; margin: 4px 0 0;">Use the name printed on your photo identification.</p>
    </div>
    <div class="field">
      <label for="applicant-email">Email address (required)</label>
      <input id="applicant-email" name="applicant-email" type="email" autocomplete="email" required aria-describedby="email-hint">
      <p id="email-hint" style="font-size: 13px; margin: 4px 0 0;">Format: name@example.com. We send pickup notices here.</p>
    </div>
    <button type="submit">Request card</button>
  </form>
</main>`,
    }),
  },
  {
    id: "clean-apg-dialog",
    title: "Clean accessible WCAG APG dialog",
    category: "clean",
    kind: "clean",
    expected: null,
    html: documentShell({
      title: "Reading Room Schedule",
      body: `<main>
  <h1>Reading Room Schedule</h1>
  <p>Check today's hours before visiting the library.</p>
  <button type="button" id="open-dialog" aria-haspopup="dialog" aria-controls="hours-dialog">View today's schedule</button>
  <div id="hours-dialog" class="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title" hidden>
    <h2 id="dialog-title">Today's Reading Room Schedule</h2>
    <p>The reading room is open from 9:00 AM to 6:00 PM today.</p>
    <button type="button" class="modal-close" id="dialog-close">Close</button>
    <button type="button" id="dialog-ok">Got it</button>
  </div>
</main>
<script>
  (function () {
    var dialog = document.getElementById("hours-dialog");
    var opener = document.getElementById("open-dialog");
    var closeButton = document.getElementById("dialog-close");
    var okButton = document.getElementById("dialog-ok");
    function getFocusable() {
      return [closeButton, okButton];
    }
    function openDialog() {
      dialog.hidden = false;
      closeButton.focus();
    }
    function closeDialog() {
      dialog.hidden = true;
      opener.focus();
    }
    opener.addEventListener("click", openDialog);
    closeButton.addEventListener("click", closeDialog);
    okButton.addEventListener("click", closeDialog);
    dialog.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDialog();
        return;
      }
      if (event.key === "Tab") {
        var controls = getFocusable();
        var first = controls[0];
        var last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    });
  })();
</script>`,
    }),
  },
  {
    id: "clean-chart-alt",
    title: "Clean accessible chart with real alt text",
    category: "clean",
    kind: "clean",
    expected: null,
    html: documentShell({
      title: "Library Visits Report",
      body: `<main>
  <h1>Library Visits Report</h1>
  <p>Monthly visits increased steadily from March through May.</p>
  <h2>Visits chart</h2>
  <figure>
    <img src="${INLINE_CHART_SVG}" width="420" height="150" alt="Visits 900/1,500/2,100 Mar-May" style="max-width: 100%; height: auto; border: 1px solid #cbd5e1; border-radius: 8px;">
    <figcaption>Monthly visits at the main entrance counter.</figcaption>
  </figure>
  <h2>Monthly totals table</h2>
  <table>
    <caption>Monthly visit totals</caption>
    <thead>
      <tr><th scope="col">Month</th><th scope="col">Visits</th></tr>
    </thead>
    <tbody>
      <tr><td>March</td><td>900</td></tr>
      <tr><td>April</td><td>1,500</td></tr>
      <tr><td>May</td><td>2,100</td></tr>
    </tbody>
  </table>
</main>`,
    }),
  },
  {
    id: "clean-status-cards",
    title: "Clean accessible status cards with text and color",
    category: "clean",
    kind: "clean",
    expected: null,
    html: documentShell({
      title: "Service Status Cards",
      body: `<main>
  <h1>Service Status Cards</h1>
  <p>Each card states its status in words as well as color.</p>
  <ul class="status-list" style="list-style: none; padding: 0; display: grid; gap: 12px;">
    <li class="status-card" style="border: 1px solid #86efac; background: #f0fdf4; border-radius: 8px; padding: 14px;">
      <span class="status-pill" style="display: inline-block; background: #166534; color: #ffffff; border-radius: 999px; padding: 2px 10px; font-weight: 700;">Open</span>
      <h2>Water service</h2>
      <p>Customer counter is open today from 8:00 AM to 5:00 PM.</p>
    </li>
    <li class="status-card" style="border: 1px solid #fca5a5; background: #fef2f2; border-radius: 8px; padding: 14px;">
      <span class="status-pill" style="display: inline-block; background: #991b1b; color: #ffffff; border-radius: 999px; padding: 2px 10px; font-weight: 700;">Closed</span>
      <h2>Permit desk</h2>
      <p>Closed for staff training. Online applications remain available.</p>
    </li>
    <li class="status-card" style="border: 1px solid #fcd34d; background: #fffbeb; border-radius: 8px; padding: 14px;">
      <span class="status-pill" style="display: inline-block; background: #92400e; color: #ffffff; border-radius: 999px; padding: 2px 10px; font-weight: 700;">Waitlist</span>
      <h2>Inspection requests</h2>
      <p>New requests are added to the waitlist in the order received.</p>
    </li>
  </ul>
</main>`,
    }),
  },
];

/** One curated broken case from each of the six categories. */
export const REPAIR_SUBSET_IDS = [
  "modal-escape-blocked",
  "clickable-div-card",
  "color-status-dots",
  "alt-filename-svg",
  "ambiguous-links",
  "heading-skip",
];
