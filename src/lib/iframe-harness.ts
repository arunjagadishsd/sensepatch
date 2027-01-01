import type {
  DeterministicAuditResult,
  FocusNodeItem,
  VisionLensMode,
  VoiceCommandResultPayload,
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
  | { type: "VOICE_COMMAND"; command: string }
  | { type: "RESET_HARNESS" };

export type HarnessOutboundMessage =
  | { type: "AUDIT_RESULT"; payload: DeterministicAuditResult }
  | { type: "VOICE_COMMAND_RESULT"; payload: VoiceCommandResultPayload }
  | {
      type: "FOCUS_STEP";
      payload: {
        index: number;
        total: number;
        node: FocusNodeItem | null;
        inModal?: boolean;
        modalTitle?: string;
        isTrapped?: boolean;
        hasDismissalIssue?: boolean;
        hasKeyboardExitControl?: boolean;
        keyboardExitControl?: string;
        trapReason?: string;
        eventNotice?: string;
        nextAnnouncement?: string;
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

const HARNESS_EARLY_ERROR_CAPTURE_SCRIPT = String.raw`<script data-sensepatch-overlay="runtime-capture">
(function () {
  var list = [];
  window.__sensepatchRuntimeErrors = list;
  window.__sensepatchRuntimeCaptureInstalled = true;
  function isNoise(message, source) {
    var m = String(message || "");
    if (/data-sensepatch-overlay|sensepatch-overlay|\[SensePatch\]/i.test(m)) return true;
    if (source && /data-sensepatch-overlay|sensepatch-overlay/i.test(String(source))) return true;
    return false;
  }
  function record(message, source) {
    if (!message) return;
    if (isNoise(message, source)) return;
    var text = String(message).replace(/\s+/g, " ").trim().slice(0, 240);
    if (!text) return;
    if (list.indexOf(text) === -1) list.push(text);
    if (list.length > 20) list.splice(0, list.length - 20);
  }
  window.__sensepatchRecordRuntimeError = record;
  window.addEventListener("error", function (event) {
    if (event && event.target && event.target !== window && event.target.nodeType === 1) {
      try { if (event.target.closest && event.target.closest("[data-sensepatch-overlay]")) return; } catch (err) {}
    }
    var msg = event && (event.message || (event.error && event.error.message));
    if (!msg && event && event.target && event.target !== window && event.target.src) {
      msg = "Failed to load resource: " + event.target.src;
    }
    record(msg || "", event && event.filename);
  }, true);
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event && event.reason;
    var msg = reason && reason.message ? reason.message : reason ? String(reason) : "Unhandled promise rejection";
    record(msg, "");
  });
  try {
    window.onerror = function (message, source) {
      record(message, source);
      return false;
    };
  } catch (err) {}
})();
</script>`;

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
  var runtimeErrorFallbackInstalled = false;

  function isOverlayRuntimeMessage(message, source) {
    var text = String(message || "");
    if (/data-sensepatch-overlay|sensepatch-overlay|\\[SensePatch\\]/i.test(text)) return true;
    if (source && /data-sensepatch-overlay|sensepatch-overlay/i.test(String(source))) return true;
    return false;
  }

  function getRuntimeErrors() {
    var list = window.__sensepatchRuntimeErrors;
    if (!Array.isArray(list)) {
      list = [];
      try {
        window.__sensepatchRuntimeErrors = list;
      } catch (err) {}
    }
    return list;
  }

  function pushRuntimeError(message, source) {
    if (!message) return;
    if (isOverlayRuntimeMessage(message, source)) return;
    var list = getRuntimeErrors();
    var text = String(message).replace(/\\s+/g, " ").trim().slice(0, 240);
    if (!text) return;
    if (list.indexOf(text) === -1) list.push(text);
    if (list.length > 20) list.splice(0, list.length - 20);
  }

  function installRuntimeErrorCapture() {
    if (
      window.__sensepatchRuntimeCaptureInstalled &&
      typeof window.__sensepatchRecordRuntimeError === "function"
    ) {
      return;
    }
    if (runtimeErrorFallbackInstalled) return;
    runtimeErrorFallbackInstalled = true;
    try {
      window.addEventListener("error", function (event) {
        if (event && event.target && event.target !== window && event.target.nodeType === 1) {
          try {
            if (event.target.closest && event.target.closest("[data-sensepatch-overlay]")) return;
          } catch (err) {}
        }
        var msg = event && (event.message || (event.error && event.error.message));
        if (!msg && event && event.target && event.target !== window && event.target.src) {
          msg = "Failed to load resource: " + event.target.src;
        }
        if (!msg && typeof event === "string") msg = event;
        pushRuntimeError(msg || (event && event.reason ? String(event.reason) : ""), event && event.filename);
      }, true);
      window.addEventListener("unhandledrejection", function (event) {
        var reason = event && event.reason;
        var msg = reason && reason.message ? reason.message : reason ? String(reason) : "Unhandled promise rejection";
        pushRuntimeError(msg, "");
      });
      if (typeof window.onerror !== "function") {
        window.onerror = function (message) {
          pushRuntimeError(message, "");
          return false;
        };
      }
    } catch (err) {}
  }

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

  function hasConcealedState(el) {
    if (!el || !el.getAttribute) return true;
    if (el.hasAttribute && (el.hasAttribute("hidden") || el.hasAttribute("inert"))) return true;
    if ((el.getAttribute("aria-hidden") || "").toLowerCase() === "true") return true;
    try {
      if (el.closest && el.closest('[aria-hidden="true"]')) return true;
      if (el.closest && el.closest("[inert]")) return true;
    } catch (err) {}
    return false;
  }

  function isConcealedModal(el) {
    if (!el) return true;
    if (hasConcealedState(el)) return true;
    return !isVisible(el);
  }

  function getOpenModal() {
    var modals = document.querySelectorAll('[role="dialog"], .modal, [data-modal]');
    for (var i = 0; i < modals.length; i++) {
      var m = modals[i];
      if (isOverlayNode(m)) continue;
      if (isConcealedModal(m)) continue;
      return m;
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

  function isSelfVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    var style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    return true;
  }

  function isElementFocusableCandidate(el, modalVisible) {
    if (!el || isOverlayNode(el)) return false;
    if (el.hasAttribute("disabled")) return false;
    if (el.tagName.toLowerCase() === "input" && (el.getAttribute("type") || "").toLowerCase() === "hidden") {
      return false;
    }
    var tabAttr = el.getAttribute("tabindex");
    if (tabAttr !== null) {
      var ti = parseInt(tabAttr, 10);
      if (!isNaN(ti) && ti < 0) return false;
    }
    if (hasConcealedState(el)) return false;
    return modalVisible ? isVisible(el) : isSelfVisible(el);
  }

  function getModalFocusables(modal, modalVisible) {
    var raw = modal.querySelectorAll(FOCUSABLE_SELECTOR);
    return Array.prototype.filter.call(raw, function (el) {
      return isElementFocusableCandidate(el, modalVisible);
    });
  }

  function isCloseButtonCandidate(el, modalVisible) {
    if (!el || el.tagName.toLowerCase() !== "button") return false;
    if (el.hasAttribute("disabled")) return false;
    var tabAttr = el.getAttribute("tabindex");
    if (tabAttr !== null) {
      var ti = parseInt(tabAttr, 10);
      if (!isNaN(ti) && ti < 0) return false;
    }
    if (hasConcealedState(el)) return false;
    return modalVisible ? isVisible(el) : isSelfVisible(el);
  }

  function findCloseControl(modal, modalVisible) {
    var classCandidates = modal.querySelectorAll('.modal-close, [class*="close"], [data-close]');
    var invalidSelector = "";
    var i;
    for (i = 0; i < classCandidates.length; i++) {
      var c = classCandidates[i];
      if (isCloseButtonCandidate(c, modalVisible)) {
        return { hasFocusableClose: true, selector: buildSelector(c) };
      }
      if (!invalidSelector) invalidSelector = buildSelector(c);
    }
    var all = modal.querySelectorAll("button, div, span, a");
    for (i = 0; i < all.length; i++) {
      var el = all[i];
      if (isOverlayNode(el)) continue;
      var text = (el.textContent || "").replace(/\\s+/g, " ").trim();
      var aria = (el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim();
      var glyph = text === "×" || text === "✕" || text === "✖";
      var namedClose =
        /^(close|dismiss)$/i.test(text) ||
        /^(close|dismiss)$/i.test(aria) ||
        /\\bclose\\b/i.test(aria);
      if (!glyph && !namedClose) continue;
      if (isCloseButtonCandidate(el, modalVisible)) {
        return { hasFocusableClose: true, selector: buildSelector(el) };
      }
      if (!invalidSelector) invalidSelector = buildSelector(el);
    }
    return { hasFocusableClose: false, selector: invalidSelector || undefined };
  }

  function captureModalProbeState(modal) {
    var backdrop = modal.closest ? modal.closest(".modal-backdrop") : null;
    return {
      visible: !isConcealedModal(modal),
      display: modal.style.display,
      visibility: modal.style.visibility,
      opacity: modal.style.opacity,
      className: modal.getAttribute("class"),
      ariaHidden: modal.getAttribute("aria-hidden"),
      hiddenAttr: modal.getAttribute("hidden"),
      inertAttr: modal.getAttribute("inert"),
      backdrop: backdrop,
      backdropClass: backdrop ? backdrop.getAttribute("class") : null
    };
  }

  function setElementClass(el, classStr) {
    if (!el) return;
    if (!el.classList) {
      if (classStr === null) el.removeAttribute("class");
      else el.setAttribute("class", classStr);
      return;
    }
    var desired = (classStr || "").split(/\\s+/).filter(Boolean);
    var current = (el.getAttribute("class") || "").split(/\\s+/).filter(Boolean);
    var i;
    for (i = 0; i < current.length; i++) {
      if (desired.indexOf(current[i]) === -1) el.classList.remove(current[i]);
    }
    for (i = 0; i < desired.length; i++) {
      if (!el.classList.contains(desired[i])) el.classList.add(desired[i]);
    }
  }

  function temporarilyRevealModal(modal, snap) {
    if (!modal) return;
    if (snap && snap.backdrop && snap.backdrop.classList) {
      snap.backdrop.classList.add("open");
    }
    if (modal.hasAttribute && modal.hasAttribute("hidden")) {
      modal.removeAttribute("hidden");
    }
    if ((modal.getAttribute("aria-hidden") || "").toLowerCase() === "true") {
      modal.removeAttribute("aria-hidden");
    }
    if (!isVisible(modal)) {
      modal.style.display = "block";
    }
  }

  function restoreModalProbeState(modal, snap) {
    if (!modal || !snap) return;
    modal.style.display = snap.display;
    modal.style.visibility = snap.visibility;
    modal.style.opacity = snap.opacity;
    setElementClass(modal, snap.className);
    if (snap.ariaHidden === null) modal.removeAttribute("aria-hidden");
    else modal.setAttribute("aria-hidden", snap.ariaHidden);
    if (snap.hiddenAttr === null) modal.removeAttribute("hidden");
    else modal.setAttribute("hidden", snap.hiddenAttr);
    if (snap.inertAttr === null) modal.removeAttribute("inert");
    else modal.setAttribute("inert", snap.inertAttr);
    if (snap.backdrop) setElementClass(snap.backdrop, snap.backdropClass);
  }

  function probeModalTrapState(modal) {
    if (!modal) {
      return {
        selector: "",
        blocksEscape: false,
        blocksTabEscape: false,
        hasFocusableClose: true,
        escapeCloses: false,
        focusContainment: false,
        noEscapeTrap: true,
        isTrapped: false,
        hasDismissalIssue: false,
        hasKeyboardExitControl: false,
        keyboardExitControl: undefined,
        trapReason: "",
        closeControlSelector: undefined
      };
    }
    var selector = buildSelector(modal);
    var modalOpen = !isConcealedModal(modal);
    var closeInfo = findCloseControl(modal, modalOpen);
    var hasFocusableClose = closeInfo.hasFocusableClose;
    if (!modalOpen) {
      return {
        selector: selector,
        blocksEscape: false,
        blocksTabEscape: false,
        hasFocusableClose: hasFocusableClose,
        escapeCloses: false,
        focusContainment: false,
        noEscapeTrap: true,
        isTrapped: false,
        hasDismissalIssue: false,
        hasKeyboardExitControl: false,
        keyboardExitControl: undefined,
        trapReason: "",
        closeControlSelector: closeInfo.selector
      };
    }

    var snap = captureModalProbeState(modal);
    var focusables = getModalFocusables(modal, true);
    var escapeEvent = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true
    });
    var escapeCloses = false;
    withSuppressedFocus(function () {
      try {
        modal.dispatchEvent(escapeEvent);
      } catch (err) {}
      escapeCloses = !isVisible(modal) || hasConcealedState(modal);
    });
    restoreModalProbeState(modal, snap);

    var blocksEscape = !escapeCloses;
    var noEscapeTrap = !blocksEscape;

    var tabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      code: "Tab",
      bubbles: true,
      cancelable: true
    });
    var tabTarget = focusables.length > 0 ? focusables[focusables.length - 1] : modal;
    var attemptedFocusEl = null;
    var activeElementShadowed = false;
    var origActiveElementDesc = null;
    withSuppressedFocus(function () {
      var suppressedFocus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function () {
        attemptedFocusEl = this;
      };
      try {
        origActiveElementDesc = Object.getOwnPropertyDescriptor(document, "activeElement");
        Object.defineProperty(document, "activeElement", {
          configurable: true,
          get: function () {
            return tabTarget;
          }
        });
        activeElementShadowed = true;
      } catch (err) {}
      try {
        tabTarget.dispatchEvent(tabEvent);
      } catch (err) {}
      finally {
        if (activeElementShadowed) {
          try {
            if (origActiveElementDesc) {
              Object.defineProperty(document, "activeElement", origActiveElementDesc);
            } else {
              delete document.activeElement;
            }
          } catch (err) {}
        }
        HTMLElement.prototype.focus = suppressedFocus;
      }
    });
    restoreModalProbeState(modal, snap);

    var tabIntercepted = tabEvent.defaultPrevented;
    var enoughControls = focusables.length >= 2;
    var blocksTabEscape = tabIntercepted && !enoughControls;
    var focusContainment =
      enoughControls &&
      tabIntercepted &&
      (!attemptedFocusEl || attemptedFocusEl === focusables[0]);
    var hasKeyboardExitControl = false;
    var keyboardExitControl = undefined;
    var maxExitChecks = Math.min(focusables.length, 6);
    for (var ei = 0; ei < maxExitChecks; ei++) {
      var candidateEl = focusables[ei];
      var cTag = candidateEl.tagName ? candidateEl.tagName.toLowerCase() : "";
      var cType = (candidateEl.getAttribute("type") || "").toLowerCase();
      if (
        cTag === "textarea" ||
        cTag === "select" ||
        (cTag === "input" && cType !== "button" && cType !== "submit" && cType !== "reset")
      ) {
        continue;
      }
      var exitSnap = captureModalProbeState(modal);
      var closedByEl = false;
      withSuppressedFocus(function () {
        try {
          if (typeof candidateEl.click === "function") {
            candidateEl.click();
          }
        } catch (err) {}
        closedByEl = !isVisible(modal) || hasConcealedState(modal);
      });
      restoreModalProbeState(modal, exitSnap);
      if (closedByEl) {
        hasKeyboardExitControl = true;
        keyboardExitControl =
          (getLabelText(candidateEl) || candidateEl.textContent || "")
            .replace(/\\s+/g, " ")
            .trim()
            .slice(0, 40) || "button";
        break;
      }
    }

    var isTrueKeyboardTrap = blocksEscape && !hasKeyboardExitControl;
    var hasDismissalIssue = blocksEscape || blocksTabEscape || !hasFocusableClose;
    var reasons = [];
    if (isTrueKeyboardTrap) {
      reasons.push("Escape is blocked and no keyboard-accessible button closes this popup");
    } else {
      if (blocksEscape) reasons.push("Escape key is blocked");
      if (blocksTabEscape) reasons.push("Tab cannot leave popup");
      if (!hasFocusableClose) reasons.push("close icon cannot be focused");
      if (hasKeyboardExitControl && keyboardExitControl) {
        reasons.push('only "' + keyboardExitControl + '" closes it');
      }
    }
    return {
      selector: selector,
      blocksEscape: blocksEscape,
      blocksTabEscape: blocksTabEscape,
      hasFocusableClose: hasFocusableClose,
      escapeCloses: escapeCloses,
      focusContainment: focusContainment,
      noEscapeTrap: noEscapeTrap,
      hasKeyboardExitControl: hasKeyboardExitControl,
      keyboardExitControl: keyboardExitControl,
      isTrueKeyboardTrap: isTrueKeyboardTrap,
      hasDismissalIssue: hasDismissalIssue,
      isTrapped: isTrueKeyboardTrap,
      trapReason: reasons.join(" · "),
      closeControlSelector: closeInfo.selector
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

  function probeElementTabTrap(el) {
    if (!el || isOverlayNode(el)) {
      return { blocksTabForward: false, blocksTabBackward: false, isTrapped: false };
    }
    function probeDir(shiftKey) {
      var ev = new KeyboardEvent("keydown", {
        key: "Tab",
        code: "Tab",
        shiftKey: shiftKey,
        bubbles: true,
        cancelable: true
      });
      var attemptedFocusEl = null;
      var activeElementShadowed = false;
      var origActiveElementDesc = null;
      withSuppressedFocus(function () {
        var suppressedFocus = HTMLElement.prototype.focus;
        HTMLElement.prototype.focus = function () {
          attemptedFocusEl = this;
        };
        try {
          origActiveElementDesc = Object.getOwnPropertyDescriptor(document, "activeElement");
          Object.defineProperty(document, "activeElement", {
            configurable: true,
            get: function () {
              return el;
            }
          });
          activeElementShadowed = true;
        } catch (err) {}
        try {
          el.dispatchEvent(ev);
        } catch (err) {}
        finally {
          if (activeElementShadowed) {
            try {
              if (origActiveElementDesc) {
                Object.defineProperty(document, "activeElement", origActiveElementDesc);
              } else {
                delete document.activeElement;
              }
            } catch (err) {}
          }
          HTMLElement.prototype.focus = suppressedFocus;
        }
      });
      var movedElsewhere = Boolean(attemptedFocusEl && attemptedFocusEl !== el && isVisible(attemptedFocusEl));
      return Boolean(ev.defaultPrevented && !movedElsewhere);
    }
    var blocksTabForward = probeDir(false);
    var blocksTabBackward = probeDir(true);
    return {
      blocksTabForward: blocksTabForward,
      blocksTabBackward: blocksTabBackward,
      isTrapped: blocksTabForward || blocksTabBackward
    };
  }

  function detectFocusTraps() {
    var modals = document.querySelectorAll('[role="dialog"], .modal, [data-modal]');
    var traps = [];
    var verification = [];
    var hasModalOpen = false;

    for (var i = 0; i < modals.length; i++) {
      var modal = modals[i];
      if (isOverlayNode(modal)) continue;
      var wasOpen = !isConcealedModal(modal);
      if (wasOpen) hasModalOpen = true;

      var outerSnap = captureModalProbeState(modal);
      var probe = null;
      try {
        if (!wasOpen) {
          withSuppressedFocus(function () {
            temporarilyRevealModal(modal, outerSnap);
          });
        }
        probe = probeModalTrapState(modal);
      } finally {
        restoreModalProbeState(modal, outerSnap);
      }

      if (!probe) continue;
      verification.push({
        selector: probe.selector,
        hasFocusableClose: probe.hasFocusableClose,
        escapeCloses: probe.escapeCloses,
        focusContainment: probe.focusContainment,
        noEscapeTrap: probe.noEscapeTrap,
        hasKeyboardExitControl: probe.hasKeyboardExitControl,
        keyboardExitControl: probe.keyboardExitControl,
        isTrueKeyboardTrap: probe.isTrueKeyboardTrap
      });

      if (probe.hasDismissalIssue) {
        var trapTitle = probe.isTrueKeyboardTrap
          ? "Keyboard trap inside modal (no keyboard exit)"
          : probe.blocksEscape
            ? "Incomplete modal dismissal (Escape blocked)"
            : probe.blocksTabEscape
              ? "Modal Tab loop with single control"
              : "Modal close control is not keyboard accessible";
        var trapDesc =
          (probe.blocksEscape ? "Escape key does not dismiss the dialog. " : "") +
          (probe.blocksTabEscape ? "Tab keydown is intercepted with fewer than two focusable controls. " : "") +
          (!probe.hasFocusableClose ? "Close element is not a focusable <button>. " : "") +
          (probe.hasKeyboardExitControl && probe.keyboardExitControl
            ? 'Keyboard users can still exit via "' + probe.keyboardExitControl + '", but standard dialog dismissal is incomplete.'
            : "");
        traps.push({
          id: "modal-trap-" + i,
          selector: probe.selector,
          title: trapTitle,
          description: trapDesc.trim(),
          blocksEscape: probe.blocksEscape,
          blocksTabEscape: probe.blocksTabEscape,
          hasFocusableClose: probe.hasFocusableClose,
          closeControlSelector: probe.closeControlSelector,
          severity: probe.isTrueKeyboardTrap ? "critical" : "serious",
          isTrueKeyboardTrap: probe.isTrueKeyboardTrap,
          hasKeyboardExitControl: probe.hasKeyboardExitControl,
          keyboardExitControl: probe.keyboardExitControl,
          trapKind: "modal"
        });
      }
    }

    var modalList = collectModalElements();
    var nonModalCandidates = document.querySelectorAll(FOCUSABLE_SELECTOR);
    var elemChecked = 0;
    var elemTrapIdx = 0;
    for (var ni = 0; ni < nonModalCandidates.length && elemChecked < 60; ni++) {
      var nmEl = nonModalCandidates[ni];
      if (!isElementFocusableCandidate(nmEl, true)) continue;
      if (isElementInsideAnyModal(nmEl, modalList)) continue;
      elemChecked++;
      var elemProbe = probeElementTabTrap(nmEl);
      if (elemProbe.isTrapped) {
        var dirText =
          elemProbe.blocksTabForward && elemProbe.blocksTabBackward
            ? "Tab and Shift+Tab"
            : elemProbe.blocksTabForward
              ? "Tab"
              : "Shift+Tab";
        var elSel = buildSelector(nmEl);
        var elRole = getImplicitRole(nmEl);
        var elLabel = (getLabelText(nmEl) || "").slice(0, 40);
        traps.push({
          id: "element-trap-" + elemTrapIdx,
          selector: elSel,
          title: "Keyboard trap on " + elRole + (elLabel ? ' "' + elLabel + '"' : ""),
          description:
            dirText +
            " navigation is blocked on " +
            elSel +
            " (keydown preventDefault prevents keyboard users from leaving this control).",
          blocksEscape: false,
          blocksTabEscape: true,
          hasFocusableClose: true,
          severity: "critical",
          isTrueKeyboardTrap: true,
          hasKeyboardExitControl: false,
          trapKind: "element"
        });
        elemTrapIdx++;
      }
    }

    return { focusTraps: traps, hasModalOpen: hasModalOpen, modalVerification: verification };
  }

  function collectModalElements() {
    var modals = document.querySelectorAll('[role="dialog"], .modal, [data-modal]');
    var list = [];
    for (var i = 0; i < modals.length; i++) {
      if (!isOverlayNode(modals[i])) list.push(modals[i]);
    }
    return list;
  }

  function isElementInsideAnyModal(el, modalList) {
    for (var i = 0; i < modalList.length; i++) {
      if (modalList[i] === el) return true;
      if (modalList[i].contains && modalList[i].contains(el)) return true;
    }
    return false;
  }

  function findModalTriggerCandidates(modalList) {
    var raw = document.querySelectorAll(
      'button, [role="button"], [aria-haspopup="dialog"], [aria-controls], [data-modal-open]'
    );
    var strong = [];
    var weak = [];
    var seen = [];
    for (var i = 0; i < raw.length; i++) {
      var el = raw[i];
      if (isOverlayNode(el) || !isVisible(el)) continue;
      if (isElementInsideAnyModal(el, modalList)) continue;
      if (seen.indexOf(el) !== -1) continue;
      seen.push(el);
      var explicit =
        el.getAttribute("aria-haspopup") === "dialog" || el.hasAttribute("data-modal-open");
      if (!explicit) {
        var controls = (el.getAttribute("aria-controls") || "").trim();
        if (controls) {
          var ids = controls.split(/\\s+/);
          for (var m = 0; m < modalList.length; m++) {
            if (modalList[m].id && ids.indexOf(modalList[m].id) !== -1) {
              explicit = true;
              break;
            }
          }
        }
      }
      var label = (getLabelText(el) || el.textContent || "").replace(/\\s+/g, " ").trim();
      if (
        /(close|dismiss|cancel|delete|remove|submit|print|save|share|download|reset)/i.test(label) &&
        !explicit
      ) {
        continue;
      }
      if (explicit) {
        strong.push(el);
      } else if (
        /(open|show|view|rules|policy|details|breakdown|zone|fee|popup|dialog|modal|cutoff|info|help|more)/i.test(
          label
        )
      ) {
        weak.push(el);
      }
    }
    return strong.concat(weak).slice(0, 8);
  }

  function captureAllModalStates(modalList) {
    var states = [];
    for (var i = 0; i < modalList.length; i++) {
      states.push({ modal: modalList[i], snap: captureModalProbeState(modalList[i]) });
    }
    return states;
  }

  function restoreAllModalStates(states) {
    for (var i = 0; i < states.length; i++) {
      restoreModalProbeState(states[i].modal, states[i].snap);
    }
  }

  function probeModalTriggerOpensModal() {
    var modalList = collectModalElements();
    if (modalList.length === 0) return true;
    if (getOpenModal()) return true;
    var candidates = findModalTriggerCandidates(modalList);
    if (candidates.length === 0) return false;
    for (var c = 0; c < candidates.length; c++) {
      var candidate = candidates[c];
      var states = captureAllModalStates(modalList);
      var opened = false;
      withSuppressedFocus(function () {
        try {
          if (typeof candidate.click === "function") candidate.click();
        } catch (err) {}
      });
      opened = Boolean(getOpenModal());
      restoreAllModalStates(states);
      if (opened) return true;
    }
    return false;
  }

  function countVisibleWords() {
    var body = document.body;
    if (!body) return 0;
    var text =
      typeof body.innerText === "string" ? body.innerText : body.textContent || "";
    var trimmed = String(text).replace(/\\s+/g, " ").trim();
    return trimmed ? trimmed.split(" ").length : 0;
  }

  function captureFunctionalSnapshot(trapReport) {
    var modalList = collectModalElements();
    var modalTriggerOpensModal = probeModalTriggerOpensModal();
    var errors = getRuntimeErrors().slice();
    var inputCount = document.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea'
    ).length;
    var verification = trapReport && Array.isArray(trapReport.modalVerification)
      ? trapReport.modalVerification
      : [];
    var modalEscapeDismisses = modalList.length === 0
      ? true
      : verification.length > 0 && verification.every(function (m) { return Boolean(m.escapeCloses); });
    var modalFocusContained = modalList.length === 0
      ? true
      : verification.length > 0 && verification.every(function (m) { return Boolean(m.focusContainment); });
    var allTraps = trapReport && Array.isArray(trapReport.focusTraps)
      ? trapReport.focusTraps
      : [];
    var elementTraps = allTraps.filter(function (t) { return t && t.trapKind === "element"; });
    var behavioralProbes = [
      {
        id: "runtime-errors",
        label: "Runtime JS errors",
        passed: errors.length === 0,
        detail: errors.length === 0 ? "0 runtime errors" : errors.join("; ")
      },
      {
        id: "keyboard-tab-navigation",
        label: "Non-modal Tab navigation",
        passed: elementTraps.length === 0,
        detail: elementTraps.length === 0
          ? "Tab & Shift+Tab unblocked across controls"
          : "Tab blocked on " + elementTraps.map(function (t) { return t.selector; }).join(", ")
      },
      {
        id: "form-controls",
        label: "Form controls",
        passed: true,
        detail: document.querySelectorAll("form").length + " form(s), " + inputCount + " input(s)"
      },
      {
        id: "modal-trigger",
        label: "Modal trigger",
        passed: modalList.length === 0 ? true : modalTriggerOpensModal,
        detail: modalList.length === 0
          ? "No modals in document"
          : modalTriggerOpensModal
            ? "Modal trigger opens dialog"
            : "No working modal trigger detected"
      },
      {
        id: "modal-escape",
        label: "Modal Escape dismissal",
        passed: modalEscapeDismisses,
        detail: modalList.length === 0
          ? "No modals in document"
          : modalEscapeDismisses
            ? "Escape closes dialog"
            : "Escape does not close dialog"
      },
      {
        id: "modal-focus-containment",
        label: "Modal focus containment",
        passed: modalFocusContained,
        detail: modalList.length === 0
          ? "No modals in document"
          : modalFocusContained
            ? "Tab wraps inside dialog"
            : "Tab focus wrapping not confirmed"
      }
    ];
    return {
      formCount: document.querySelectorAll("form").length,
      inputCount: inputCount,
      buttonCount: document.querySelectorAll(
        'button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]'
      ).length,
      linkCount: document.querySelectorAll("a[href]").length,
      modalCount: modalList.length,
      headingCount: document.querySelectorAll("h1, h2, h3, h4, h5, h6").length,
      visibleWordCount: countVisibleWords(),
      runtimeErrorCount: errors.length,
      runtimeErrors: errors,
      modalTriggerOpensModal: modalTriggerOpensModal,
      modalEscapeDismisses: modalEscapeDismisses,
      modalFocusContained: modalFocusContained,
      behavioralProbes: behavioralProbes
    };
  }

  var GENERIC_ALT_RE = /^(image|photo|graphic|icon|logo|picture|banner)$/i;
  var RAW_URL_LINK_RE = /^(https?:\\/\\/|www\\.|\\/)/i;
  var GENERIC_LINK_RE = /^(click here|read more|learn more|more|here|view|details|info)$/i;
  var BARE_GLYPH_CLOSE_RE = /^[x×✕✖]$/i;
  var COLOR_INDICATOR_CLASS_RE = /(?:^|[\\s_-])(dot|status-dot|indicator|swatch)(?:$|[\\s_-])/i;

  function parseRgbColor(str) {
    if (!str || typeof str !== "string") return null;
    var m = str.match(/rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)(?:\\s*,\\s*(\\d+(?:\\.\\d+)?))?\\s*\\)/i);
    if (!m) return null;
    var r = parseFloat(m[1]);
    var g = parseFloat(m[2]);
    var b = parseFloat(m[3]);
    var a = m[4] !== undefined ? parseFloat(m[4]) : 1;
    if (isNaN(r) || isNaN(g) || isNaN(b) || isNaN(a)) return null;
    return { r: r, g: g, b: b, a: a };
  }

  function findColorOnlyIndicators() {
    var els = document.querySelectorAll("span, div, i, em, b, strong, small");
    var found = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (isOverlayNode(el) || !isVisible(el)) continue;
      if ((el.getAttribute("aria-hidden") || "").toLowerCase() === "true") continue;
      if ((el.textContent || "").replace(/\\s+/g, "").trim()) continue;
      if (
        (el.getAttribute("aria-label") || "").trim() ||
        (el.getAttribute("aria-labelledby") || "").trim() ||
        (el.getAttribute("title") || "").trim()
      ) {
        continue;
      }
      if (el.querySelector && el.querySelector("img, svg, input, button, a, select, textarea")) {
        continue;
      }
      var cls = String(el.getAttribute("class") || "");
      var classMatch =
        cls.indexOf("dot-") !== -1 ||
        cls.indexOf("status-dot") !== -1 ||
        COLOR_INDICATOR_CLASS_RE.test(cls);
      if (classMatch) {
        found.push(el);
        continue;
      }
      var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      if (rect.width >= 5 && rect.width <= 36 && rect.height >= 5 && rect.height <= 36) {
        var bg = "";
        try {
          bg = window.getComputedStyle(el).backgroundColor || "";
        } catch (err) {}
        var parsed = parseRgbColor(bg);
        if (parsed && parsed.a > 0.2) {
          var spread = Math.max(parsed.r, parsed.g, parsed.b) - Math.min(parsed.r, parsed.g, parsed.b);
          if (spread >= 40) {
            found.push(el);
          }
        }
      }
    }
    return found;
  }

  function hasVisibleDataTable() {
    var tables = document.querySelectorAll("table");
    for (var i = 0; i < tables.length; i++) {
      if (isOverlayNode(tables[i])) continue;
      if (isVisible(tables[i])) return true;
    }
    return false;
  }

  function elementHasFigcaption(el) {
    var fig = el && el.closest ? el.closest("figure") : null;
    if (!fig || !fig.querySelector) return false;
    var cap = fig.querySelector("figcaption");
    return Boolean(cap && (cap.textContent || "").replace(/\\s+/g, " ").trim());
  }

  function collectDeterministicFacts(violations, focusNodes, trapReport) {
    var axeViolationIds = [];
    if (Array.isArray(violations)) {
      for (var vi = 0; vi < violations.length; vi++) {
        if (violations[vi] && violations[vi].id && axeViolationIds.indexOf(violations[vi].id) === -1) {
          axeViolationIds.push(violations[vi].id);
        }
      }
    }

    var landmarks = [];
    var landmarkDefs = [
      { name: "header", selector: 'header, [role="banner"]' },
      { name: "nav", selector: 'nav, [role="navigation"]' },
      { name: "main", selector: 'main, [role="main"]' },
      { name: "footer", selector: 'footer, [role="contentinfo"]' }
    ];
    for (var lm = 0; lm < landmarkDefs.length; lm++) {
      var lmNodes = document.querySelectorAll(landmarkDefs[lm].selector);
      for (var ln = 0; ln < lmNodes.length; ln++) {
        if (isOverlayNode(lmNodes[ln]) || !isVisible(lmNodes[ln])) continue;
        landmarks.push(landmarkDefs[lm].name);
        break;
      }
    }
    var hasMainLandmark = landmarks.indexOf("main") !== -1;

    var allHeadings = document.querySelectorAll("h1, h2, h3, h4, h5, h6");
    var hasH1 = false;
    var headingCount = 0;
    var headingSkipCount = 0;
    var prevLevel = 0;
    for (var hi = 0; hi < allHeadings.length; hi++) {
      var hEl = allHeadings[hi];
      if (isOverlayNode(hEl) || !isVisible(hEl)) continue;
      headingCount++;
      var level = parseInt(hEl.tagName.slice(1), 10);
      if (level === 1) hasH1 = true;
      if (prevLevel > 0 && level > prevLevel + 1) headingSkipCount++;
      prevLevel = level;
    }

    var allLinks = document.querySelectorAll("a[href]");
    var linkCount = 0;
    var ambiguousLinks = [];
    var duplicateGenericLinks = [];
    var rawUrlLinks = [];
    var genericSeen = {};
    for (var li = 0; li < allLinks.length; li++) {
      var aEl = allLinks[li];
      if (isOverlayNode(aEl) || !isVisible(aEl)) continue;
      linkCount++;
      var linkText = (getLabelText(aEl) || "").replace(/\\s+/g, " ").trim();
      var linkLine = buildSelector(aEl) + (linkText ? ' "' + linkText.slice(0, 40) + '"' : "");
      if (RAW_URL_LINK_RE.test(linkText)) rawUrlLinks.push(linkLine);
      if (AMBIGUOUS_LINK_RE.test(linkText)) ambiguousLinks.push(linkLine);
      if (linkText && GENERIC_LINK_RE.test(linkText)) {
        var gk = linkText.toLowerCase();
        if (genericSeen[gk]) {
          duplicateGenericLinks.push(linkLine);
        } else {
          genericSeen[gk] = true;
        }
      }
    }

    var allInputs = document.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea'
    );
    var inputCount = 0;
    var labeledInputCount = 0;
    var unlabeledInputs = [];
    var placeholderOnlyInputs = [];
    for (var ii = 0; ii < allInputs.length; ii++) {
      var inp = allInputs[ii];
      if (isOverlayNode(inp) || !isVisible(inp)) continue;
      inputCount++;
      var inpLabel = getLabelText(inp);
      var inpSel = buildSelector(inp);
      if (inpLabel) {
        labeledInputCount++;
      } else {
        var ph = (inp.getAttribute("placeholder") || "").trim();
        if (ph) {
          placeholderOnlyInputs.push(inpSel + ' placeholder="' + ph.slice(0, 32) + '"');
        } else {
          unlabeledInputs.push(inpSel);
        }
      }
    }

    var hasDataTable = hasVisibleDataTable();
    var allImgs = document.querySelectorAll('img, svg[role="img"]');
    var imageCount = 0;
    var missingAltImages = [];
    var filenameAltImages = [];
    var genericAltImages = [];
    var descriptiveAltImages = [];
    var hasFigcaptionAny = false;
    for (var mi = 0; mi < allImgs.length; mi++) {
      var imgEl = allImgs[mi];
      if (isOverlayNode(imgEl) || !isVisible(imgEl)) continue;
      imageCount++;
      var isSvgRoleImg = imgEl.tagName.toLowerCase() === "svg";
      var rawAlt = isSvgRoleImg
        ? (imgEl.getAttribute("aria-label") || imgEl.getAttribute("title") || "")
        : (imgEl.getAttribute("alt") || "");
      var trimmedAlt = rawAlt.replace(/\\s+/g, " ").trim();
      var imgSel = buildSelector(imgEl);
      var hasCap = elementHasFigcaption(imgEl);
      if (hasCap) hasFigcaptionAny = true;
      var hasDescBy = Boolean((imgEl.getAttribute("aria-describedby") || "").trim());
      if (!trimmedAlt) {
        missingAltImages.push(imgSel);
      } else if (FILENAME_ALT_RE.test(trimmedAlt)) {
        filenameAltImages.push(imgSel + ' alt="' + trimmedAlt.slice(0, 48) + '"');
      } else if (GENERIC_ALT_RE.test(trimmedAlt)) {
        genericAltImages.push(imgSel + ' alt="' + trimmedAlt.slice(0, 48) + '"');
      } else {
        var wordCount = trimmedAlt.split(/\\s+/).filter(Boolean).length;
        if ((trimmedAlt.length >= 12 && wordCount >= 2) || hasCap || hasDataTable || hasDescBy) {
          descriptiveAltImages.push(trimmedAlt.slice(0, 96));
        }
      }
    }

    var nonSemanticNodes = findNonSemanticClickables();
    var nonSemanticClickables = [];
    for (var ni = 0; ni < nonSemanticNodes.length; ni++) {
      var nsEl = nonSemanticNodes[ni];
      var nsText = (nsEl.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 32);
      nonSemanticClickables.push(buildSelector(nsEl) + (nsText ? ' "' + nsText + '"' : ""));
    }

    var namelessControls = [];
    if (Array.isArray(focusNodes)) {
      for (var fi = 0; fi < focusNodes.length; fi++) {
        if (focusNodes[fi].isNameless) {
          namelessControls.push(focusNodes[fi].selector + " (" + focusNodes[fi].role + ")");
        }
      }
    }

    var allSvgs = document.querySelectorAll("svg");
    var unhiddenDecorativeCount = 0;
    for (var si = 0; si < allSvgs.length; si++) {
      var svg = allSvgs[si];
      if (isOverlayNode(svg) || !isVisible(svg)) continue;
      if ((svg.getAttribute("role") || "").toLowerCase() === "img") continue;
      if ((svg.getAttribute("aria-hidden") || "").toLowerCase() === "true") continue;
      if ((svg.getAttribute("aria-label") || "").trim()) continue;
      if (svg.querySelector && svg.querySelector("title")) continue;
      var parentBtn = svg.closest ? svg.closest("button, a[href]") : null;
      if (parentBtn) {
        var btnText = (parentBtn.textContent || "").replace(/\\s+/g, " ").trim();
        var btnAria = (parentBtn.getAttribute("aria-label") || "").trim();
        if (!btnText && !btnAria) continue;
      }
      unhiddenDecorativeCount++;
    }

    var emptyColorDotCount = findColorOnlyIndicators().length;

    var tabindexEls = document.querySelectorAll("[tabindex]");
    var positiveTabindexCount = 0;
    for (var ti = 0; ti < tabindexEls.length; ti++) {
      var tEl = tabindexEls[ti];
      if (isOverlayNode(tEl) || !isVisible(tEl)) continue;
      var tv = parseInt(tEl.getAttribute("tabindex") || "0", 10);
      if (!isNaN(tv) && tv > 0) positiveTabindexCount++;
    }

    var visualOrderMismatchCount = 0;
    var styledEls = document.querySelectorAll("main *, header *, footer *, section *, div");
    var maxOrderCheck = Math.min(styledEls.length, 150);
    for (var oi = 0; oi < maxOrderCheck; oi++) {
      var oEl = styledEls[oi];
      if (isOverlayNode(oEl) || !isVisible(oEl)) continue;
      try {
        var cs = window.getComputedStyle(oEl);
        if (cs.flexDirection && cs.flexDirection.indexOf("reverse") !== -1) {
          visualOrderMismatchCount++;
        } else if (cs.order && parseInt(cs.order, 10) !== 0) {
          visualOrderMismatchCount++;
        }
      } catch (err) {}
    }

    var modalList = collectModalElements();
    var modalBareGlyphCloseCount = 0;
    for (var mdi = 0; mdi < modalList.length; mdi++) {
      var mdl = modalList[mdi];
      var closeRes = findCloseControl(mdl, !isConcealedModal(mdl));
      if (closeRes && closeRes.selector) {
        try {
          var cEl = mdl.querySelector(closeRes.selector) || document.querySelector(closeRes.selector);
          if (cEl) {
            var cLabel = (getLabelText(cEl) || "").replace(/\\s+/g, " ").trim();
            if (!cLabel || BARE_GLYPH_CLOSE_RE.test(cLabel)) {
              modalBareGlyphCloseCount++;
            }
          }
        } catch (err) {}
      }
    }

    var verification = trapReport && Array.isArray(trapReport.modalVerification)
      ? trapReport.modalVerification
      : [];
    var traps = trapReport && Array.isArray(trapReport.focusTraps)
      ? trapReport.focusTraps
      : [];

    return {
      axeViolationIds: axeViolationIds,
      hasMainLandmark: hasMainLandmark,
      landmarks: landmarks,
      hasH1: hasH1,
      headingCount: headingCount,
      headingSkipCount: headingSkipCount,
      linkCount: linkCount,
      ambiguousLinks: ambiguousLinks,
      duplicateGenericLinks: duplicateGenericLinks,
      rawUrlLinks: rawUrlLinks,
      inputCount: inputCount,
      labeledInputCount: labeledInputCount,
      unlabeledInputs: unlabeledInputs,
      placeholderOnlyInputs: placeholderOnlyInputs,
      imageCount: imageCount,
      missingAltImages: missingAltImages,
      filenameAltImages: filenameAltImages,
      genericAltImages: genericAltImages,
      descriptiveAltImages: descriptiveAltImages,
      hasFigureCaptionOrDataTable: hasFigcaptionAny || hasDataTable,
      nonSemanticClickables: nonSemanticClickables,
      namelessControls: namelessControls,
      unhiddenDecorativeCount: unhiddenDecorativeCount,
      emptyColorDotCount: emptyColorDotCount,
      positiveTabindexCount: positiveTabindexCount,
      visualOrderMismatchCount: visualOrderMismatchCount,
      modalCount: modalList.length,
      modalBareGlyphCloseCount: modalBareGlyphCloseCount,
      focusTrapCount: traps.length,
      modalVerification: verification
    };
  }

  function findNonSemanticClickables() {
    var nonSemanticEls = document.querySelectorAll("div, span, p, li");
    var found = [];
    for (var ns = 0; ns < nonSemanticEls.length; ns++) {
      var nEl = nonSemanticEls[ns];
      if (isOverlayNode(nEl) || !isVisible(nEl)) continue;
      var nRole = (nEl.getAttribute("role") || "").trim().toLowerCase();
      if (nRole === "button" || nRole === "link" || nRole === "tab" || nRole === "menuitem" || nRole === "option" || nRole === "checkbox" || nRole === "radio") continue;
      var nTab = nEl.getAttribute("tabindex");
      if (nTab === "0") continue;
      var hasClickAttr = nEl.hasAttribute("onclick") || nEl.hasAttribute("data-action");
      var styleAttr = (nEl.getAttribute("style") || "").toLowerCase();
      var computedCursor = "";
      try {
        computedCursor = (window.getComputedStyle(nEl).cursor || "").toLowerCase();
      } catch (err) {}
      if (hasClickAttr || styleAttr.indexOf("cursor:pointer") !== -1 || styleAttr.indexOf("cursor: pointer") !== -1 || computedCursor === "pointer") {
        found.push(nEl);
      }
    }
    return found;
  }

  function buildCompactA11yTree(htmlLangMissing, focusNodes, trapReport) {
    var focusTraps = trapReport && Array.isArray(trapReport.focusTraps) ? trapReport.focusTraps : [];
    var modalVerification = trapReport && Array.isArray(trapReport.modalVerification) ? trapReport.modalVerification : [];
    var lines = [];
    var lang = (document.documentElement.getAttribute("lang") || "").trim();
    lines.push("html[lang=" + (lang ? lang : "MISSING") + "]");

    var landmarkNames = [];
    var landmarkDefs = [
      { name: "header", selector: 'header, [role="banner"]' },
      { name: "nav", selector: 'nav, [role="navigation"]' },
      { name: "main", selector: 'main, [role="main"]' },
      { name: "footer", selector: 'footer, [role="contentinfo"]' }
    ];
    for (var lm = 0; lm < landmarkDefs.length; lm++) {
      var lmNodes = document.querySelectorAll(landmarkDefs[lm].selector);
      for (var ln = 0; ln < lmNodes.length; ln++) {
        if (isOverlayNode(lmNodes[ln])) continue;
        if (!isVisible(lmNodes[ln])) continue;
        landmarkNames.push(landmarkDefs[lm].name);
        break;
      }
    }
    lines.push("landmarks: " + (landmarkNames.length > 0 ? landmarkNames.join(", ") : "NONE"));

    var headings = document.querySelectorAll("h1, h2, h3");
    for (var h = 0; h < Math.min(headings.length, 4); h++) {
      var ht = (headings[h].textContent || "").replace(/\\s+/g, " ").trim().slice(0, 48);
      if (ht) lines.push(headings[h].tagName.toLowerCase() + ' "' + ht + '"');
    }

    var inputLines = [];
    var otherFocusLines = [];
    for (var i = 0; i < focusNodes.length; i++) {
      var fn = focusNodes[i];
      var tag = fn.role;
      var flag = "";
      var fnTag = (fn.tagName || "").toLowerCase();
      var isField = fnTag === "input" || fnTag === "select" || fnTag === "textarea";
      if (isField) {
        if (fn.accessibleName) {
          flag = " [labeled]";
        } else {
          var fieldEl = null;
          try {
            fieldEl = document.querySelector(fn.selector);
          } catch (err) {}
          var placeholder = fieldEl && fieldEl.getAttribute ? (fieldEl.getAttribute("placeholder") || "").trim() : "";
          flag = placeholder ? " [placeholder-only]" : " [NAMELESS]";
        }
      } else if (fn.isNameless) {
        flag = " [NAMELESS]";
      } else if (fn.isAmbiguousLink) {
        flag = " [AMBIGUOUS]";
      }
      var label = fn.accessibleName ? fn.accessibleName.slice(0, 32) : "";
      var focusLine = tag + (label ? ' "' + label + '"' : "") + flag;
      if (isField) inputLines.push(focusLine);
      else otherFocusLines.push(focusLine);
    }
    for (var il = 0; il < inputLines.length; il++) lines.push(inputLines[il]);
    for (var ol = 0; ol < otherFocusLines.length; ol++) lines.push(otherFocusLines[ol]);

    var hasTable = hasVisibleDataTable();
    var imgs = document.querySelectorAll("img");
    for (var m = 0; m < imgs.length; m++) {
      if (isOverlayNode(imgs[m])) continue;
      var alt = (imgs[m].getAttribute("alt") || "").trim();
      var imgFlag = !alt
        ? " [NO-ALT]"
        : FILENAME_ALT_RE.test(alt)
          ? " [FILENAME-ALT]"
          : GENERIC_ALT_RE.test(alt)
            ? " [GENERIC-ALT]"
            : "";
      if (elementHasFigcaption(imgs[m])) imgFlag += " [has-figcaption]";
      lines.push('img alt="' + alt.slice(0, 96) + '"' + imgFlag);
    }
    if (hasTable) {
      lines.push("[has-data-table]");
    }

    var emptyDots = findColorOnlyIndicators().length;
    if (emptyDots > 0) {
      lines.push("status-dots x" + emptyDots + " [COLOR-ONLY]");
    }

    var nonSemanticClickables = findNonSemanticClickables();
    if (nonSemanticClickables.length > 0) {
      lines.push("clickable-div x" + nonSemanticClickables.length + " [NON-SEMANTIC-CLICKABLE]");
    }

    var trappedBySelector = {};
    for (var t = 0; t < focusTraps.length; t++) {
      var trap = focusTraps[t];
      if (trap.trapKind === "element") {
        lines.push("element " + trap.selector + " [TAB-TRAP]");
      } else {
        trappedBySelector[trap.selector] = true;
        lines.push(
          "modal " +
            trap.selector +
            (trap.blocksEscape ? " [BLOCKS-ESC]" : "") +
            (trap.blocksTabEscape ? " [TAB-TRAP]" : "") +
            (!trap.hasFocusableClose ? " [NONFOCUSABLE-CLOSE]" : "")
        );
      }
    }
    for (var mv = 0; mv < modalVerification.length; mv++) {
      var mvItem = modalVerification[mv];
      if (trappedBySelector[mvItem.selector]) continue;
      if (mvItem.noEscapeTrap && mvItem.hasFocusableClose) {
        lines.push(
          "modal " +
            mvItem.selector +
            " [ESC-OK] [CLOSE-OK]" +
            (mvItem.focusContainment ? " [TAB-WRAP-OK]" : "")
        );
      }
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
    installRuntimeErrorCapture();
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
    var allLinkEls = document.querySelectorAll("a[href]");
    var hasExternalOrDownloadLinks = false;
    for (var xl = 0; xl < allLinkEls.length; xl++) {
      var xEl = allLinkEls[xl];
      if (isOverlayNode(xEl)) continue;
      var xHref = (xEl.getAttribute("href") || "").trim();
      var xTarget = (xEl.getAttribute("target") || "").trim().toLowerCase();
      if (xTarget === "_blank" || xEl.hasAttribute("download") || /^https?:\\/\\//i.test(xHref)) {
        hasExternalOrDownloadLinks = true;
        break;
      }
    }
    var allSvgEls = document.querySelectorAll("svg");
    var hasDecorativeGraphics = false;
    for (var dg = 0; dg < allSvgEls.length; dg++) {
      var dgEl = allSvgEls[dg];
      if (isOverlayNode(dgEl) || !isVisible(dgEl)) continue;
      if ((dgEl.getAttribute("role") || "").toLowerCase() !== "img") {
        hasDecorativeGraphics = true;
        break;
      }
    }
    var allCtrlEls = document.querySelectorAll('button, a[href], [role="button"], [role="link"]');
    var hasIconControls = false;
    for (var ic = 0; ic < allCtrlEls.length; ic++) {
      var icEl = allCtrlEls[ic];
      if (isOverlayNode(icEl) || !isVisible(icEl)) continue;
      var icText = (icEl.textContent || "").replace(/\\s+/g, "").trim();
      var hasMediaChild = Boolean(icEl.querySelector && icEl.querySelector("svg, img"));
      if ((!icText && hasMediaChild) || icText.length === 0 || (icText.length <= 2 && !/[a-z0-9]/i.test(icText))) {
        hasIconControls = true;
        break;
      }
    }
    var constrainedInputs = document.querySelectorAll("input, select, textarea");
    var hasConstrainedInputsOrErrors = false;
    var constrainedTypes = ["email", "password", "tel", "url", "number", "date", "time"];
    for (var ci = 0; ci < constrainedInputs.length; ci++) {
      var cEl = constrainedInputs[ci];
      if (isOverlayNode(cEl) || !isVisible(cEl)) continue;
      var cType = (cEl.getAttribute("type") || "").toLowerCase();
      if (
        cEl.hasAttribute("required") ||
        cEl.hasAttribute("pattern") ||
        cEl.hasAttribute("minlength") ||
        cEl.hasAttribute("maxlength") ||
        cEl.hasAttribute("min") ||
        cEl.hasAttribute("max") ||
        (cEl.getAttribute("aria-required") || "").toLowerCase() === "true" ||
        cEl.hasAttribute("aria-invalid") ||
        constrainedTypes.indexOf(cType) !== -1
      ) {
        hasConstrainedInputsOrErrors = true;
        break;
      }
    }
    if (!hasConstrainedInputsOrErrors) {
      var errEls = document.querySelectorAll('[role="alert"], .error, .invalid, [aria-invalid="true"]');
      for (var er = 0; er < errEls.length; er++) {
        if (!isOverlayNode(errEls[er]) && isVisible(errEls[er])) {
          hasConstrainedInputsOrErrors = true;
          break;
        }
      }
    }
    if (
      !hasConstrainedInputsOrErrors &&
      /\\b(error|invalid|required|format|must be|enter a valid)\\b/i.test(bodyText)
    ) {
      hasConstrainedInputsOrErrors = true;
    }
    var features = {
      hasForms: document.querySelectorAll("input, select, textarea, form").length > 0,
      hasModals: document.querySelectorAll('[role="dialog"], .modal, [data-modal]').length > 0,
      hasElementFocusTrap: trapReport.focusTraps.some(function (t) { return t.trapKind === "element"; }),
      hasConstrainedInputsOrErrors: hasConstrainedInputsOrErrors,
      hasImages: document.querySelectorAll('img, svg[role="img"]').length > 0,
      hasLinks: allLinkEls.length > 0,
      hasDeadlines: /\\b(deadline|due|cutoff|expires|by\\s+\\d|before\\s+\\d|business\\s+day)\\b/i.test(bodyText),
      hasColorDots: findColorOnlyIndicators().length > 0,
      hasInteractiveControls: document.querySelectorAll('button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [onclick], [data-action]').length > 0,
      hasActionControls: document.querySelectorAll('button, input, select, textarea, summary, [role="button"], [onclick], [data-action]').length > 0,
      hasExternalOrDownloadLinks: hasExternalOrDownloadLinks,
      hasDecorativeGraphics: hasDecorativeGraphics,
      hasIconControls: hasIconControls,
      hasImagePlaceholder: hasImagePlaceholder,
      hasHeadingPlaceholder: hasHeadingPlaceholder,
      hasLinkPlaceholder: hasLinkPlaceholder,
      hasButtonPlaceholder: hasButtonPlaceholder
    };
    var compactA11yTree = buildCompactA11yTree(htmlLangMissing, focusNodes, trapReport);
    var estimatedA11yTokens = compactA11yTree ? Math.ceil(compactA11yTree.length / 4) : 0;

    function finish(violations, passesCount, incompleteCount, errorMsg) {
      var mergedViolations = Array.isArray(violations) ? violations.slice() : [];
      var nonSemanticNodes = findNonSemanticClickables();
      if (nonSemanticNodes.length > 0 && !mergedViolations.some(function (v) { return v && v.id === "non-semantic-clickable"; })) {
        mergedViolations.push({
          id: "non-semantic-clickable",
          impact: "serious",
          description: "Mouse-only clickable container detected without keyboard button or link semantics.",
          help: "Clickable elements must use a native button or link so keyboard users can reach them.",
          helpUrl: "",
          tags: ["wcag2a", "wcag211", "wcag412"],
          nodes: nonSemanticNodes.map(function (el) {
            return {
              target: [buildSelector(el)],
              html: String(el.outerHTML || "").slice(0, 180),
              failureSummary: "Element responds to mouse clicks but cannot be reached or activated with a keyboard."
            };
          })
        });
      }
      var deterministicFacts = collectDeterministicFacts(mergedViolations, focusNodes, trapReport);
      var functionalSnapshot = captureFunctionalSnapshot(trapReport);
      var runtimeErrors = functionalSnapshot.runtimeErrors.slice();
      var durationMs = Math.max(1, Math.round(performance.now() - t0));
      var payload = {
        timestamp: new Date().toISOString(),
        durationMs: durationMs,
        violations: mergedViolations,
        passesCount: passesCount,
        incompleteCount: incompleteCount,
        focusNodes: focusNodes,
        focusTraps: trapReport.focusTraps,
        modalVerification: trapReport.modalVerification,
        compactA11yTree: compactA11yTree,
        estimatedA11yTokens: estimatedA11yTokens,
        hasModalOpen: trapReport.hasModalOpen,
        htmlLangMissing: htmlLangMissing,
        features: features,
        deterministicFacts: deterministicFacts,
        runtimeErrors: runtimeErrors,
        functionalSnapshot: functionalSnapshot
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
            isTrapped: Boolean(trapState && trapState.isTrueKeyboardTrap),
            hasDismissalIssue: Boolean(trapState && trapState.hasDismissalIssue),
            hasKeyboardExitControl: Boolean(trapState && trapState.hasKeyboardExitControl),
            keyboardExitControl: trapState ? trapState.keyboardExitControl : undefined,
            trapReason: trapState && trapState.trapReason ? trapState.trapReason : undefined,
            eventNotice: msg && msg.eventNotice ? msg.eventNotice : undefined
          }
        },
        "*"
      );
      return;
    }

    if (
      !openModal &&
      !isReset &&
      !(msg && typeof msg.index === "number" && msg.index >= 0) &&
      currentFocusIndex >= 0 &&
      currentFocusIndex < total
    ) {
      var curNode = cachedFocusNodes[currentFocusIndex];
      var curEl = null;
      try {
        curEl = curNode && curNode.selector ? document.querySelector(curNode.selector) : null;
      } catch (err) {}
      if (curEl) {
        var curTrap = probeElementTabTrap(curEl);
        var isPrevDir = Boolean(msg && msg.direction === "prev");
        var isBlockedDir = isPrevDir ? curTrap.blocksTabBackward : curTrap.blocksTabForward;
        if (isBlockedDir) {
          var dirName = isPrevDir ? "Shift+Tab" : "Tab";
          activeHighlightEl = curEl;
          if (typeof curEl.scrollIntoView === "function") {
            curEl.scrollIntoView({ behavior: "smooth", block: "center" });
          }
          var trappedBadge = "TRAPPED · #" + (currentFocusIndex + 1) + " · " + curNode.announcement;
          if (highlightTimer !== null) clearTimeout(highlightTimer);
          highlightTimer = setTimeout(function () {
            highlightTimer = null;
            showHighlight(curEl, trappedBadge);
          }, 40);
          window.parent.postMessage(
            {
              type: "FOCUS_STEP",
              payload: {
                index: currentFocusIndex,
                total: total,
                node: curNode,
                inModal: false,
                isTrapped: true,
                trapReason: dirName + " key is blocked on this control",
                eventNotice: dirName + " blocked! Focus is trapped on " + curNode.announcement + "."
              }
            },
            "*"
          );
          return;
        }
      }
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
        ? (trapState && trapState.isTrueKeyboardTrap
            ? "TRAPPED · "
            : trapState && trapState.hasDismissalIssue
              ? "Escape blocked · "
              : "Popup · ")
        : "";
      var badgeLabel =
        prefix + "#" + (currentFocusIndex + 1) + (openModal ? "/" + total : "") + " · " + node.announcement;
      if (highlightTimer !== null) clearTimeout(highlightTimer);
      highlightTimer = setTimeout(function () {
        highlightTimer = null;
        showHighlight(target, badgeLabel);
      }, 40);
    }

    var nextAnnouncement = undefined;
    if (total > 1) {
      var nextNode = cachedFocusNodes[(currentFocusIndex + 1) % total];
      if (nextNode && nextNode.announcement) {
        var nextFlags = [];
        if (nextNode.isNameless) nextFlags.push("unlabeled");
        if (nextNode.isAmbiguousLink) nextFlags.push("ambiguous link");
        nextAnnouncement =
          nextNode.announcement +
          (nextFlags.length > 0 ? ". Warning: " + nextFlags.join(", ") : "");
      }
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
          isTrapped: Boolean(trapState && trapState.isTrueKeyboardTrap),
          hasDismissalIssue: Boolean(trapState && trapState.hasDismissalIssue),
          hasKeyboardExitControl: Boolean(trapState && trapState.hasKeyboardExitControl),
          keyboardExitControl: trapState ? trapState.keyboardExitControl : undefined,
          trapReason: trapState && trapState.trapReason ? trapState.trapReason : undefined,
          eventNotice: msg && msg.eventNotice ? msg.eventNotice : undefined,
          nextAnnouncement: nextAnnouncement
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
        var escProbe = probeModalTrapState(openModal);
        var node = currentFocusIndex >= 0 && cachedFocusNodes[currentFocusIndex]
          ? cachedFocusNodes[currentFocusIndex]
          : null;
        var escNotice = escProbe.isTrueKeyboardTrap
          ? 'Escape blocked! No keyboard control can close "' + modalTitle + '".'
          : 'Escape blocked! Standard Escape dismissal failed for "' +
            modalTitle +
            '"' +
            (escProbe.keyboardExitControl
              ? ' (exit only via "' + escProbe.keyboardExitControl + '").'
              : ".");
        window.parent.postMessage(
          {
            type: "FOCUS_STEP",
            payload: {
              index: currentFocusIndex,
              total: cachedFocusNodes.length,
              node: node,
              inModal: true,
              modalTitle: modalTitle,
              isTrapped: escProbe.isTrueKeyboardTrap,
              hasDismissalIssue: true,
              hasKeyboardExitControl: escProbe.hasKeyboardExitControl,
              keyboardExitControl: escProbe.keyboardExitControl,
              trapReason: escProbe.trapReason || "Escape key is blocked",
              eventNotice: escNotice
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

  function normalizeVoiceText(value) {
    return String(value || "").replace(/\\s+/g, " ").trim();
  }

  function stripVoiceQuotes(value) {
    var t = normalizeVoiceText(value);
    if (t.length >= 2) {
      var first = t.charAt(0);
      var last = t.charAt(t.length - 1);
      if (
        (first === '"' && last === '"') ||
        (first === "'" && last === "'") ||
        (first === "\\u201c" && last === "\\u201d") ||
        (first === "\\u2018" && last === "\\u2019")
      ) {
        return t.slice(1, -1).trim();
      }
    }
    return t;
  }

  function parseVoiceCommand(rawCommand) {
    var raw = normalizeVoiceText(rawCommand);
    if (!raw) return { verb: "", raw: "", phrase: "", variants: [""] };
    var text = raw.replace(/^please\\s+/i, "");
    var match = text.match(/^(click|open|press|focus|close|submit)\\b(.*)$/i);
    var verb = match ? match[1].toLowerCase() : "";
    var rest = match ? match[2].trim() : text;
    var quoted = /^["'\\u201c\\u2018]/.test(rest);
    rest = rest.replace(/^on\\s+/i, "");
    var phrase = stripVoiceQuotes(rest);
    if (!quoted) {
      phrase = phrase.replace(/[.!?]+$/g, "").trim();
    }
    var variants = [];
    if (phrase) variants.push(phrase);
    if (!quoted && phrase) {
      var alt = phrase.replace(/^the\\s+/i, "");
      alt = alt.replace(/\\s+(button|link|field|input|control|option|tab)$/i, "").trim();
      if (alt && variants.indexOf(alt) === -1) variants.push(alt);
      var alt2 = phrase.replace(/\\s+(button|link|field|input|control|option|tab)$/i, "").trim();
      if (alt2 && variants.indexOf(alt2) === -1) variants.push(alt2);
    }
    if (variants.length === 0) variants.push(phrase);
    return { verb: verb, raw: raw, phrase: phrase, variants: variants };
  }

  function isExcludedVoiceLabel(el, label) {
    var norm = normalizeVoiceText(label);
    if (!norm) return true;
    var tag = el.tagName ? el.tagName.toLowerCase() : "";
    if (tag === "svg" || tag === "path" || tag === "use" || tag === "image") return true;
    if (el.ownerSVGElement) return true;
    try {
      if (el.closest && el.closest("svg")) return true;
    } catch (err) {}
    if (el.id && (norm === el.id || norm === "#" + el.id)) return true;
    if (/^#[A-Za-z_][\\w-]*$/.test(norm)) return true;
    if (/^(?:[MmLlHhVvCcSsQqTtAaZz]\\s*[-+]?\\d*\\.?\\d+(?:[,\\s]+[-+]?\\d*\\.?\\d+)*\\s*)+$/.test(norm)) {
      return true;
    }
    if (/^[\\w-]+(?:\\s*>\\s*[\\w-]+)+$/.test(norm)) return true;
    return false;
  }

  function collectVoiceCandidates() {
    var scope = getOpenModal() || document;
    var raw = scope.querySelectorAll(FOCUSABLE_SELECTOR);
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var el = raw[i];
      if (!isElementFocusableCandidate(el, true)) continue;
      var label = normalizeVoiceText(getLabelText(el));
      if (isExcludedVoiceLabel(el, label)) continue;
      out.push({ el: el, label: label });
    }
    return out;
  }

  function findVoiceTarget(parsed) {
    var candidates = collectVoiceCandidates();
    var variants = parsed.variants || [];
    var v;
    var i;
    // Pass 1: exact case-insensitive match
    for (v = 0; v < variants.length; v++) {
      var wanted = normalizeVoiceText(variants[v]).toLowerCase();
      if (!wanted) continue;
      var hits = [];
      for (i = 0; i < candidates.length; i++) {
        if (candidates[i].label.toLowerCase() === wanted) hits.push(candidates[i]);
      }
      if (hits.length === 1) return { match: hits[0], ambiguous: false };
      if (hits.length > 1) return { match: null, ambiguous: true };
    }

    // Modal-close alias: "close popup" / "close modal" / "close dialog" / "close"
    if (
      parsed.verb === "close" &&
      getOpenModal() &&
      (!parsed.phrase || /^(popup|modal|dialog|window|overlay)$/i.test(parsed.phrase))
    ) {
      var closeHits = [];
      for (i = 0; i < candidates.length; i++) {
        if (/\\b(close|dismiss)\\b/i.test(candidates[i].label)) {
          closeHits.push(candidates[i]);
        }
      }
      if (closeHits.length === 1) return { match: closeHits[0], ambiguous: false };
      if (closeHits.length > 1) return { match: null, ambiguous: true };
    }

    // Pass 2: unique word-token containment fallback
    for (v = 0; v < variants.length; v++) {
      var phrase = normalizeVoiceText(variants[v]).toLowerCase();
      if (!phrase) continue;
      var tokens = phrase.split(/[^a-z0-9]+/).filter(Boolean);
      if (tokens.length === 0) continue;
      var tokenHits = [];
      for (i = 0; i < candidates.length; i++) {
        var labelLower = candidates[i].label.toLowerCase();
        var allMatch = true;
        for (var t = 0; t < tokens.length; t++) {
          var tok = tokens[t];
          var wordRe = new RegExp("\\\\b" + tok + "\\\\b", "i");
          var matched = wordRe.test(labelLower) || (tok.length > 1 && labelLower.indexOf(tok) !== -1);
          if (!matched) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) tokenHits.push(candidates[i]);
      }
      if (tokenHits.length === 1) return { match: tokenHits[0], ambiguous: false };
      if (tokenHits.length > 1) return { match: null, ambiguous: true };
    }

    return { match: null, ambiguous: false };
  }

  function handleVoiceCommand(rawCommand) {
    var parsed = parseVoiceCommand(rawCommand);
    var found = findVoiceTarget(parsed);
    var commandText = typeof rawCommand === "string" ? rawCommand : "";
    if (!found.match) {
      var failPhrase = parsed.phrase || parsed.raw || "";
      window.parent.postMessage(
        {
          type: "VOICE_COMMAND_RESULT",
          payload: {
            command: commandText,
            matched: false,
            actionText:
              'Voice command failed: no control is named "' +
              failPhrase +
              '" (unlabeled or unreachable).'
          }
        },
        "*"
      );
      return;
    }

    var target = found.match.el;
    var accessibleName = found.match.label;
    var selector = buildSelector(target);
    var beforeModal = getOpenModal();
    var preTriggerIndex = currentFocusIndex;

    try {
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } catch (err) {}
    showHighlight(target, accessibleName);

    var tag = target.tagName ? target.tagName.toLowerCase() : "";
    var type = (target.getAttribute("type") || "").toLowerCase();
    var isInput =
      tag === "textarea" ||
      tag === "select" ||
      (tag === "input" &&
        type !== "button" &&
        type !== "submit" &&
        type !== "reset" &&
        type !== "image") ||
      target.getAttribute("contenteditable") === "true";

    withSuppressedFocus(function () {
      if (isInput) {
        var hadOwnFocus = Object.prototype.hasOwnProperty.call(target, "focus");
        var prevOwnFocus = target.focus;
        try {
          target.focus = function () {};
          target.focus();
        } catch (err) {}
        try {
          if (hadOwnFocus) target.focus = prevOwnFocus;
          else delete target.focus;
        } catch (err) {}
      } else {
        try {
          if (typeof target.click === "function") target.click();
        } catch (err) {}
      }
    });

    window.parent.postMessage(
      {
        type: "VOICE_COMMAND_RESULT",
        payload: {
          command: commandText,
          matched: true,
          actionText: 'Voice command succeeded: activated "' + accessibleName + '".',
          selector: selector,
          accessibleName: accessibleName
        }
      },
      "*"
    );

    if (actionTimer !== null) clearTimeout(actionTimer);
    actionTimer = setTimeout(function () {
      actionTimer = null;
      var afterModal = getOpenModal();
      if (!beforeModal && afterModal) {
        saveModalTrigger(target, selector, preTriggerIndex);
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
          eventNotice: 'Closed popup "' + getModalTitle(beforeModal) + '". Returned to page.'
        });
      } else if (afterModal) {
        handleWalkFocus({
          index: currentFocusIndex >= 0 ? currentFocusIndex : 0,
          eventNotice: 'Voice command activated "' + accessibleName + '".'
        });
      } else {
        var pageFocusNodes = enumerateFocusNodes(document);
        var matchedIdx = -1;
        for (var pfn = 0; pfn < pageFocusNodes.length; pfn++) {
          if (pageFocusNodes[pfn].selector === selector) {
            matchedIdx = pfn;
            break;
          }
        }
        if (matchedIdx >= 0) {
          handleWalkFocus({
            index: matchedIdx,
            eventNotice:
              (isInput ? 'Voice command focused "' : 'Voice command activated "') +
              accessibleName +
              '".'
          });
        }
      }
    }, 60);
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
      if (actionTimer !== null) {
        clearTimeout(actionTimer);
        actionTimer = null;
      }
      handleWalkFocus(data);
    } else if (data.type === "ACTIVATE_CURRENT") {
      handleActivateCurrent();
    } else if (data.type === "SEND_ESCAPE") {
      handleSendEscape();
    } else if (data.type === "SET_VISION_FILTER") {
      applyVisionFilter(data.mode);
    } else if (data.type === "VOICE_COMMAND") {
      handleVoiceCommand(data.command);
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
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleActivateCurrent();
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

  installRuntimeErrorCapture();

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
  ${HARNESS_EARLY_ERROR_CAPTURE_SCRIPT}
</head>
<body>
${trimmed}
${injectedBundle}
</body>
</html>`;
  }

  if (trimmed.includes('data-sensepatch-overlay="runtime-capture"')) {
    const lowerExisting = trimmed.toLowerCase();
    const bodyCloseIdxExisting = lowerExisting.lastIndexOf("</body>");
    if (bodyCloseIdxExisting !== -1) {
      return (
        trimmed.slice(0, bodyCloseIdxExisting) +
        "\n" +
        injectedBundle +
        "\n" +
        trimmed.slice(bodyCloseIdxExisting)
      );
    }
    return `${trimmed}\n${injectedBundle}`;
  }

  const headMatch = /<head\b[^>]*>/i.exec(trimmed);
  const htmlMatch = /<html\b[^>]*>/i.exec(trimmed);
  const bodyMatch = /<body\b[^>]*>/i.exec(trimmed);
  let withRuntimeCapture = trimmed;
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    withRuntimeCapture = trimmed.slice(0, idx) + "\n" + HARNESS_EARLY_ERROR_CAPTURE_SCRIPT + trimmed.slice(idx);
  } else if (htmlMatch) {
    const idx = htmlMatch.index + htmlMatch[0].length;
    withRuntimeCapture = trimmed.slice(0, idx) + "\n" + HARNESS_EARLY_ERROR_CAPTURE_SCRIPT + trimmed.slice(idx);
  } else if (bodyMatch) {
    const idx = bodyMatch.index + bodyMatch[0].length;
    withRuntimeCapture = trimmed.slice(0, idx) + "\n" + HARNESS_EARLY_ERROR_CAPTURE_SCRIPT + trimmed.slice(idx);
  } else {
    withRuntimeCapture = HARNESS_EARLY_ERROR_CAPTURE_SCRIPT + "\n" + trimmed;
  }

  const lower = withRuntimeCapture.toLowerCase();
  const bodyCloseIdx = lower.lastIndexOf("</body>");
  if (bodyCloseIdx !== -1) {
    return (
      withRuntimeCapture.slice(0, bodyCloseIdx) +
      "\n" +
      injectedBundle +
      "\n" +
      withRuntimeCapture.slice(bodyCloseIdx)
    );
  }

  const htmlCloseIdx = lower.lastIndexOf("</html>");
  if (htmlCloseIdx !== -1) {
    return (
      withRuntimeCapture.slice(0, htmlCloseIdx) +
      "\n" +
      injectedBundle +
      "\n" +
      withRuntimeCapture.slice(htmlCloseIdx)
    );
  }

  return `${withRuntimeCapture}\n${injectedBundle}`;
}
