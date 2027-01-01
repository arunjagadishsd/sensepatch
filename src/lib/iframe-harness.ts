import type {
  DeterministicAuditResult,
  FocusNodeItem,
  VisionLensMode,
} from "@/types/audit";

export type HarnessInboundMessage =
  | { type: "RUN_AUDIT" }
  | { type: "HIGHLIGHT_SELECTOR"; selector: string; label?: string }
  | { type: "CLEAR_HIGHLIGHT" }
  | {
      type: "WALK_FOCUS";
      index?: number;
      direction?: "next" | "prev" | "reset";
      eventNotice?: string;
    }
  | { type: "ACTIVATE_CURRENT" }
  | { type: "SEND_ESCAPE" }
  | { type: "SET_VISION_FILTER"; mode: VisionLensMode }
  | { type: "RESET_HARNESS" };

export type HarnessOutboundMessage =
  | { type: "AUDIT_RESULT"; payload: DeterministicAuditResult }
  | {
      type: "FOCUS_STEP";
      payload: {
        index: number;
        total: number;
        node: FocusNodeItem | null;
        inModal?: boolean;
        modalTitle?: string;
        isTrapped?: boolean;
        trapReason?: string;
        eventNotice?: string;
      };
    };

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

const HARNESS_OVERLAY_STYLE = `
<style data-sensepatch-overlay="styles">
  [data-sensepatch-overlay="highlight-box"] {
    position: fixed;
    pointer-events: none;
    z-index: 2147483646;
    border: 3px solid #2563eb;
    border-radius: 6px;
    background: rgba(37, 99, 235, 0.14);
    box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.35), 0 0 24px rgba(37, 99, 235, 0.45);
    transition: top 140ms ease, left 140ms ease, width 140ms ease, height 140ms ease, opacity 140ms ease;
    animation: spPulse 1.4s ease-in-out infinite;
    display: none;
  }
  [data-sensepatch-overlay="highlight-badge"] {
    position: fixed;
    pointer-events: none;
    z-index: 2147483647;
    background: #0f172a;
    color: #f8fafc;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    padding: 4px 8px;
    border-radius: 6px;
    border: 1px solid #3b82f6;
    max-width: 320px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.35);
    display: none;
  }
  [data-sensepatch-overlay="highlight-box"][data-spotlight="true"] {
    background: transparent;
    border: 3px solid #38bdf8;
    box-shadow: 0 0 0 4px rgba(56, 189, 248, 0.45), 0 0 22px rgba(56, 189, 248, 0.55), 0 0 0 9999px rgba(2, 6, 23, 0.72);
    animation: spSpotlightPulse 1.6s ease-in-out infinite;
  }
  [data-sensepatch-overlay="blind-backdrop"] {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 2147483644;
    background: rgba(2, 6, 23, 0.72);
    display: none;
  }
  @keyframes spPulse {
    0%, 100% { box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35), 0 0 18px rgba(37, 99, 235, 0.35); }
    50% { box-shadow: 0 0 0 7px rgba(59, 130, 246, 0.18), 0 0 28px rgba(37, 99, 235, 0.55); }
  }
  @keyframes spSpotlightPulse {
    0%, 100% { box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.55), 0 0 18px rgba(56, 189, 248, 0.45), 0 0 0 9999px rgba(2, 6, 23, 0.72); }
    50% { box-shadow: 0 0 0 6px rgba(56, 189, 248, 0.3), 0 0 26px rgba(56, 189, 248, 0.7), 0 0 0 9999px rgba(2, 6, 23, 0.72); }
  }
</style>
`;

const HARNESS_SVG_DEFS = `
<svg data-sensepatch-overlay="svg-defs" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden;" aria-hidden="true">
  <defs>
    <filter id="sensepatch-deuteranopia-filter">
      <feColorMatrix type="matrix" values="
        0.625 0.375 0     0 0
        0.700 0.300 0     0 0
        0     0.300 0.700 0 0
        0     0     0     1 0" />
    </filter>
  </defs>
</svg>
`;

const HARNESS_RUNTIME_SCRIPT = `
(function () {
  var OVERLAY_ATTR = "data-sensepatch-overlay";
  var AMBIGUOUS_LINK_RE = /^(click here|read more|learn more|more|here|link|details|info|this|go|view)$/i;
  var FILENAME_ALT_RE = /\\.(png|jpe?g|gif|svg|webp)$/i;
  var FOCUSABLE_SELECTOR = [
    "a[href]",
    "button",
    "input",
    "select",
    "textarea",
    "summary",
    "[tabindex]"
  ].join(",");

  var cachedFocusNodes = [];
  var currentFocusIndex = -1;
  var lastWalkModal = null;
  var modalTriggerEl = null;
  var modalTriggerSelector = "";
  var modalTriggerIndex = -1;
  var pendingClickTriggerEl = null;
  var activeVisionMode = "default";
  var activeHighlightEl = null;
  var highlightTimer = null;
  var actionTimer = null;
  var isProbing = false;

  function clearPendingTimers() {
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    if (actionTimer !== null) {
      clearTimeout(actionTimer);
      actionTimer = null;
    }
  }

  function saveModalTrigger(el, selector, index) {
    var safeEl = el && !isOverlayNode(el) ? el : null;
    modalTriggerEl = safeEl;
    modalTriggerSelector = selector || (safeEl ? buildSelector(safeEl) : "");
    modalTriggerIndex = typeof index === "number" ? index : -1;
  }

  function clearModalTrigger() {
    modalTriggerEl = null;
    modalTriggerSelector = "";
    modalTriggerIndex = -1;
    pendingClickTriggerEl = null;
  }

  function resolveRestoreIndex(pageNodes) {
    if (!Array.isArray(pageNodes) || pageNodes.length === 0) return -1;
    if (modalTriggerSelector) {
      for (var i = 0; i < pageNodes.length; i++) {
        if (pageNodes[i].selector === modalTriggerSelector) {
          return i;
        }
      }
    }
    if (modalTriggerEl && (!document.contains || document.contains(modalTriggerEl))) {
      var liveSelector = buildSelector(modalTriggerEl);
      for (var j = 0; j < pageNodes.length; j++) {
        if (liveSelector && pageNodes[j].selector === liveSelector) {
          return j;
        }
        try {
          if (document.querySelector(pageNodes[j].selector) === modalTriggerEl) {
            return j;
          }
        } catch (err) {}
      }
    }
    if (modalTriggerIndex >= 0 && modalTriggerIndex < pageNodes.length) {
      return modalTriggerIndex;
    }
    return 0;
  }

  function withSuppressedFocus(fn) {
    var origFocus = HTMLElement.prototype.focus;
    var prevProbing = isProbing;
    isProbing = true;
    try {
      HTMLElement.prototype.focus = function () {};
      return fn();
    } finally {
      HTMLElement.prototype.focus = origFocus;
      isProbing = prevProbing;
    }
  }

  function getOpenModal() {
    var modals = document.querySelectorAll('[role="dialog"], .modal, [data-modal]');
    for (var i = 0; i < modals.length; i++) {
      var m = modals[i];
      if (isOverlayNode(m)) continue;
      if (isVisible(m)) return m;
    }
    return null;
  }

  function getModalTitle(modal) {
    if (!modal) return "Popup";
    var labelledBy = modal.getAttribute("aria-labelledby");
    if (labelledBy) {
      var ids = labelledBy.trim().split(/\\s+/);
      var parts = ids
        .map(function (id) {
          var node = document.getElementById(id);
          return node ? (node.textContent || "").replace(/\\s+/g, " ").trim() : "";
        })
        .filter(Boolean);
      if (parts.length > 0) return parts.join(" ");
    }
    var ariaLabel = modal.getAttribute("aria-label");
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
    var h = modal.querySelector("h1, h2, h3");
    if (h && h.textContent && h.textContent.trim()) {
      return h.textContent.replace(/\\s+/g, " ").trim().slice(0, 60);
    }
    return "Popup";
  }

  function probeModalTrapState(modal) {
    if (!modal) {
      return {
        blocksEscape: false,
        blocksTabEscape: false,
        hasFocusableClose: true,
        isTrapped: false,
        trapReason: ""
      };
    }
    var backdrop = modal.closest && modal.closest(".modal-backdrop");
    var wasBackdropOpen = Boolean(backdrop && backdrop.classList.contains("open"));
    var wasModalVisible = isVisible(modal);
    var origInlineDisplay = modal.style.display;
    var origHidden = modal.getAttribute("aria-hidden");
    var escapeEvent = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true
    });
    var focusables = Array.prototype.filter.call(
      modal.querySelectorAll(FOCUSABLE_SELECTOR),
      function (el) {
        return !el.hasAttribute("disabled") && el.getAttribute("tabindex") !== "-1";
      }
    );
    var tabTarget = focusables.length > 0 ? focusables[focusables.length - 1] : modal;
    var tabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      code: "Tab",
      bubbles: true,
      cancelable: true
    });
    withSuppressedFocus(function () {
      modal.dispatchEvent(escapeEvent);
      tabTarget.dispatchEvent(tabEvent);
      // Restore visibility if the synthetic Escape probe dismissed a fixed modal.
      if (wasModalVisible && !isVisible(modal)) {
        if (wasBackdropOpen && backdrop) {
          backdrop.classList.add("open");
        }
        modal.style.display = origInlineDisplay;
        if (origHidden === null) modal.removeAttribute("aria-hidden");
        else modal.setAttribute("aria-hidden", origHidden);
      }
    });
    var blocksEscape = escapeEvent.defaultPrevented;
    var blocksTabEscape = tabEvent.defaultPrevented;
    var closeCandidates = modal.querySelectorAll('.modal-close, [class*="close"], [data-close]');
    var hasFocusableClose = true;
    for (var j = 0; j < closeCandidates.length; j++) {
      var c = closeCandidates[j];
      var cTag = c.tagName.toLowerCase();
      var cTab = c.getAttribute("tabindex");
      var isNativeFocusable = cTag === "button" || (cTag === "a" && c.hasAttribute("href")) || cTab === "0";
      if (!isNativeFocusable) {
        hasFocusableClose = false;
        break;
      }
    }
    var isTrapped = blocksEscape || blocksTabEscape || !hasFocusableClose;
    var reasons = [];
    if (blocksEscape) reasons.push("Escape key is blocked");
    if (blocksTabEscape) reasons.push("Tab cannot leave popup");
    if (!hasFocusableClose) reasons.push("close button cannot be focused");
    return {
      blocksEscape: blocksEscape,
      blocksTabEscape: blocksTabEscape,
      hasFocusableClose: hasFocusableClose,
      isTrapped: isTrapped,
      trapReason: reasons.join(" · ")
    };
  }

  var boxEl = null;
  var badgeEl = null;
  var blindBackdropEl = null;

  function ensureOverlayNodes() {
    if (!blindBackdropEl) {
      blindBackdropEl = document.createElement("div");
      blindBackdropEl.setAttribute(OVERLAY_ATTR, "blind-backdrop");
      document.documentElement.appendChild(blindBackdropEl);
    }
    if (!boxEl) {
      boxEl = document.createElement("div");
      boxEl.setAttribute(OVERLAY_ATTR, "highlight-box");
      document.documentElement.appendChild(boxEl);
    }
    if (!badgeEl) {
      badgeEl = document.createElement("div");
      badgeEl.setAttribute(OVERLAY_ATTR, "highlight-badge");
      document.documentElement.appendChild(badgeEl);
    }
  }

  function isOverlayNode(el) {
    return !!(el && el.closest && el.closest("[" + OVERLAY_ATTR + "]"));
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }
    return String(value).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&");
  }

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) {
      var byId = "#" + cssEscape(el.id);
      try {
        if (document.querySelectorAll(byId).length === 1) return byId;
      } catch (err) {}
    }
    var parts = [];
    var cur = el;
    var depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 5) {
      var tag = cur.tagName.toLowerCase();
      var part = tag;
      if (cur.id) {
        parts.unshift("#" + cssEscape(cur.id));
        break;
      }
      var parent = cur.parentElement;
      if (parent) {
        var siblings = Array.prototype.filter.call(parent.children, function (c) {
          return c.tagName === cur.tagName;
        });
        if (siblings.length > 1) {
          var idx = siblings.indexOf(cur) + 1;
          part += ":nth-of-type(" + idx + ")";
        }
      }
      parts.unshift(part);
      cur = parent;
      depth++;
    }
    return parts.join(" > ");
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    var style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getImplicitRole(el) {
    var explicit = el.getAttribute("role");
    if (explicit) return explicit.trim().toLowerCase();
    var tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      var type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "button" || type === "submit" || type === "reset") return "button";
      return "textbox";
    }
    return tag;
  }

  function getLabelText(el) {
    var labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      var ids = labelledBy.trim().split(/\\s+/);
      var combined = ids
        .map(function (id) {
          var node = document.getElementById(id);
          return node ? (node.textContent || "").trim() : "";
        })
        .filter(Boolean)
        .join(" ");
      if (combined) return combined;
    }

    var ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

    var tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") {
      if (el.id) {
        try {
          var explicitLabel = document.querySelector('label[for="' + cssEscape(el.id) + '"]');
          if (explicitLabel && explicitLabel.textContent) {
            var lt = explicitLabel.textContent.trim();
            if (lt) return lt;
          }
        } catch (err) {}
      }
      var parentLabel = el.closest("label");
      if (parentLabel && parentLabel.textContent) {
        var pl = parentLabel.textContent.trim();
        if (pl) return pl;
      }
      var inputType = (el.getAttribute("type") || "").toLowerCase();
      if (inputType === "submit" || inputType === "button" || inputType === "reset") {
        var val = el.getAttribute("value");
        if (val && val.trim()) return val.trim();
      }
      var titleInput = el.getAttribute("title");
      if (titleInput && titleInput.trim()) return titleInput.trim();
      return "";
    }

    var img = el.querySelector && el.querySelector("img[alt]");
    var text = (el.textContent || "").replace(/\\s+/g, " ").trim();
    if (text) return text;
    if (img && img.getAttribute("alt") && img.getAttribute("alt").trim()) {
      return img.getAttribute("alt").trim();
    }
    var title = el.getAttribute("title");
    if (title && title.trim()) return title.trim();
    return "";
  }

  function isInteractiveRole(role) {
    return (
      role === "button" ||
      role === "link" ||
      role === "textbox" ||
      role === "checkbox" ||
      role === "radio" ||
      role === "combobox"
    );
  }

  function enumerateFocusNodes(rootEl) {
    var scope = rootEl && typeof rootEl.querySelectorAll === "function" ? rootEl : document;
    var raw = scope.querySelectorAll(FOCUSABLE_SELECTOR);
    var nodes = [];
    for (var i = 0; i < raw.length; i++) {
      var el = raw[i];
      if (isOverlayNode(el)) continue;
      if (el.hasAttribute("disabled")) continue;
      if (el.tagName.toLowerCase() === "input" && (el.getAttribute("type") || "").toLowerCase() === "hidden") {
        continue;
      }
      var tiAttr = el.getAttribute("tabindex");
      var tabIndex = tiAttr !== null ? parseInt(tiAttr, 10) : 0;
      if (isNaN(tabIndex)) tabIndex = 0;
      if (tabIndex < 0) continue;
      if (!isVisible(el)) continue;

      var role = getImplicitRole(el);
      var accessibleName = getLabelText(el);
      var rawText = (el.textContent || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ").trim();
      var textPreview = rawText.slice(0, 60);
      var isNameless = isInteractiveRole(role) && !accessibleName;
      var isAmbiguousLink = role === "link" && AMBIGUOUS_LINK_RE.test(accessibleName.trim());

      var announcement = role;
      if (isNameless) {
        announcement = role + " (unlabeled!)";
      } else if (isAmbiguousLink) {
        announcement = 'link "' + accessibleName + '" (ambiguous)';
      } else {
        announcement = role + ' "' + accessibleName + '"';
      }

      var rect = el.getBoundingClientRect();
      nodes.push({
        index: nodes.length,
        selector: buildSelector(el),
        tagName: el.tagName.toLowerCase(),
        role: role,
        accessibleName: accessibleName,
        textPreview: textPreview,
        announcement: announcement,
        tabIndex: tabIndex,
        isNameless: isNameless,
        isAmbiguousLink: isAmbiguousLink,
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        }
      });
    }
    return nodes;
  }

  function detectFocusTraps() {
    var modals = document.querySelectorAll('[role="dialog"], .modal, [data-modal]');
    var traps = [];
    var hasModalOpen = false;

    for (var i = 0; i < modals.length; i++) {
      var modal = modals[i];
      if (isOverlayNode(modal)) continue;
      var visible = isVisible(modal);
      if (visible) hasModalOpen = true;

      var selector = buildSelector(modal);
      var escapeEvent = new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true
      });
      var focusables = Array.prototype.filter.call(
        modal.querySelectorAll(FOCUSABLE_SELECTOR),
        function (el) {
          return !el.hasAttribute("disabled") && el.getAttribute("tabindex") !== "-1";
        }
      );
      var tabTarget = focusables.length > 0 ? focusables[focusables.length - 1] : modal;
      var tabEvent = new KeyboardEvent("keydown", {
        key: "Tab",
        code: "Tab",
        bubbles: true,
        cancelable: true
      });
      var origFocus = HTMLElement.prototype.focus;
      try {
        HTMLElement.prototype.focus = function () {};
        modal.dispatchEvent(escapeEvent);
        tabTarget.dispatchEvent(tabEvent);
      } finally {
        HTMLElement.prototype.focus = origFocus;
      }
      var blocksEscape = escapeEvent.defaultPrevented;
      var blocksTabEscape = tabEvent.defaultPrevented;

      var closeCandidates = modal.querySelectorAll('.modal-close, [class*="close"], [data-close]');
      var hasFocusableClose = true;
      var closeControlSelector;
      for (var j = 0; j < closeCandidates.length; j++) {
        var c = closeCandidates[j];
        var cTag = c.tagName.toLowerCase();
        var cTab = c.getAttribute("tabindex");
        var isNativeFocusable = cTag === "button" || (cTag === "a" && c.hasAttribute("href")) || cTab === "0";
        if (!isNativeFocusable) {
          hasFocusableClose = false;
          closeControlSelector = buildSelector(c);
          break;
        }
      }

      if (hasFocusableClose) {
        var allEls = modal.querySelectorAll("div, span");
        for (var k = 0; k < allEls.length; k++) {
          var t = (allEls[k].textContent || "").trim();
          if (t === "×" || t === "✕" || t === "✖") {
            var kTab = allEls[k].getAttribute("tabindex");
            if (kTab !== "0") {
              hasFocusableClose = false;
              closeControlSelector = buildSelector(allEls[k]);
              break;
            }
          }
        }
      }

      if (blocksEscape || blocksTabEscape || !hasFocusableClose) {
        traps.push({
          id: "modal-trap-" + i,
          selector: selector,
          title: blocksEscape ? "Modal blocks Escape & traps focus" : "Modal close control is not keyboard accessible",
          description:
            (blocksEscape ? "Escape keydown is defaultPrevented. " : "") +
            (blocksTabEscape ? "Tab keydown is trapped inside dialog. " : "") +
            (!hasFocusableClose ? "Close element is not a focusable <button>." : ""),
          blocksEscape: blocksEscape,
          blocksTabEscape: blocksTabEscape,
          hasFocusableClose: hasFocusableClose,
          closeControlSelector: closeControlSelector,
          severity: blocksEscape || blocksTabEscape ? "critical" : "serious"
        });
      }
    }

    return { focusTraps: traps, hasModalOpen: hasModalOpen };
  }

  function buildCompactA11yTree(htmlLangMissing, focusNodes, focusTraps) {
    var lines = [];
    var lang = (document.documentElement.getAttribute("lang") || "").trim();
    lines.push("html[lang=" + (lang ? lang : "MISSING") + "]");

    var headings = document.querySelectorAll("h1, h2, h3");
    for (var h = 0; h < Math.min(headings.length, 4); h++) {
      var ht = (headings[h].textContent || "").replace(/\\s+/g, " ").trim().slice(0, 48);
      if (ht) lines.push(headings[h].tagName.toLowerCase() + ' "' + ht + '"');
    }

    for (var i = 0; i < focusNodes.length; i++) {
      var fn = focusNodes[i];
      var tag = fn.role;
      var flag = "";
      if (fn.isNameless) flag = " [NAMELESS]";
      else if (fn.isAmbiguousLink) flag = " [AMBIGUOUS]";
      var label = fn.accessibleName ? fn.accessibleName.slice(0, 32) : "";
      lines.push(tag + (label ? ' "' + label + '"' : "") + flag);
    }

    var imgs = document.querySelectorAll("img");
    for (var m = 0; m < imgs.length; m++) {
      if (isOverlayNode(imgs[m])) continue;
      var alt = (imgs[m].getAttribute("alt") || "").trim();
      var imgFlag = !alt ? " [NO-ALT]" : FILENAME_ALT_RE.test(alt) ? " [FILENAME-ALT]" : "";
      lines.push('img alt="' + alt.slice(0, 28) + '"' + imgFlag);
    }

    var dots = document.querySelectorAll('[class*="dot-"], [class*="status-dot"]');
    if (dots.length > 0) {
      var emptyDots = 0;
      for (var d = 0; d < dots.length; d++) {
        if (!(dots[d].textContent || "").trim()) emptyDots++;
      }
      if (emptyDots > 0) {
        lines.push("status-dots x" + emptyDots + " [COLOR-ONLY]");
      }
    }

    for (var t = 0; t < focusTraps.length; t++) {
      var trap = focusTraps[t];
      lines.push(
        "modal " +
          trap.selector +
          (trap.blocksEscape ? " [BLOCKS-ESC]" : "") +
          (trap.blocksTabEscape ? " [TAB-TRAP]" : "") +
          (!trap.hasFocusableClose ? " [NONFOCUSABLE-CLOSE]" : "")
      );
    }

    var maxChars = 1000;
    var out = "";
    for (var k = 0; k < lines.length; k++) {
      var candidate = out ? out + "\\n" + lines[k] : lines[k];
      if (candidate.length > maxChars) break;
      out = candidate;
    }
    if (htmlLangMissing && !out) out = "html[lang=MISSING]";
    return out;
  }

  function showHighlight(el, labelText) {
    ensureOverlayNodes();
    if (!el) {
      boxEl.style.display = "none";
      boxEl.removeAttribute("data-spotlight");
      badgeEl.style.display = "none";
      badgeEl.textContent = "";
      activeHighlightEl = null;
      if (activeVisionMode === "blind-keyboard") {
        blindBackdropEl.style.display = "block";
      } else {
        blindBackdropEl.style.display = "none";
      }
      return;
    }
    activeHighlightEl = el;
    var rect = el.getBoundingClientRect();
    var pad = 4;
    boxEl.style.display = "block";
    boxEl.style.top = Math.max(0, rect.top - pad) + "px";
    boxEl.style.left = Math.max(0, rect.left - pad) + "px";
    boxEl.style.width = rect.width + pad * 2 + "px";
    boxEl.style.height = rect.height + pad * 2 + "px";

    if (activeVisionMode === "blind-keyboard") {
      boxEl.setAttribute("data-spotlight", "true");
      blindBackdropEl.style.display = "none";
    } else {
      boxEl.removeAttribute("data-spotlight");
      blindBackdropEl.style.display = "none";
    }

    if (labelText) {
      var maxBadgeW = Math.max(140, Math.min(280, window.innerWidth - 16));
      badgeEl.textContent = labelText;
      badgeEl.style.maxWidth = maxBadgeW + "px";
      badgeEl.style.display = "block";
      var badgeRect = badgeEl.getBoundingClientRect();
      var bw = Math.min(maxBadgeW, badgeRect.width || badgeEl.offsetWidth || 180);
      var bh = badgeRect.height || badgeEl.offsetHeight || 24;
      var maxTop = Math.max(8, window.innerHeight - bh - 8);
      var maxLeft = Math.max(8, window.innerWidth - bw - 8);
      var badgeTop = rect.top - bh - 6;
      if (badgeTop < 8) badgeTop = Math.min(maxTop, rect.bottom + 6);
      badgeTop = Math.max(8, Math.min(maxTop, badgeTop));
      var badgeLeft = Math.max(8, Math.min(maxLeft, rect.left));
      badgeEl.style.top = badgeTop + "px";
      badgeEl.style.left = badgeLeft + "px";
    } else {
      badgeEl.style.display = "none";
      badgeEl.textContent = "";
    }
  }

  function applyVisionFilter(mode) {
    activeVisionMode = mode || "default";
    ensureOverlayNodes();
    var body = document.body;
    if (!body) return;

    if (activeVisionMode === "deuteranopia") {
      body.style.filter = "url(#sensepatch-deuteranopia-filter)";
      boxEl.removeAttribute("data-spotlight");
      blindBackdropEl.style.display = "none";
    } else if (activeVisionMode === "low-vision") {
      body.style.filter = "blur(2.2px) contrast(0.72) brightness(1.06)";
      boxEl.removeAttribute("data-spotlight");
      blindBackdropEl.style.display = "none";
    } else if (activeVisionMode === "blind-keyboard") {
      body.style.filter = "none";
      if (activeHighlightEl) {
        showHighlight(activeHighlightEl, badgeEl.textContent || "");
      } else {
        boxEl.removeAttribute("data-spotlight");
        blindBackdropEl.style.display = "block";
      }
    } else {
      body.style.filter = "none";
      boxEl.removeAttribute("data-spotlight");
      blindBackdropEl.style.display = "none";
    }
  }

  function resetHarnessState() {
    clearPendingTimers();
    cachedFocusNodes = [];
    currentFocusIndex = -1;
    lastWalkModal = null;
    clearModalTrigger();
    activeHighlightEl = null;
    activeVisionMode = "default";
    if (document.body) {
      document.body.style.filter = "none";
    }
    if (blindBackdropEl) {
      blindBackdropEl.style.display = "none";
    }
    if (boxEl) {
      boxEl.style.display = "none";
      boxEl.removeAttribute("data-spotlight");
    }
    if (badgeEl) {
      badgeEl.style.display = "none";
      badgeEl.textContent = "";
    }
  }

  function runAudit() {
    var t0 = performance.now();
    var htmlLangMissing = !(document.documentElement.getAttribute("lang") || "").trim();
    var focusNodes = enumerateFocusNodes();
    cachedFocusNodes = focusNodes;
    var trapReport = detectFocusTraps();
    var bodyText = document.body ? (document.body.innerText || "") : "";
    var placeholderRe = /\\[Needs human review/i;
    var hasImagePlaceholder = Array.prototype.some.call(
      document.querySelectorAll("img[alt]"),
      function (el) { return placeholderRe.test(el.getAttribute("alt") || ""); }
    );
    var hasHeadingPlaceholder = Array.prototype.some.call(
      document.querySelectorAll("h1, h2, h3"),
      function (el) { return placeholderRe.test(el.textContent || ""); }
    );
    var hasLinkPlaceholder = Array.prototype.some.call(
      document.querySelectorAll("a[href]"),
      function (el) { return placeholderRe.test(el.textContent || ""); }
    );
    var hasButtonPlaceholder = Array.prototype.some.call(
      document.querySelectorAll("button"),
      function (el) {
        return placeholderRe.test(el.textContent || "") || placeholderRe.test(el.getAttribute("aria-label") || "");
      }
    );
    var features = {
      hasForms: document.querySelectorAll("input, select, textarea, form").length > 0,
      hasModals: document.querySelectorAll('[role="dialog"], .modal, [data-modal]').length > 0 || trapReport.focusTraps.length > 0,
      hasImages: document.querySelectorAll('img, svg[role="img"]').length > 0,
      hasLinks: document.querySelectorAll("a[href]").length > 0,
      hasDeadlines: /\\b(deadline|due|cutoff|expires|by\\s+\\d|before\\s+\\d|business\\s+day)\\b/i.test(bodyText),
      hasColorDots: document.querySelectorAll('[class*="dot-"], [class*="status-dot"]').length > 0,
      hasImagePlaceholder: hasImagePlaceholder,
      hasHeadingPlaceholder: hasHeadingPlaceholder,
      hasLinkPlaceholder: hasLinkPlaceholder,
      hasButtonPlaceholder: hasButtonPlaceholder
    };
    var compactA11yTree = buildCompactA11yTree(htmlLangMissing, focusNodes, trapReport.focusTraps);
    var estimatedA11yTokens = compactA11yTree ? Math.ceil(compactA11yTree.length / 4) : 0;

    function finish(violations, passesCount, incompleteCount, errorMsg) {
      var durationMs = Math.max(1, Math.round(performance.now() - t0));
      var payload = {
        timestamp: new Date().toISOString(),
        durationMs: durationMs,
        violations: violations,
        passesCount: passesCount,
        incompleteCount: incompleteCount,
        focusNodes: focusNodes,
        focusTraps: trapReport.focusTraps,
        compactA11yTree: compactA11yTree,
        estimatedA11yTokens: estimatedA11yTokens,
        hasModalOpen: trapReport.hasModalOpen,
        htmlLangMissing: htmlLangMissing,
        features: features
      };
      if (errorMsg) payload.error = errorMsg;
      window.parent.postMessage({ type: "AUDIT_RESULT", payload: payload }, "*");
    }

    if (!window.axe || typeof window.axe.run !== "function") {
      finish([], 0, 0, "axe-core unavailable inside sandbox");
      return;
    }

    try {
      window.axe
        .run(document, {
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]
          },
          exclude: [["[" + OVERLAY_ATTR + "]"]]
        })
        .then(function (results) {
          var violations = (results.violations || []).map(function (v) {
            return {
              id: v.id,
              impact: v.impact || null,
              description: v.description || "",
              help: v.help || "",
              helpUrl: v.helpUrl || "",
              tags: v.tags || [],
              nodes: (v.nodes || []).map(function (n) {
                return {
                  target: Array.isArray(n.target) ? n.target.map(String) : [],
                  html: n.html || "",
                  failureSummary: n.failureSummary || undefined
                };
              })
            };
          });
          finish(
            violations,
            (results.passes || []).length,
            (results.incomplete || []).length,
            undefined
          );
        })
        .catch(function (err) {
          finish([], 0, 0, err && err.message ? err.message : String(err));
        });
    } catch (err) {
      finish([], 0, 0, err && err.message ? err.message : String(err));
    }
  }

  function handleHighlight(selector, customLabel) {
    if (!selector) {
      showHighlight(null, "");
      return;
    }
    var target = null;
    try {
      target = document.querySelector(selector);
    } catch (err) {
      target = null;
    }
    if (!target) {
      showHighlight(null, "");
      return;
    }
    if (!isVisible(target)) {
      var backdrop = target.closest && target.closest(".modal-backdrop");
      if (backdrop) {
        backdrop.classList.add("open");
      }
    }
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (highlightTimer !== null) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(function () {
      highlightTimer = null;
      var r = target.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) {
        showHighlight(null, "");
        return;
      }
      var label = (typeof customLabel === "string" && customLabel.trim()) ? customLabel.trim() : selector;
      showHighlight(target, label);
    }, 60);
  }

  function handleWalkFocus(msg) {
    var isReset = Boolean(msg && msg.direction === "reset");
    if (isReset) {
      clearPendingTimers();
      lastWalkModal = null;
      clearModalTrigger();
      activeHighlightEl = null;
      currentFocusIndex = 0;
      if (boxEl) {
        boxEl.style.display = "none";
        boxEl.removeAttribute("data-spotlight");
      }
      if (badgeEl) {
        badgeEl.style.display = "none";
        badgeEl.textContent = "";
      }
      if (blindBackdropEl && activeVisionMode !== "blind-keyboard") {
        blindBackdropEl.style.display = "none";
      }
    }

    var openModal = getOpenModal();
    if (openModal) {
      cachedFocusNodes = enumerateFocusNodes(openModal);
      if (lastWalkModal !== openModal) {
        lastWalkModal = openModal;
        currentFocusIndex = 0;
      }
    } else {
      cachedFocusNodes = enumerateFocusNodes(document);
      if (lastWalkModal !== null) {
        lastWalkModal = null;
        currentFocusIndex = 0;
      }
    }

    var total = cachedFocusNodes.length;
    var modalTitle = openModal ? getModalTitle(openModal) : undefined;
    var trapState = openModal ? probeModalTrapState(openModal) : null;

    if (total === 0) {
      currentFocusIndex = -1;
      showHighlight(null, "");
      window.parent.postMessage(
        {
          type: "FOCUS_STEP",
          payload: {
            index: -1,
            total: 0,
            node: null,
            inModal: Boolean(openModal),
            modalTitle: modalTitle,
            isTrapped: trapState ? trapState.isTrapped : false,
            trapReason: trapState && trapState.trapReason ? trapState.trapReason : undefined,
            eventNotice: msg && msg.eventNotice ? msg.eventNotice : undefined
          }
        },
        "*"
      );
      return;
    }

    if (msg && typeof msg.index === "number" && msg.index >= 0) {
      currentFocusIndex = msg.index % total;
    } else if (msg && msg.direction === "reset") {
      currentFocusIndex = 0;
    } else if (msg && msg.direction === "prev") {
      currentFocusIndex = currentFocusIndex <= 0 ? total - 1 : currentFocusIndex - 1;
    } else {
      currentFocusIndex = currentFocusIndex < 0 ? 0 : (currentFocusIndex + 1) % total;
    }

    var node = cachedFocusNodes[currentFocusIndex];
    var target = null;
    try {
      target = (openModal || document).querySelector(node.selector) || document.querySelector(node.selector);
    } catch (err) {}

    if (target) {
      activeHighlightEl = target;
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      var prefix = openModal
        ? (trapState && trapState.isTrapped ? "TRAPPED · " : "Popup · ")
        : "";
      var badgeLabel =
        prefix + "#" + (currentFocusIndex + 1) + (openModal ? "/" + total : "") + " · " + node.announcement;
      if (highlightTimer !== null) clearTimeout(highlightTimer);
      highlightTimer = setTimeout(function () {
        highlightTimer = null;
        showHighlight(target, badgeLabel);
      }, 40);
    }

    window.parent.postMessage(
      {
        type: "FOCUS_STEP",
        payload: {
          index: currentFocusIndex,
          total: total,
          node: node,
          inModal: Boolean(openModal),
          modalTitle: modalTitle,
          isTrapped: trapState ? trapState.isTrapped : false,
          trapReason: trapState && trapState.trapReason ? trapState.trapReason : undefined,
          eventNotice: msg && msg.eventNotice ? msg.eventNotice : undefined
        }
      },
      "*"
    );
  }

  function handleActivateCurrent() {
    var node = currentFocusIndex >= 0 && cachedFocusNodes[currentFocusIndex]
      ? cachedFocusNodes[currentFocusIndex]
      : null;
    var target = null;
    if (node && node.selector) {
      try {
        target = document.querySelector(node.selector);
      } catch (err) {}
    }
    if (!target) target = activeHighlightEl;
    if (!target) return;

    var beforeModal = getOpenModal();
    var beforeTitle = beforeModal ? getModalTitle(beforeModal) : "Popup";
    var preTriggerEl = target;
    var preTriggerSelector = node && node.selector ? node.selector : buildSelector(target);
    var preTriggerIndex = currentFocusIndex;

    withSuppressedFocus(function () {
      if (typeof target.click === "function") {
        target.click();
      }
    });

    if (actionTimer !== null) clearTimeout(actionTimer);
    actionTimer = setTimeout(function () {
      actionTimer = null;
      var afterModal = getOpenModal();
      if (!beforeModal && afterModal) {
        saveModalTrigger(preTriggerEl, preTriggerSelector, preTriggerIndex);
        lastWalkModal = afterModal;
        handleWalkFocus({
          index: 0,
          eventNotice: 'Opened popup "' + getModalTitle(afterModal) + '".'
        });
      } else if (beforeModal && !afterModal) {
        var pageNodes = enumerateFocusNodes(document);
        var restoreIndex = resolveRestoreIndex(pageNodes);
        clearModalTrigger();
        lastWalkModal = null;
        handleWalkFocus({
          index: restoreIndex,
          eventNotice: 'Closed popup "' + beforeTitle + '". Returned to page.'
        });
      } else if (node) {
        handleWalkFocus({
          index: currentFocusIndex,
          eventNotice: "Activated " + node.announcement + "."
        });
      }
    }, 60);
  }

  function handleSendEscape() {
    var openModal = getOpenModal();
    if (!openModal) return;
    var modalTitle = getModalTitle(openModal);
    var dispatchTarget =
      activeHighlightEl && openModal.contains(activeHighlightEl)
        ? activeHighlightEl
        : openModal;

    var escapeEvent = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true
    });
    withSuppressedFocus(function () {
      dispatchTarget.dispatchEvent(escapeEvent);
    });

    if (actionTimer !== null) clearTimeout(actionTimer);
    actionTimer = setTimeout(function () {
      actionTimer = null;
      if (isVisible(openModal)) {
        var node = currentFocusIndex >= 0 && cachedFocusNodes[currentFocusIndex]
          ? cachedFocusNodes[currentFocusIndex]
          : null;
        window.parent.postMessage(
          {
            type: "FOCUS_STEP",
            payload: {
              index: currentFocusIndex,
              total: cachedFocusNodes.length,
              node: node,
              inModal: true,
              modalTitle: modalTitle,
              isTrapped: true,
              trapReason: "Escape key is blocked",
              eventNotice: 'Escape blocked! Keyboard user is trapped inside "' + modalTitle + '".'
            }
          },
          "*"
        );
      } else {
        var pageNodes = enumerateFocusNodes(document);
        var restoreIndex = resolveRestoreIndex(pageNodes);
        clearModalTrigger();
        lastWalkModal = null;
        handleWalkFocus({
          index: restoreIndex,
          eventNotice: 'Escape closed "' + modalTitle + '". Returned to page.'
        });
      }
    }, 50);
  }

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "RUN_AUDIT") {
      runAudit();
    } else if (data.type === "HIGHLIGHT_SELECTOR") {
      handleHighlight(data.selector, data.label);
    } else if (data.type === "CLEAR_HIGHLIGHT") {
      clearPendingTimers();
      currentFocusIndex = -1;
      lastWalkModal = null;
      clearModalTrigger();
      showHighlight(null, "");
    } else if (data.type === "RESET_HARNESS") {
      resetHarnessState();
    } else if (data.type === "WALK_FOCUS") {
      handleWalkFocus(data);
    } else if (data.type === "ACTIVATE_CURRENT") {
      handleActivateCurrent();
    } else if (data.type === "SEND_ESCAPE") {
      handleSendEscape();
    } else if (data.type === "SET_VISION_FILTER") {
      applyVisionFilter(data.mode);
    }
  });

  document.addEventListener("click", function (e) {
    if (activeVisionMode !== "blind-keyboard" || isProbing) return;
    var rawTarget = e && e.target ? e.target : null;
    if (rawTarget && !isOverlayNode(rawTarget) && !lastWalkModal) {
      pendingClickTriggerEl = rawTarget.closest ? (rawTarget.closest(FOCUSABLE_SELECTOR) || rawTarget) : rawTarget;
    }
    if (actionTimer !== null) clearTimeout(actionTimer);
    actionTimer = setTimeout(function () {
      actionTimer = null;
      var nowModal = getOpenModal();
      if (nowModal !== lastWalkModal) {
        if (nowModal) {
          if (pendingClickTriggerEl) {
            saveModalTrigger(pendingClickTriggerEl, buildSelector(pendingClickTriggerEl), -1);
            pendingClickTriggerEl = null;
          }
          handleWalkFocus({
            index: 0,
            eventNotice: 'Opened popup "' + getModalTitle(nowModal) + '".'
          });
        } else {
          var pageNodes = enumerateFocusNodes(document);
          var restoreIndex = resolveRestoreIndex(pageNodes);
          clearModalTrigger();
          lastWalkModal = null;
          handleWalkFocus({
            index: restoreIndex,
            eventNotice: "Closed popup. Returned to page."
          });
        }
      }
    }, 60);
  }, true);

  window.addEventListener("keydown", function (e) {
    if (activeVisionMode !== "blind-keyboard") return;
    if (!e.isTrusted || isProbing) return;
    if (e.key === "Tab") {
      e.preventDefault();
      handleWalkFocus({ direction: e.shiftKey ? "prev" : "next" });
    } else if (e.key === "Escape" && getOpenModal()) {
      e.preventDefault();
      handleSendEscape();
    }
  });

  window.addEventListener("scroll", function () {
    if (activeHighlightEl && boxEl && boxEl.style.display === "block") {
      showHighlight(activeHighlightEl, badgeEl.textContent || "");
    }
  }, true);

  function scheduleInitialAudit() {
    setTimeout(runAudit, 20);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scheduleInitialAudit, { once: true });
  } else {
    scheduleInitialAudit();
  }
})();
`;

export function buildSandboxedSrcdoc(rawHtml: string, axeSource: string): string {
  const safeAxe = axeSource.replace(/<\/script/gi, "<\\/script");
  const injectedBundle = [
    HARNESS_OVERLAY_STYLE,
    HARNESS_SVG_DEFS,
    `<script data-sensepatch-overlay="axe">${safeAxe}</script>`,
    `<script data-sensepatch-overlay="harness">${HARNESS_RUNTIME_SCRIPT}</script>`,
  ].join("\n");

  const trimmed = (rawHtml || "").trim();
  const hasHtmlTag = /<html[\s>]/i.test(trimmed);

  if (!hasHtmlTag) {
    // Wrap partial snippets without auto-adding lang so axe still catches missing lang.
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
</head>
<body>
${trimmed}
${injectedBundle}
</body>
</html>`;
  }

  const lower = trimmed.toLowerCase();
  const bodyCloseIdx = lower.lastIndexOf("</body>");
  if (bodyCloseIdx !== -1) {
    return (
      trimmed.slice(0, bodyCloseIdx) +
      "\n" +
      injectedBundle +
      "\n" +
      trimmed.slice(bodyCloseIdx)
    );
  }

  const htmlCloseIdx = lower.lastIndexOf("</html>");
  if (htmlCloseIdx !== -1) {
    return (
      trimmed.slice(0, htmlCloseIdx) +
      "\n" +
      injectedBundle +
      "\n" +
      trimmed.slice(htmlCloseIdx)
    );
  }

  return `${trimmed}\n${injectedBundle}`;
}
