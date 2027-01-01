import type { PresetDefinition, PresetId } from "@/types/audit";

export const DEFAULT_PRESET_ID: Exclude<PresetId, "custom"> = "municipal-aid";

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

const UTILITY_CHART_SVG = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 150" width="420" height="150">
  <rect width="420" height="150" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>
  <text x="16" y="24" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#0f172a">Monthly Utility Credit Tiers (USD)</text>
  <line x1="36" y1="118" x2="396" y2="118" stroke="#94a3b8" stroke-width="1"/>
  <rect x="64" y="54" width="58" height="64" rx="4" fill="#2563eb"/>
  <text x="93" y="48" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#1e3a8a">$240</text>
  <text x="93" y="135" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">Tier 1</text>
  <rect x="176" y="72" width="58" height="46" rx="4" fill="#0284c7"/>
  <text x="205" y="66" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#0c4a6e">$175</text>
  <text x="205" y="135" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">Tier 2</text>
  <rect x="288" y="88" width="58" height="30" rx="4" fill="#16a34a"/>
  <text x="317" y="82" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#14532d">$110</text>
  <text x="317" y="135" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">Tier 3</text>
</svg>
`);

const TRANSIT_MAP_SVG = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 150" width="420" height="150">
  <rect width="420" height="150" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>
  <text x="16" y="24" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#0f172a">Metro Rail &amp; Accessible Transfer Zones</text>
  <path d="M40 76 L150 76 L240 52 L370 52" fill="none" stroke="#16a34a" stroke-width="5" stroke-linecap="round"/>
  <path d="M150 76 L230 108 L370 108" fill="none" stroke="#dc2626" stroke-width="5" stroke-linecap="round" stroke-dasharray="7 5"/>
  <circle cx="40" cy="76" r="6" fill="#ffffff" stroke="#0f172a" stroke-width="2.5"/>
  <circle cx="150" cy="76" r="7" fill="#0f172a"/>
  <circle cx="240" cy="52" r="6" fill="#ffffff" stroke="#16a34a" stroke-width="2.5"/>
  <circle cx="370" cy="52" r="6" fill="#ffffff" stroke="#16a34a" stroke-width="2.5"/>
  <circle cx="230" cy="108" r="6" fill="#ffffff" stroke="#dc2626" stroke-width="2.5"/>
  <circle cx="370" cy="108" r="6" fill="#ffffff" stroke="#dc2626" stroke-width="2.5"/>
  <text x="40" y="96" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">West</text>
  <text x="150" y="98" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">Central</text>
  <text x="315" y="42" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#14532d">Zone A (Open)</text>
  <text x="315" y="128" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#991b1b">Zone B (Detour)</text>
</svg>
`);

const SEAT_MAP_SVG = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 150" width="420" height="150">
  <rect width="420" height="150" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>
  <rect x="95" y="16" width="230" height="22" rx="4" fill="#1e293b"/>
  <text x="210" y="31" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#ffffff">MAIN STAGE</text>
  <rect x="44" y="54" width="96" height="44" rx="6" fill="#16a34a" opacity="0.85"/>
  <text x="92" y="80" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#ffffff">Sec A ($45)</text>
  <rect x="162" y="54" width="96" height="44" rx="6" fill="#dc2626" opacity="0.85"/>
  <text x="210" y="80" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#ffffff">Sec B (Full)</text>
  <rect x="280" y="54" width="96" height="44" rx="6" fill="#16a34a" opacity="0.85"/>
  <text x="328" y="80" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#ffffff">Sec C ($45)</text>
  <rect x="92" y="108" width="236" height="26" rx="5" fill="#2563eb" opacity="0.9"/>
  <text x="210" y="125" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#ffffff">Balcony Accessible Seating ($32)</text>
</svg>
`);

const MUNICIPAL_AID_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Municipal Utility Aid Application</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f1f5f9;
      color: #0f172a;
      line-height: 1.5;
      padding: 20px;
    }
    .shell {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
    }
    header {
      background: #0f172a;
      color: #ffffff;
      padding: 16px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    header h1 { margin: 0; font-size: 18px; letter-spacing: -0.01em; }
    .icon-btn {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      border: 1px solid #475569;
      background: #1e293b;
      color: #ffffff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    main { padding: 20px; }
    .low-contrast-note {
      color: #a3adb8;
      font-size: 13px;
      margin: 0 0 16px 0;
    }
    .status-list {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 18px;
    }
    .status-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px 12px;
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
      background: #f8fafc;
    }
    .dot-ok, .dot-fail {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      flex-shrink: 0;
      display: inline-block;
    }
    .dot-ok { background: #16a34a; }
    .dot-fail { background: #dc2626; }
    .chart-box {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px;
      margin-bottom: 18px;
      background: #ffffff;
    }
    .chart-box img { width: 100%; height: auto; display: block; border-radius: 6px; }
    .form-row { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
    input[type="text"], input[type="email"] {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #94a3b8;
      border-radius: 8px;
      font-size: 14px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      margin-top: 10px;
    }
    .btn-primary {
      background: #1d4ed8;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 10px 16px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-secondary {
      background: #e2e8f0;
      color: #0f172a;
      border: none;
      border-radius: 8px;
      padding: 10px 14px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    a { color: #1d4ed8; font-weight: 600; }
    .modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.55);
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 40;
    }
    .modal-backdrop.open { display: flex; }
    .modal {
      width: 100%;
      max-width: 420px;
      background: #ffffff;
      border-radius: 12px;
      padding: 20px;
      border: 1px solid #cbd5e1;
      position: relative;
      box-shadow: 0 20px 40px rgba(15, 23, 42, 0.22);
    }
    .modal-close {
      position: absolute;
      top: 12px;
      right: 12px;
      width: 28px;
      height: 28px;
      border-radius: 6px;
      background: #f1f5f9;
      color: #334155;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      font-weight: 700;
      cursor: pointer;
    }
    footer {
      padding: 12px 20px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      font-size: 13px;
      color: #334155;
    }
  </style>
</head>
<body>
  <div class="shell">
    <header>
      <h1>Municipal Utility Aid Portal</h1>
      <button type="button" class="icon-btn" id="print-btn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>
        </svg>
      </button>
    </header>
    <main>
      <p class="low-contrast-note">Applications submitted before 5:00 PM Friday are reviewed in the current billing cycle.</p>
      <div class="status-list">
        <div class="status-card"><span class="dot-ok"></span><span>Income Docs</span></div>
        <div class="status-card"><span class="dot-fail"></span><span>Meter Photo</span></div>
        <div class="status-card"><span class="dot-ok"></span><span>Residency</span></div>
      </div>
      <div class="chart-box">
        <img src="${UTILITY_CHART_SVG}" alt="chart1.png" />
      </div>
      <form onsubmit="return false;">
        <div class="form-row">
          <input type="text" id="acct-number" name="accountNumber" placeholder="Enter 10-digit utility account number" />
        </div>
        <div class="form-row">
          <label for="applicant-email">Contact Email</label>
          <input type="email" id="applicant-email" name="email" placeholder="resident@example.org" />
        </div>
        <div class="actions">
          <button type="submit" class="btn-primary">Submit Aid Request</button>
          <button type="button" class="btn-secondary" id="open-rules-btn">Review Cutoff Rules</button>
          <a href="#guidelines">Click here</a>
        </div>
      </form>
    </main>
    <footer>
      Need proof of address examples? <a href="#docs">Read more</a> before uploading your bill.
    </footer>
  </div>

  <div class="modal-backdrop" id="rules-backdrop">
    <div class="modal" id="rules-modal" role="dialog" aria-modal="true" aria-labelledby="rules-title" data-modal="true">
      <div class="modal-close" id="close-rules">×</div>
      <h2 id="rules-title" style="margin:0 0 8px 0;font-size:17px;">Billing Cycle Cutoff Rules</h2>
      <p style="margin:0 0 14px 0;font-size:13px;color:#334155;">Credits apply to electric and water accounts within 14 business days after all three verification items pass.</p>
      <button type="button" class="btn-primary" id="ack-rules-btn">I Understand</button>
    </div>
  </div>

  <script>
    (function () {
      var backdrop = document.getElementById("rules-backdrop");
      var modal = document.getElementById("rules-modal");
      var openBtn = document.getElementById("open-rules-btn");
      var closeDiv = document.getElementById("close-rules");
      var ackBtn = document.getElementById("ack-rules-btn");

      function trapKeydown(e) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          if (backdrop.classList.contains("open")) {
            ackBtn.focus();
          }
        }
      }

      modal.addEventListener("keydown", trapKeydown);
      openBtn.addEventListener("click", function () {
        backdrop.classList.add("open");
        ackBtn.focus();
      });
      closeDiv.addEventListener("click", function () {
        backdrop.classList.remove("open");
      });
      ackBtn.addEventListener("click", function () {
        backdrop.classList.remove("open");
      });
    })();
  </script>
</body>
</html>`;

const TRANSIT_PASS_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>City Transit &amp; Paratransit Pass Portal</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f1f5f9;
      color: #0f172a;
      line-height: 1.5;
      padding: 20px;
    }
    .shell {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
    }
    header {
      background: #1e293b;
      color: #ffffff;
      padding: 16px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    header h1 { margin: 0; font-size: 18px; }
    .icon-btn {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      border: 1px solid #475569;
      background: #334155;
      color: #ffffff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    main { padding: 20px; }
    .low-contrast-note {
      color: #9ca3af;
      font-size: 13px;
      margin: 0 0 16px 0;
    }
    .line-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 18px;
    }
    .line-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px 12px;
      background: #f8fafc;
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
    }
    .dot-ok, .dot-fail {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .dot-ok { background: #16a34a; }
    .dot-fail { background: #dc2626; }
    .map-box {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px;
      margin-bottom: 18px;
    }
    .map-box img { width: 100%; height: auto; display: block; border-radius: 6px; }
    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
    input[type="text"] {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #94a3b8;
      border-radius: 8px;
      font-size: 14px;
    }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
    .btn-primary {
      background: #0f766e;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 10px 16px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-secondary {
      background: #e2e8f0;
      color: #0f172a;
      border: none;
      border-radius: 8px;
      padding: 10px 14px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    a { color: #0f766e; font-weight: 600; }
    .modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.55);
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 40;
    }
    .modal-backdrop.open { display: flex; }
    .modal {
      width: 100%;
      max-width: 420px;
      background: #ffffff;
      border-radius: 12px;
      padding: 20px;
      border: 1px solid #cbd5e1;
      position: relative;
    }
    .modal-close {
      position: absolute;
      top: 12px;
      right: 12px;
      width: 28px;
      height: 28px;
      border-radius: 6px;
      background: #f1f5f9;
      color: #334155;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      font-weight: 700;
      cursor: pointer;
    }
    footer {
      padding: 12px 20px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      font-size: 13px;
      color: #334155;
    }
  </style>
</head>
<body>
  <div class="shell">
    <header>
      <h1>Metro Transit &amp; Paratransit Pass</h1>
      <button type="button" class="icon-btn" id="refresh-btn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>
        </svg>
      </button>
    </header>
    <main>
      <p class="low-contrast-note">Service advisories update every 5 minutes across all rapid bus and rail corridors.</p>
      <div class="line-grid">
        <div class="line-card"><span class="dot-ok"></span><span>Green Line</span></div>
        <div class="line-card"><span class="dot-fail"></span><span>Red Line</span></div>
        <div class="line-card"><span class="dot-ok"></span><span>Paratransit Van</span></div>
      </div>
      <div class="map-box">
        <img src="${TRANSIT_MAP_SVG}" alt="route-map2.png" />
      </div>
      <form onsubmit="return false;">
        <div class="field">
          <input type="text" id="rider-card" name="riderCard" placeholder="Enter 8-digit commuter pass ID" />
        </div>
        <div class="actions">
          <button type="submit" class="btn-primary">Renew Monthly Pass</button>
          <button type="button" class="btn-secondary" id="open-zone-btn">Zone Fare Rules</button>
          <a href="#reduced-fare">Read more</a>
        </div>
      </form>
    </main>
    <footer>
      Lost your accessibility card? <a href="#replace">Click here</a> for replacement kiosks.
    </footer>
  </div>

  <div class="modal-backdrop" id="zone-backdrop">
    <div class="modal" id="zone-modal" role="dialog" aria-modal="true" aria-labelledby="zone-title" data-modal="true">
      <div class="modal-close" id="close-zone">×</div>
      <h2 id="zone-title" style="margin:0 0 8px 0;font-size:17px;">Fare Zone Transfer Rules</h2>
      <p style="margin:0 0 14px 0;font-size:13px;color:#334155;">Transfers between Zone A and Zone B include a 120-minute window for reduced-fare pass holders.</p>
      <button type="button" class="btn-primary" id="zone-ok-btn">Continue</button>
    </div>
  </div>

  <script>
    (function () {
      var backdrop = document.getElementById("zone-backdrop");
      var modal = document.getElementById("zone-modal");
      var openBtn = document.getElementById("open-zone-btn");
      var closeDiv = document.getElementById("close-zone");
      var okBtn = document.getElementById("zone-ok-btn");

      modal.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          if (backdrop.classList.contains("open")) {
            okBtn.focus();
          }
        }
      });

      openBtn.addEventListener("click", function () {
        backdrop.classList.add("open");
        okBtn.focus();
      });
      closeDiv.addEventListener("click", function () {
        backdrop.classList.remove("open");
      });
      okBtn.addEventListener("click", function () {
        backdrop.classList.remove("open");
      });
    })();
  </script>
</body>
</html>`;

const EVENT_CHECKOUT_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Community Concert Ticket Checkout</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f1f5f9;
      color: #0f172a;
      line-height: 1.5;
      padding: 20px;
    }
    .shell {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
    }
    header {
      background: #312e81;
      color: #ffffff;
      padding: 16px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    header h1 { margin: 0; font-size: 18px; }
    .icon-btn {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      border: 1px solid #6366f1;
      background: #3730a3;
      color: #ffffff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    main { padding: 20px; }
    .low-contrast-note {
      color: #a1a1aa;
      font-size: 13px;
      margin: 0 0 16px 0;
    }
    .seat-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 18px;
    }
    .seat-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px 12px;
      background: #f8fafc;
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
    }
    .dot-ok, .dot-fail {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .dot-ok { background: #16a34a; }
    .dot-fail { background: #dc2626; }
    .map-box {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px;
      margin-bottom: 18px;
    }
    .map-box img { width: 100%; height: auto; display: block; border-radius: 6px; }
    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
    input[type="text"] {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #94a3b8;
      border-radius: 8px;
      font-size: 14px;
    }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
    .btn-primary {
      background: #4338ca;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 10px 16px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-secondary {
      background: #e2e8f0;
      color: #0f172a;
      border: none;
      border-radius: 8px;
      padding: 10px 14px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    a { color: #4338ca; font-weight: 600; }
    .modal-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.55);
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 40;
    }
    .modal-backdrop.open { display: flex; }
    .modal {
      width: 100%;
      max-width: 420px;
      background: #ffffff;
      border-radius: 12px;
      padding: 20px;
      border: 1px solid #cbd5e1;
      position: relative;
    }
    .modal-close {
      position: absolute;
      top: 12px;
      right: 12px;
      width: 28px;
      height: 28px;
      border-radius: 6px;
      background: #f1f5f9;
      color: #334155;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      font-weight: 700;
      cursor: pointer;
    }
    footer {
      padding: 12px 20px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      font-size: 13px;
      color: #334155;
    }
  </style>
</head>
<body>
  <div class="shell">
    <header>
      <h1>Riverfront Concert Checkout</h1>
      <button type="button" class="icon-btn" id="share-btn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
        </svg>
      </button>
    </header>
    <main>
      <p class="low-contrast-note">Tickets are held for 8 minutes while you complete promo code verification.</p>
      <div class="seat-grid">
        <div class="seat-card"><span class="dot-ok"></span><span>Section A</span></div>
        <div class="seat-card"><span class="dot-fail"></span><span>Section B</span></div>
        <div class="seat-card"><span class="dot-ok"></span><span>Section C</span></div>
      </div>
      <div class="map-box">
        <img src="${SEAT_MAP_SVG}" alt="seatmap3.png" />
      </div>
      <form onsubmit="return false;">
        <div class="field">
          <input type="text" id="promo-code" name="promoCode" placeholder="Enter neighbor discount code" />
        </div>
        <div class="actions">
          <button type="submit" class="btn-primary">Complete Order ($45)</button>
          <button type="button" class="btn-secondary" id="open-fee-btn">Fee Breakdown</button>
          <a href="#refunds">Click here</a>
        </div>
      </form>
    </main>
    <footer>
      Questions about rain dates or exchanges? <a href="#exchange">Read more</a> before checkout.
    </footer>
  </div>

  <div class="modal-backdrop" id="fee-backdrop">
    <div class="modal" id="fee-modal" role="dialog" aria-modal="true" aria-labelledby="fee-title" data-modal="true">
      <div class="modal-close" id="close-fee">×</div>
      <h2 id="fee-title" style="margin:0 0 8px 0;font-size:17px;">Community Venue Service Fee</h2>
      <p style="margin:0 0 14px 0;font-size:13px;color:#334155;">A $3.50 facility preservation fee supports free summer outdoor stage events.</p>
      <button type="button" class="btn-primary" id="fee-ok-btn">Got It</button>
    </div>
  </div>

  <script>
    (function () {
      var backdrop = document.getElementById("fee-backdrop");
      var modal = document.getElementById("fee-modal");
      var openBtn = document.getElementById("open-fee-btn");
      var closeDiv = document.getElementById("close-fee");
      var okBtn = document.getElementById("fee-ok-btn");

      modal.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          if (backdrop.classList.contains("open")) {
            okBtn.focus();
          }
        }
      });

      openBtn.addEventListener("click", function () {
        backdrop.classList.add("open");
        okBtn.focus();
      });
      closeDiv.addEventListener("click", function () {
        backdrop.classList.remove("open");
      });
      okBtn.addEventListener("click", function () {
        backdrop.classList.remove("open");
      });
    })();
  </script>
</body>
</html>`;

export const PRESETS: PresetDefinition[] = [
  {
    id: "municipal-aid",
    name: "Municipal Utility Aid Application",
    shortName: "Utility Aid",
    category: "Civic Services",
    summary:
      "Public utility assistance intake form with verification badges, tier chart, and cutoff rules modal.",
    deadlineNote: "Billing cycle closes Friday 5:00 PM.",
    html: MUNICIPAL_AID_HTML,
    expectedDeterministicBugs: [
      "Missing lang attribute on <html>",
      "Low-contrast billing cycle notice (#a3adb8 on #ffffff)",
      "Unlabeled utility account number <input>",
      "Nameless print icon-only <button>",
    ],
    expectedSemanticBugs: [
      "Color-only red/green status dots with no text status",
      "Ambiguous 'Click here' and 'Read more' links",
      "Modal Tab focus-trap blocking Escape with non-focusable close <div>",
      "Informational tier chart <img> with filename alt='chart1.png'",
    ],
  },
  {
    id: "transit-pass",
    name: "City Transit & Paratransit Pass Portal",
    shortName: "Transit Pass",
    category: "Public Transit",
    summary:
      "Monthly commuter pass renewal page with corridor status dots, route diagram, and zone transfer modal.",
    deadlineNote: "Service advisories refresh every 5 minutes.",
    html: TRANSIT_PASS_HTML,
    expectedDeterministicBugs: [
      "Missing lang attribute on <html>",
      "Low-contrast advisory copy (#9ca3af on #ffffff)",
      "Unlabeled commuter pass ID <input>",
      "Nameless refresh icon-only <button>",
    ],
    expectedSemanticBugs: [
      "Color-only green/red line status dots with no text status",
      "Ambiguous 'Read more' and 'Click here' links",
      "Modal Tab focus-trap blocking Escape with non-focusable close <div>",
      "Informational route map <img> with filename alt='route-map2.png'",
    ],
  },
  {
    id: "event-checkout",
    name: "Community Concert Ticket Checkout",
    shortName: "Event Checkout",
    category: "Consumer Checkout",
    summary:
      "Neighborhood concert ticket checkout with seating availability dots, stage map, and fee breakdown modal.",
    deadlineNote: "Tickets held for 8 minutes during checkout.",
    html: EVENT_CHECKOUT_HTML,
    expectedDeterministicBugs: [
      "Missing lang attribute on <html>",
      "Low-contrast hold timer notice (#a1a1aa on #ffffff)",
      "Unlabeled discount code <input>",
      "Nameless share icon-only <button>",
    ],
    expectedSemanticBugs: [
      "Color-only green/red seating dots with no text status",
      "Ambiguous 'Click here' and 'Read more' links",
      "Modal Tab focus-trap blocking Escape with non-focusable close <div>",
      "Informational seating chart <img> with filename alt='seatmap3.png'",
    ],
  },
];

export function getPresetById(id: string): PresetDefinition | undefined {
  return PRESETS.find((preset) => preset.id === id);
}
