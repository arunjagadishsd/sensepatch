/* SensePatch active-tab deterministic audit + live highlight + vision lens helper */
(() => {
  const AMBIGUOUS_LINK_RE =
    /^(click here|here|read more|learn more|more|details|view more|link|this link|go)$/i;

  function uniqueSelector(el) {
    if (!el || el.nodeType !== 1) return "body";
    if (el.id) return `#${CSS.escape(el.id)}`;
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 4) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const cls = Array.from(cur.classList || [])
        .filter((c) => !c.startsWith("sensepatch-"))
        .slice(0, 2);
      if (cls.length) part += "." + cls.map((c) => CSS.escape(c)).join(".");
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(
          (ch) => ch.tagName === cur.tagName
        );
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(part);
      cur = parent;
      depth += 1;
    }
    return parts.join(" > ");
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getAccessibleName(el) {
    const aria = el.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText?.trim() || "")
        .join(" ")
        .trim();
      if (text) return text;
    }
    if (el.id && ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl?.innerText?.trim()) return lbl.innerText.trim();
    }
    const alt = el.getAttribute("alt");
    if (alt && alt.trim()) return alt.trim();
    const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    return text.slice(0, 80);
  }

  function buildCompactA11yTree() {
    const lines = [];
    const htmlLang = document.documentElement.getAttribute("lang") || "";
    lines.push(`html[lang="${htmlLang || "MISSING"}"] title="${(document.title || "MISSING").slice(0, 40)}"`);
    const els = document.querySelectorAll(
      "h1,h2,h3,a[href],button,input,select,textarea,img,[role='dialog'],[role='button']"
    );
    for (const el of els) {
      if (lines.join("\n").length >= 960) break;
      if (!isVisible(el)) continue;
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role") || tag;
      const name = getAccessibleName(el);
      const flags = [];
      if ((tag === "button" || role === "button") && !name) flags.push("NAMELESS");
      if (tag === "a" && AMBIGUOUS_LINK_RE.test(name)) flags.push("AMBIGUOUS");
      if (tag === "img") {
        const alt = el.getAttribute("alt");
        if (alt === null) flags.push("NO_ALT");
        else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(alt.trim())) flags.push("FILENAME_ALT");
      }
      if (["input", "select", "textarea"].includes(tag) && !name) flags.push("UNLABELED");
      const flagStr = flags.length ? ` [${flags.join(",")}]` : "";
      lines.push(`- ${role}: "${name.slice(0, 40)}"${flagStr}`);
    }
    return lines.join("\n").slice(0, 1000);
  }

  function detectFocusTraps() {
    const traps = [];
    const dialogs = document.querySelectorAll('[role="dialog"], .modal, [data-modal]');
    for (const dlg of dialogs) {
      const closeBtn = dlg.querySelector(
        'button[aria-label*="close" i], button[data-dismiss], .close-btn'
      );
      const divClose = dlg.querySelector('.close-x, [class*="close"]:not(button):not(a)');
      if (!closeBtn && divClose) {
        traps.push({
          id: `trap-${traps.length + 1}`,
          selector: uniqueSelector(dlg),
          title: "Potential modal focus trap",
          description: "Dialog lacks a native focusable close <button>.",
          hasFocusableClose: false,
        });
      }
    }
    return traps;
  }

  function ensureLensStyle() {
    let style = document.getElementById("sensepatch-lens-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "sensepatch-lens-style";
      document.head.appendChild(style);
    }
    return style;
  }

  function applyLens(mode) {
    const style = ensureLensStyle();
    if (mode === "low-vision") {
      style.textContent = "body { filter: blur(2px) contrast(0.85) !important; }";
    } else if (mode === "deuteranopia") {
      let svg = document.getElementById("sensepatch-svg-filters");
      if (!svg) {
        svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.id = "sensepatch-svg-filters";
        svg.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden;");
        svg.innerHTML =
          '<filter id="sensepatch-deut"><feColorMatrix type="matrix" values="0.625 0.375 0 0 0 0.7 0.3 0 0 0 0 0.3 0.7 0 0 0 0 0 1 0"/></filter>';
        document.documentElement.appendChild(svg);
      }
      style.textContent = "body { filter: url(#sensepatch-deut) !important; }";
    } else {
      style.textContent = "";
    }
  }

  function highlightSelector(selector) {
    const existing = document.getElementById("sensepatch-highlight-box");
    if (existing) existing.remove();
    if (!selector) return;
    let target = null;
    try {
      target = document.querySelector(selector);
    } catch {
      return;
    }
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => {
      const rect = target.getBoundingClientRect();
      const box = document.createElement("div");
      box.id = "sensepatch-highlight-box";
      box.style.cssText = [
        "position:fixed",
        `top:${Math.max(0, rect.top - 4)}px`,
        `left:${Math.max(0, rect.left - 4)}px`,
        `width:${rect.width + 8}px`,
        `height:${rect.height + 8}px`,
        "border:3px solid #10b981",
        "border-radius:6px",
        "box-shadow:0 0 0 4px rgba(16,185,129,0.28)",
        "pointer-events:none",
        "z-index:2147483647",
      ].join(";");
      document.documentElement.appendChild(box);
      setTimeout(() => box.remove(), 3500);
    }, 120);
  }

  window.__sensepatchAudit = async function () {
    const start = performance.now();
    let violations = [];
    let passCount = 0;
    if (window.axe && typeof window.axe.run === "function") {
      const res = await window.axe.run(document, {
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
        },
      });
      violations = (res.violations || []).map((v) => ({
        id: v.id,
        impact: v.impact || "moderate",
        help: v.help,
        description: v.description,
        tags: v.tags || [],
        nodes: (v.nodes || []).slice(0, 3).map((n) => ({
          target: n.target || [],
          html: (n.html || "").slice(0, 200),
          failureSummary: n.failureSummary || "",
        })),
      }));
      passCount = (res.passes || []).length;
    }

    const focusTraps = detectFocusTraps();
    const compactA11yTree = buildCompactA11yTree();
    const htmlSnapshot = document.documentElement.outerHTML.slice(0, 48000);

    return {
      url: location.href,
      title: document.title,
      violations,
      passCount,
      focusTraps,
      compactA11yTree,
      htmlSnapshot,
      durationMs: Math.round(performance.now() - start),
    };
  };

  window.__sensepatchHighlight = highlightSelector;
  window.__sensepatchApplyLens = applyLens;
})();
