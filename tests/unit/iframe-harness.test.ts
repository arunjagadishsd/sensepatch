import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { buildSandboxedSrcdoc, estimateTokens } from "@/lib/iframe-harness";

function extractHarnessScript(srcdoc: string): string {
  const match = srcdoc.match(
    /<script data-sensepatch-overlay="harness">([\s\S]*?)<\/script>/
  );
  if (!match) {
    throw new Error("Harness runtime script not found in srcdoc");
  }
  return match[1];
}

interface MockEl {
  nodeType: number;
  tagName: string;
  id: string;
  textContent: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  classList: {
    set: Set<string>;
    contains: (c: string) => boolean;
    add: (c: string) => void;
    remove: (c: string) => void;
  };
  parentElement: MockEl | null;
  children: MockEl[];
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  hasAttribute: (name: string) => boolean;
  getBoundingClientRect: () => {
    x: number;
    y: number;
    top: number;
    left: number;
    width: number;
    height: number;
    right: number;
    bottom: number;
  };
  querySelectorAll: (selector: string) => MockEl[];
  querySelector: (selector: string) => MockEl | null;
  closest: (selector: string) => MockEl | null;
  contains: (other: MockEl | null) => boolean;
  scrollIntoView: () => void;
  click: () => void;
  focus: () => void;
  onKeydownHandler?: (ev: { type: string; key?: string; bubbles?: boolean; defaultPrevented: boolean; preventDefault: () => void }) => void;
  dispatchEvent: (ev: { type: string; key?: string; bubbles?: boolean; defaultPrevented: boolean; preventDefault: () => void }) => boolean;
  appendChild: (child: MockEl) => MockEl;
}

function createMockElement(
  tagName: string,
  opts: {
    id?: string;
    text?: string;
    attrs?: Record<string, string>;
    classes?: string[];
    visible?: boolean;
    onClick?: () => void;
    onKeydown?: (ev: { type: string; key?: string; defaultPrevented: boolean; preventDefault: () => void }) => void;
    onFocus?: () => void;
  } = {}
): MockEl {
  const attrs: Record<string, string> = { ...(opts.attrs || {}) };
  const classes = new Set<string>(opts.classes || []);
  const children: MockEl[] = [];
  const style: Record<string, string> = {
    display: opts.visible === false ? "none" : "block",
    visibility: "visible",
    opacity: "1",
  };
  const el: MockEl = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    id: opts.id || "",
    textContent: opts.text || "",
    attrs,
    style,
    classList: {
      set: classes,
      contains: (c: string) => classes.has(c),
      add: (c: string) => {
        classes.add(c);
      },
      remove: (c: string) => {
        classes.delete(c);
      },
    },
    parentElement: null,
    children,
    getAttribute: (name: string) => {
      if (name === "id") return el.id || null;
      if (name === "class") return classes.size ? Array.from(classes).join(" ") : null;
      return name in attrs ? attrs[name] : null;
    },
    setAttribute: (name: string, value: string) => {
      attrs[name] = value;
      if (name === "id") el.id = value;
    },
    removeAttribute: (name: string) => {
      delete attrs[name];
    },
    hasAttribute: (name: string) => {
      if (name === "id") return Boolean(el.id);
      return name in attrs;
    },
    getBoundingClientRect: () => {
      let cur: MockEl | null = el;
      while (cur) {
        if (cur.style.display === "none") {
          return { x: 0, y: 0, top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 };
        }
        cur = cur.parentElement;
      }
      return { x: 20, y: 40, top: 40, left: 20, width: 120, height: 36, right: 140, bottom: 76 };
    },
    querySelectorAll: (selector: string) => collectMatching(el, selector),
    querySelector: (selector: string) => collectMatching(el, selector)[0] || null,
    closest: (selector: string) => {
      let cur: MockEl | null = el;
      while (cur) {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    contains: (other: MockEl | null) => {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    scrollIntoView: () => {},
    click: () => {
      opts.onClick?.();
    },
    focus: () => {
      opts.onFocus?.();
    },
    onKeydownHandler: opts.onKeydown,
    dispatchEvent: (ev) => {
      let cur: MockEl | null = el;
      while (cur) {
        cur.onKeydownHandler?.(ev);
        if (!ev.bubbles) break;
        cur = cur.parentElement;
      }
      return !ev.defaultPrevented;
    },
    appendChild: (child: MockEl) => {
      child.parentElement = el;
      children.push(child);
      return child;
    },
  };
  return el;
}

function matchesSimpleSelector(el: MockEl, rawSelector: string): boolean {
  const parts = rawSelector.split(",").map((s) => s.trim()).filter(Boolean);
  return parts.some((sel) => {
    if (sel.startsWith("#")) return el.id === sel.slice(1);
    if (sel.startsWith(".")) return el.classList.contains(sel.slice(1));
    if (sel === "[role=\"dialog\"]") return el.getAttribute("role") === "dialog";
    if (sel === "[data-modal]") return el.hasAttribute("data-modal");
    if (sel === "[data-sensepatch-overlay]") return el.hasAttribute("data-sensepatch-overlay");
    if (sel === "[data-close]") return el.hasAttribute("data-close");
    if (sel === "[class*=\"close\"]") {
      return Array.from(el.classList.set).some((c) => c.includes("close"));
    }
    if (sel === "a[href]") return el.tagName === "A" && el.hasAttribute("href");
    if (sel === "[tabindex]") return el.hasAttribute("tabindex");
    return el.tagName.toLowerCase() === sel.toLowerCase();
  });
}

function collectMatching(root: MockEl, selector: string): MockEl[] {
  const out: MockEl[] = [];
  function walk(node: MockEl) {
    for (const child of node.children) {
      if (matchesSimpleSelector(child, selector)) out.push(child);
      walk(child);
    }
  }
  walk(root);
  return out;
}

function createHarnessSandbox(
  options: {
    blockEscape?: boolean;
    modalTabHandler?: "none" | "wrap" | "trap";
    modalControlCount?: number;
    modalCloseTag?: "button" | "div";
    disableAllModalCloseButtons?: boolean;
  } = {}
) {
  const postedMessages: Array<{ type: string; payload?: Record<string, unknown> }> = [];
  const windowListeners: Record<string, Array<(ev: unknown) => void>> = {};
  const documentListeners: Record<string, Array<(ev: unknown) => void>> = {};
  const overlays: Record<string, MockEl> = {};
  let timerSeq = 1;
  const timers = new Map<number, () => void>();
  let focusCalls = 0;

  const docEl = createMockElement("html", { attrs: { lang: "en" } });
  const body = createMockElement("body");
  docEl.appendChild(body);

  const modal = createMockElement("div", {
    id: "rules-modal",
    attrs: { role: "dialog", "aria-label": "Cutoff Rules" },
    visible: false,
    onKeydown: (ev) => {
      if (ev.key === "Escape") {
        if (options.blockEscape) {
          ev.preventDefault();
        } else {
          modal.style.display = "none";
        }
      } else if (ev.key === "Tab") {
        if (options.modalTabHandler === "wrap" || options.modalTabHandler === "trap") {
          ev.preventDefault();
          if (options.modalTabHandler === "wrap") {
            modalUnderstandBtn.focus();
          }
        }
      }
    },
  });
  const modalUnderstandBtn = createMockElement("button", {
    id: "modal-understand",
    text: "I Understand",
    onClick: options.modalControlCount === 1
      ? undefined
      : () => {
          modal.style.display = "none";
        },
  });
  const closeTag = options.modalCloseTag || "button";
  const modalCloseBtn = createMockElement(closeTag, {
    id: "modal-close",
    text: "Close",
    classes: ["modal-close"],
    onClick:
      closeTag === "button" && !options.disableAllModalCloseButtons
        ? () => {
            modal.style.display = "none";
          }
        : undefined,
  });
  if ((options.modalControlCount ?? 2) >= 2) {
    modal.appendChild(modalUnderstandBtn);
  }
  modal.appendChild(modalCloseBtn);

  const trackFocus = () => {
    focusCalls++;
  };
  const pageButtons = [
    createMockElement("button", { id: "print-btn", text: "Print", onFocus: trackFocus }),
    createMockElement("button", { id: "save-btn", text: "Save", onFocus: trackFocus }),
    createMockElement("button", { id: "share-btn", text: "Share", onFocus: trackFocus }),
    createMockElement("button", { id: "help-btn", text: "Help", onFocus: trackFocus }),
    createMockElement("button", {
      id: "review-cutoff-btn",
      text: "Review Cutoff Rules",
      onClick: () => {
        modal.style.display = "block";
      },
      onFocus: trackFocus,
    }),
    createMockElement("button", { id: "next-btn", text: "Next", onFocus: trackFocus }),
    createMockElement("button", { id: "submit-btn", text: "Submit", onFocus: trackFocus }),
  ];

  for (const btn of pageButtons) {
    body.appendChild(btn);
  }
  body.appendChild(modal);

  function HTMLElement() {}
  HTMLElement.prototype = { focus: () => { focusCalls++; } };

  const documentObj = {
    readyState: "complete",
    documentElement: docEl,
    body,
    createElement: (tag: string) => {
      const created = createMockElement(tag);
      const origSet = created.setAttribute;
      created.setAttribute = (name: string, value: string) => {
        origSet(name, value);
        if (name === "data-sensepatch-overlay") {
          overlays[value] = created;
        }
      };
      return created;
    },
    querySelectorAll: (selector: string) => collectMatching(docEl, selector),
    querySelector: (selector: string) => collectMatching(docEl, selector)[0] || null,
    getElementById: (id: string) => collectMatching(docEl, "#" + id)[0] || null,
    contains: (el: MockEl) => docEl.contains(el),
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      documentListeners[type] = documentListeners[type] || [];
      documentListeners[type].push(fn);
    },
  };

  const windowObj: {
    innerWidth: number;
    innerHeight: number;
    onerror: ((message?: string, source?: string) => boolean) | null;
    parent: { postMessage: (msg: { type: string; payload?: Record<string, unknown> }) => void };
    getComputedStyle: (el: MockEl) => { display: string; visibility: string; opacity: string };
    addEventListener: (type: string, fn: (ev: unknown) => void) => void;
  } = {
    innerWidth: 1280,
    innerHeight: 800,
    onerror: null,
    parent: {
      postMessage: (msg: { type: string; payload?: Record<string, unknown> }) => {
        postedMessages.push(msg);
      },
    },
    getComputedStyle: (el: MockEl) => ({
      display: el.style.display,
      visibility: el.style.visibility,
      opacity: el.style.opacity,
      backgroundColor: el.style.backgroundColor || "",
    }),
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      windowListeners[type] = windowListeners[type] || [];
      windowListeners[type].push(fn);
    },
  };

  class MockKeyboardEvent {
    type: string;
    key: string;
    code: string;
    shiftKey: boolean;
    bubbles: boolean;
    cancelable: boolean;
    defaultPrevented = false;
    constructor(type: string, init: { key?: string; code?: string; shiftKey?: boolean; bubbles?: boolean; cancelable?: boolean } = {}) {
      this.type = type;
      this.key = init.key || "";
      this.code = init.code || "";
      this.shiftKey = Boolean(init.shiftKey);
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
  }

  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    HTMLElement,
    KeyboardEvent: MockKeyboardEvent,
    performance: { now: () => 10 },
    setTimeout: (fn: () => void) => {
      const id = timerSeq++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
    console,
  });

  const srcdoc = buildSandboxedSrcdoc(
    "<!DOCTYPE html><html lang=\"en\"><body></body></html>",
    "/* axe stub */"
  );
  vm.runInContext(extractHarnessScript(srcdoc), context);

  function flushTimers() {
    let guard = 0;
    while (timers.size > 0 && guard < 20) {
      guard++;
      const entries = Array.from(timers.entries());
      timers.clear();
      for (const [, fn] of entries) fn();
    }
  }

  function sendMessage(data: Record<string, unknown>) {
    for (const fn of windowListeners.message || []) {
      fn({ data });
    }
  }

  return {
    postedMessages,
    overlays,
    body,
    getModal: () => modal,
    getModalOpen: () => modal.style.display !== "none",
    getFocusCalls: () => focusCalls,
    sendMessage,
    flushTimers,
    emitWindowError: (message: string, filename?: string, target?: MockEl) => {
      const ev = { message, filename, target };
      for (const fn of windowListeners.error || []) {
        fn(ev);
      }
    },
    triggerWindowOnerror: (message: string, source?: string) => {
      windowObj.onerror?.(message, source);
    },
    dispatchWindowKeydown: (init: { key: string; isTrusted?: boolean; shiftKey?: boolean }) => {
      let prevented = false;
      const ev = {
        key: init.key,
        shiftKey: Boolean(init.shiftKey),
        isTrusted: init.isTrusted ?? true,
        preventDefault: () => {
          prevented = true;
        },
      };
      for (const fn of windowListeners.keydown || []) {
        fn(ev);
      }
      return prevented;
    },
  };
}

describe("buildSandboxedSrcdoc", () => {
  it("safely escapes </script> inside injected axeSource", () => {
    const maliciousAxe =
      'window.__axeLoaded = true; const trap = "</script><script>alert(1)</script>";';
    const srcdoc = buildSandboxedSrcdoc(
      "<!DOCTYPE html><html><head></head><body><h1>Test</h1></body></html>",
      maliciousAxe
    );

    expect(srcdoc).not.toContain("</script><script>alert(1)</script>");
    expect(srcdoc.toLowerCase()).toContain("<\\/script");
  });

  it("handles full HTML documents without adding lang when missing", () => {
    const fullDoc =
      "<!DOCTYPE html><html><head><title>Demo</title></head><body><main><h1>Hello</h1></main></body></html>";
    const srcdoc = buildSandboxedSrcdoc(fullDoc, "window.axe = { run: async () => ({ violations: [], passes: [], incomplete: [] }) };");

    const htmlTagMatch = srcdoc.match(/<html\b[^>]*>/i);
    expect(htmlTagMatch).not.toBeNull();
    expect(htmlTagMatch?.[0]).not.toMatch(/\blang\s*=/i);
    expect(srcdoc).toContain("<h1>Hello</h1>");
  });

  it("wraps partial HTML snippets without silently adding lang", () => {
    const snippet = '<section><h2>Partial Snippet</h2><a href="#">Click here</a></section>';
    const srcdoc = buildSandboxedSrcdoc(snippet, "window.axe = { run: async () => ({ violations: [], passes: [], incomplete: [] }) };");

    expect(srcdoc).toMatch(/<html\b[^>]*>/i);
    const htmlTagMatch = srcdoc.match(/<html\b[^>]*>/i);
    expect(htmlTagMatch?.[0]).not.toMatch(/\blang\s*=/i);
    expect(srcdoc).toContain("Partial Snippet");
    expect(srcdoc).toContain("Click here");
  });

  it("includes required postMessage handlers including RESET_HARNESS in the injected harness", () => {
    const srcdoc = buildSandboxedSrcdoc(
      "<!DOCTYPE html><html><body><button>Go</button></body></html>",
      "/* axe stub */"
    );

    expect(srcdoc).toContain("RUN_AUDIT");
    expect(srcdoc).toContain("HIGHLIGHT_SELECTOR");
    expect(srcdoc).toContain("WALK_FOCUS");
    expect(srcdoc).toContain("SET_VISION_FILTER");
    expect(srcdoc).toContain("RESET_HARNESS");
    expect(srcdoc).toContain("AUDIT_RESULT");
    expect(srcdoc).toContain("FOCUS_STEP");
    expect(srcdoc).toContain("data-sensepatch-overlay");
  });

  it("uses a true spotlight cutout CSS instead of a uniformly dimmed backdrop over the target", () => {
    const srcdoc = buildSandboxedSrcdoc(
      "<!DOCTYPE html><html><body><button>Go</button></body></html>",
      "/* axe stub */"
    );

    expect(srcdoc).toContain('[data-sensepatch-overlay="highlight-box"][data-spotlight="true"]');
    expect(srcdoc).toContain("background: transparent;");
    expect(srcdoc).toContain("0 0 0 9999px rgba(2, 6, 23, 0.72)");
    expect(srcdoc).not.toContain("rgba(2, 6, 23, 0.86)");
  });

  it("estimates tokens conservatively using positive integer rounding", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcdefghij")).toBe(3);
  });
});

describe("harness runtime focus restoration, spotlight, and reset", () => {
  it("restores focus to the exact trigger element when Escape closes a popup", () => {
    const h = createHarnessSandbox();
    h.flushTimers();

    h.sendMessage({ type: "SET_VISION_FILTER", mode: "blind-keyboard" });
    h.sendMessage({ type: "WALK_FOCUS", index: 4 });
    h.flushTimers();

    // Activate button #5/7 ("Review Cutoff Rules") to open the modal
    h.sendMessage({ type: "ACTIVATE_CURRENT" });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(true);

    // Tab inside the modal so currentFocusIndex is no longer 0
    h.sendMessage({ type: "WALK_FOCUS", direction: "next" });
    h.flushTimers();

    // Escape closes the modal -> should restore to index 4 ("Review Cutoff Rules"), NOT index 0 ("Print")
    h.sendMessage({ type: "SEND_ESCAPE" });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(false);

    const lastFocusStep = [...h.postedMessages]
      .reverse()
      .find((m) => m.type === "FOCUS_STEP");
    expect(lastFocusStep?.payload?.index).toBe(4);
    expect(lastFocusStep?.payload?.total).toBe(7);
    expect(lastFocusStep?.payload?.inModal).toBe(false);
    expect((lastFocusStep?.payload?.node as { accessibleName?: string })?.accessibleName).toBe(
      "Review Cutoff Rules"
    );
  });

  it("restores focus to the exact trigger element when activating Close inside a popup", () => {
    const h = createHarnessSandbox();
    h.flushTimers();

    h.sendMessage({ type: "WALK_FOCUS", index: 4 });
    h.flushTimers();
    h.sendMessage({ type: "ACTIVATE_CURRENT" });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(true);

    // Activate "I Understand" button inside modal to close it
    h.sendMessage({ type: "ACTIVATE_CURRENT" });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(false);

    const lastFocusStep = [...h.postedMessages]
      .reverse()
      .find((m) => m.type === "FOCUS_STEP");
    expect(lastFocusStep?.payload?.index).toBe(4);
    expect((lastFocusStep?.payload?.node as { selector?: string })?.selector).toBe(
      "#review-cutoff-btn"
    );
  });

  it("keeps the modal trap state and saved trigger when Escape is blocked", () => {
    const h = createHarnessSandbox({ blockEscape: true });
    h.flushTimers();

    h.sendMessage({ type: "WALK_FOCUS", index: 4 });
    h.flushTimers();
    h.sendMessage({ type: "ACTIVATE_CURRENT" });
    h.flushTimers();
    h.sendMessage({ type: "SEND_ESCAPE" });
    h.flushTimers();

    expect(h.getModalOpen()).toBe(true);
    const lastFocusStep = [...h.postedMessages]
      .reverse()
      .find((m) => m.type === "FOCUS_STEP");
    expect(lastFocusStep?.payload?.inModal).toBe(true);
    expect(lastFocusStep?.payload?.hasDismissalIssue).toBe(true);
    expect(lastFocusStep?.payload?.isTrapped).toBe(false);
    expect(lastFocusStep?.payload?.hasKeyboardExitControl).toBe(true);
  });

  it("activates spotlight cutout and hides blind-backdrop while highlighting a target", () => {
    const h = createHarnessSandbox();
    h.flushTimers();

    h.sendMessage({ type: "SET_VISION_FILTER", mode: "blind-keyboard" });
    expect(h.overlays["blind-backdrop"].style.display).toBe("block");

    h.sendMessage({ type: "WALK_FOCUS", index: 0 });
    h.flushTimers();

    expect(h.overlays["highlight-box"].style.display).toBe("block");
    expect(h.overlays["highlight-box"].getAttribute("data-spotlight")).toBe("true");
    expect(h.overlays["blind-backdrop"].style.display).toBe("none");

    h.sendMessage({ type: "SET_VISION_FILTER", mode: "default" });
    expect(h.overlays["highlight-box"].getAttribute("data-spotlight")).toBeNull();
    expect(h.overlays["blind-backdrop"].style.display).toBe("none");
  });

  it("resets overlays, filters, and pending timers on RESET_HARNESS", () => {
    const h = createHarnessSandbox();
    h.flushTimers();

    h.sendMessage({ type: "SET_VISION_FILTER", mode: "blind-keyboard" });
    h.sendMessage({ type: "WALK_FOCUS", index: 2 });
    // Intentionally send RESET_HARNESS before the highlight timer fires
    h.sendMessage({ type: "RESET_HARNESS" });
    h.flushTimers();

    expect(h.overlays["highlight-box"].style.display).toBe("none");
    expect(h.overlays["highlight-box"].getAttribute("data-spotlight")).toBeNull();
    expect(h.overlays["blind-backdrop"].style.display).toBe("none");
    expect(h.overlays["highlight-badge"].style.display).toBe("none");
    expect(h.body.style.filter).toBe("none");
    expect(h.getFocusCalls()).toBe(0);
  });

  it("cleans stale modal/trigger/overlay state on WALK_FOCUS direction: 'reset'", () => {
    const h = createHarnessSandbox();
    h.flushTimers();

    h.sendMessage({ type: "SET_VISION_FILTER", mode: "blind-keyboard" });
    h.sendMessage({ type: "WALK_FOCUS", index: 4 });
    h.flushTimers();
    h.sendMessage({ type: "ACTIVATE_CURRENT" });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(true);

    // Simulate closing modal externally during patch reload + sending CLEAR_HIGHLIGHT + WALK_FOCUS reset
    h.sendMessage({ type: "SET_VISION_FILTER", mode: "default" });
    h.sendMessage({ type: "CLEAR_HIGHLIGHT" });
    h.sendMessage({ type: "WALK_FOCUS", direction: "reset" });
    h.flushTimers();

    expect(h.overlays["blind-backdrop"].style.display).toBe("none");
    expect(h.overlays["highlight-box"].getAttribute("data-spotlight")).toBeNull();
    expect(h.getFocusCalls()).toBe(0);
  });
});

interface AuditPayloadShape {
  focusTraps: Array<Record<string, unknown>>;
  modalVerification?: Array<Record<string, unknown>>;
  hasModalOpen: boolean;
  compactA11yTree: string;
  estimatedA11yTokens: number;
  runtimeErrors?: string[];
  functionalSnapshot?: {
    formCount: number;
    buttonCount: number;
    linkCount: number;
    modalCount: number;
    headingCount: number;
    visibleWordCount: number;
    runtimeErrorCount: number;
    runtimeErrors: string[];
    modalTriggerOpensModal: boolean;
    behavioralProbes?: Array<{ id: string; label: string; passed: boolean; detail: string }>;
  };
}

function openModalThroughWalker(h: ReturnType<typeof createHarnessSandbox>) {
  h.sendMessage({ type: "WALK_FOCUS", index: 4 });
  h.flushTimers();
  h.sendMessage({ type: "ACTIVATE_CURRENT" });
  h.flushTimers();
}

function runAuditNow(h: ReturnType<typeof createHarnessSandbox>): AuditPayloadShape {
  h.sendMessage({ type: "RUN_AUDIT" });
  const result = [...h.postedMessages].reverse().find((m) => m.type === "AUDIT_RESULT");
  return result?.payload as unknown as AuditPayloadShape;
}

function lastVoiceResult(h: ReturnType<typeof createHarnessSandbox>) {
  return [...h.postedMessages].reverse().find((m) => m.type === "VOICE_COMMAND_RESULT")?.payload as
    | Record<string, unknown>
    | undefined;
}

describe("modal behavioral verification", () => {
  it("passes a valid APG wrapping dialog and restores its open state after probing", () => {
    const h = createHarnessSandbox({ modalTabHandler: "wrap" });
    h.flushTimers();
    openModalThroughWalker(h);
    expect(h.getModalOpen()).toBe(true);

    const audit = runAuditNow(h);
    expect(audit.hasModalOpen).toBe(true);
    expect(audit.focusTraps).toHaveLength(0);
    expect(audit.modalVerification).toEqual([
      {
        selector: "#rules-modal",
        hasFocusableClose: true,
        escapeCloses: true,
        focusContainment: true,
        noEscapeTrap: true,
        hasKeyboardExitControl: true,
        keyboardExitControl: "I Understand",
        isTrueKeyboardTrap: false,
      },
    ]);
    expect(h.getModalOpen()).toBe(true);
    expect(h.getFocusCalls()).toBe(0);
  });

  it("flags blocked Escape as a trap while preserving the open modal", () => {
    const h = createHarnessSandbox({ blockEscape: true });
    h.flushTimers();
    openModalThroughWalker(h);

    const audit = runAuditNow(h);
    expect(audit.focusTraps).toHaveLength(1);
    expect(audit.focusTraps[0]).toMatchObject({
      selector: "#rules-modal",
      blocksEscape: true,
      blocksTabEscape: false,
      hasFocusableClose: true,
    });
    expect(audit.modalVerification?.[0]).toMatchObject({
      selector: "#rules-modal",
      hasFocusableClose: true,
      escapeCloses: false,
      focusContainment: false,
      noEscapeTrap: false,
    });
    expect(h.getModalOpen()).toBe(true);
    expect(h.getFocusCalls()).toBe(0);
  });

  it("flags Tab interception when fewer than two focusable controls exist", () => {
    const h = createHarnessSandbox({ modalControlCount: 1, modalTabHandler: "trap" });
    h.flushTimers();
    openModalThroughWalker(h);

    const audit = runAuditNow(h);
    expect(audit.focusTraps).toHaveLength(1);
    expect(audit.focusTraps[0]).toMatchObject({
      blocksEscape: false,
      blocksTabEscape: true,
      hasFocusableClose: true,
    });
    expect(audit.modalVerification?.[0]).toMatchObject({
      hasFocusableClose: true,
      escapeCloses: true,
      focusContainment: false,
      noEscapeTrap: true,
    });
    expect(h.getModalOpen()).toBe(true);
  });

  it("flags a non-button close control even when Escape dismisses the dialog", () => {
    const h = createHarnessSandbox({ modalCloseTag: "div" });
    h.flushTimers();
    openModalThroughWalker(h);

    const audit = runAuditNow(h);
    expect(audit.focusTraps).toHaveLength(1);
    expect(audit.focusTraps[0]).toMatchObject({
      blocksEscape: false,
      hasFocusableClose: false,
    });
    expect(audit.modalVerification?.[0]).toMatchObject({
      hasFocusableClose: false,
      escapeCloses: true,
      focusContainment: false,
      noEscapeTrap: true,
    });
    expect(h.getModalOpen()).toBe(true);
  });

  it("probes closed dialogs during audit without leaving them open or stealing focus", () => {
    const h = createHarnessSandbox({ blockEscape: true });
    h.flushTimers();

    const audit = runAuditNow(h);
    expect(audit.hasModalOpen).toBe(false);
    expect(audit.focusTraps).toHaveLength(1);
    expect(audit.focusTraps[0]).toMatchObject({
      blocksEscape: true,
      hasFocusableClose: true,
    });
    expect(audit.modalVerification).toHaveLength(1);
    expect(h.getModalOpen()).toBe(false);
    expect(h.getFocusCalls()).toBe(0);
  });

  it("keeps the real keyboard walker modal open after trap probing", () => {
    const h = createHarnessSandbox({ modalTabHandler: "wrap" });
    h.flushTimers();
    openModalThroughWalker(h);

    h.sendMessage({ type: "WALK_FOCUS", direction: "reset" });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(true);
    const lastStep = [...h.postedMessages].reverse().find((m) => m.type === "FOCUS_STEP");
    expect(lastStep?.payload?.inModal).toBe(true);
    expect(lastStep?.payload?.isTrapped).toBe(false);
    expect(h.getFocusCalls()).toBe(0);
  });
});

describe("compact accessibility tree landmarks and input annotations", () => {
  it("emits present landmarks and labeled vs placeholder-only inputs within budget", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.body.appendChild(createMockElement("header"));
    h.body.appendChild(createMockElement("main"));
    h.body.appendChild(createMockElement("footer"));
    h.body.appendChild(
      createMockElement("input", {
        id: "email-input",
        attrs: { type: "email", "aria-label": "Email" },
      })
    );
    h.body.appendChild(
      createMockElement("input", {
        id: "phone-input",
        attrs: { type: "tel", placeholder: "Phone number" },
      })
    );

    const audit = runAuditNow(h);
    const tree = audit.compactA11yTree;
    expect(tree).toContain("landmarks: header, main, footer");
    expect(tree).toContain('textbox "Email" [labeled]');
    expect(tree).toContain("textbox [placeholder-only]");
    expect(tree.length).toBeLessThanOrEqual(1000);
    expect(Math.ceil(tree.length / 4)).toBeLessThanOrEqual(270);
    expect(audit.estimatedA11yTokens).toBe(Math.ceil(tree.length / 4));
  });

  it("reports landmarks: NONE when no landmarks exist", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    const audit = runAuditNow(h);
    expect(audit.compactA11yTree).toContain("landmarks: NONE");
  });

  it("emits clickable-div [NON-SEMANTIC-CLICKABLE] for mouse-only clickable divs", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.body.appendChild(
      createMockElement("div", {
        id: "reserve-div",
        text: "Reserve book",
        attrs: { onclick: "reserve()" },
      })
    );

    const audit = runAuditNow(h);
    expect(audit.compactA11yTree).toContain("clickable-div x1 [NON-SEMANTIC-CLICKABLE]");
    const violations = (audit as unknown as { violations: { id: string }[] }).violations;
    expect(violations.some((v) => v.id === "non-semantic-clickable")).toBe(true);
  });

  it("retains landmark and input signals while trimming the tree under maxChars", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    for (let i = 0; i < 45; i++) {
      h.body.appendChild(
        createMockElement("button", {
          id: "bulk-btn-" + i,
          text: "Bulk Action Number " + i + " With A Very Long Label",
        })
      );
    }
    h.body.appendChild(createMockElement("main"));
    h.body.appendChild(
      createMockElement("input", {
        id: "late-input",
        attrs: { type: "text", placeholder: "Late placeholder" },
      })
    );

    const audit = runAuditNow(h);
    const tree = audit.compactA11yTree;
    expect(tree).toContain("landmarks: main");
    expect(tree).toContain("textbox [placeholder-only]");
    expect(tree.length).toBeLessThanOrEqual(1000);
    expect(Math.ceil(tree.length / 4)).toBeLessThanOrEqual(270);
  });
});

describe("trusted blind-keyboard Enter activation", () => {
  it("activates the current control on trusted Enter and ignores untrusted Enter", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.sendMessage({ type: "SET_VISION_FILTER", mode: "blind-keyboard" });
    h.sendMessage({ type: "WALK_FOCUS", index: 0 });
    h.flushTimers();

    const untrustedPrevented = h.dispatchWindowKeydown({ key: "Enter", isTrusted: false });
    expect(untrustedPrevented).toBe(false);
    h.flushTimers();

    const prevented = h.dispatchWindowKeydown({ key: "Enter", isTrusted: true });
    expect(prevented).toBe(true);
    h.flushTimers();

    const lastStep = [...h.postedMessages].reverse().find((m) => m.type === "FOCUS_STEP");
    expect(lastStep?.payload?.eventNotice).toBe('Activated button "Print".');
    expect(h.getFocusCalls()).toBe(0);
  });
});

describe("voice command matching and activation", () => {
  it("fails for an unreachable modal control before the modal opens, then succeeds after opening", () => {
    const h = createHarnessSandbox();
    h.flushTimers();

    h.sendMessage({ type: "VOICE_COMMAND", command: 'click "I Understand"' });
    expect(lastVoiceResult(h)).toMatchObject({
      command: 'click "I Understand"',
      matched: false,
      actionText: 'Voice command failed: no control is named "I Understand" (unlabeled or unreachable).',
    });

    h.sendMessage({ type: "VOICE_COMMAND", command: 'open "Review Cutoff Rules"' });
    expect(lastVoiceResult(h)).toMatchObject({
      command: 'open "Review Cutoff Rules"',
      matched: true,
      actionText: 'Voice command succeeded: activated "Review Cutoff Rules".',
      selector: "#review-cutoff-btn",
      accessibleName: "Review Cutoff Rules",
    });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(true);

    const openStep = [...h.postedMessages].reverse().find((m) => m.type === "FOCUS_STEP");
    expect(openStep?.payload?.inModal).toBe(true);
    expect(openStep?.payload?.modalTitle).toBe("Cutoff Rules");

    h.sendMessage({ type: "VOICE_COMMAND", command: 'press "I Understand"' });
    expect(lastVoiceResult(h)).toMatchObject({
      command: 'press "I Understand"',
      matched: true,
      actionText: 'Voice command succeeded: activated "I Understand".',
      selector: "#modal-understand",
      accessibleName: "I Understand",
    });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(false);

    const closeStep = [...h.postedMessages].reverse().find((m) => m.type === "FOCUS_STEP");
    expect(closeStep?.payload?.inModal).toBe(false);
    expect(closeStep?.payload?.index).toBe(4);
    expect((closeStep?.payload?.node as { selector?: string })?.selector).toBe("#review-cutoff-btn");
  });

  it("rejects ambiguous labels, raw ids, and svg path-like labels", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.body.appendChild(createMockElement("button", { id: "dup-1", text: "Duplicate" }));
    h.body.appendChild(createMockElement("button", { id: "dup-2", text: "Duplicate" }));
    h.body.appendChild(
      createMockElement("button", { id: "raw-id", attrs: { "aria-label": "#raw-id" } })
    );
    h.body.appendChild(
      createMockElement("button", {
        id: "path-label",
        attrs: { "aria-label": "M10 20 L30 40" },
      })
    );

    h.sendMessage({ type: "VOICE_COMMAND", command: "click Duplicate" });
    expect(lastVoiceResult(h)?.matched).toBe(false);
    expect(lastVoiceResult(h)?.actionText).toBe(
      'Voice command failed: no control is named "Duplicate" (unlabeled or unreachable).'
    );

    h.sendMessage({ type: "VOICE_COMMAND", command: "click #raw-id" });
    expect(lastVoiceResult(h)?.matched).toBe(false);
    expect(lastVoiceResult(h)?.actionText).toBe(
      'Voice command failed: no control is named "#raw-id" (unlabeled or unreachable).'
    );

    h.sendMessage({ type: "VOICE_COMMAND", command: 'click "M10 20 L30 40"' });
    expect(lastVoiceResult(h)?.matched).toBe(false);
  });

  it("matches partial word tokens and closes open modals with 'Close popup'", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.body.appendChild(
      createMockElement("button", {
        id: "export-app-btn",
        text: "Export receipt copy",
      })
    );
    h.body.appendChild(
      createMockElement("input", {
        id: "acct-num-field",
        attrs: { type: "text", "aria-label": "Utility Account Number" },
      })
    );

    h.sendMessage({ type: "VOICE_COMMAND", command: "Click Export" });
    expect(lastVoiceResult(h)).toMatchObject({
      matched: true,
      accessibleName: "Export receipt copy",
    });

    h.sendMessage({ type: "VOICE_COMMAND", command: "Focus Account Number" });
    expect(lastVoiceResult(h)).toMatchObject({
      matched: true,
      accessibleName: "Utility Account Number",
    });

    openModalThroughWalker(h);
    expect(h.getModalOpen()).toBe(true);
    h.sendMessage({ type: "VOICE_COMMAND", command: "Close popup" });
    expect(lastVoiceResult(h)).toMatchObject({
      matched: true,
    });
    h.flushTimers();
    expect(h.getModalOpen()).toBe(false);
  });

  it("reports functionalSnapshot counts and safely verifies a modal trigger then restores it", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.body.appendChild(createMockElement("form", { id: "aid-form" }));
    h.body.appendChild(createMockElement("a", { id: "docs-link", attrs: { href: "#docs" }, text: "Docs" }));
    h.body.appendChild(createMockElement("h1", { id: "page-title", text: "Utility Aid" }));
    h.body.textContent = "Apply for utility assistance today";

    const audit = runAuditNow(h);
    expect(audit.functionalSnapshot).toMatchObject({
      formCount: 1,
      linkCount: 1,
      modalCount: 1,
      headingCount: 1,
      visibleWordCount: 5,
      runtimeErrorCount: 0,
      runtimeErrors: [],
      modalTriggerOpensModal: true,
    });
    expect(audit.functionalSnapshot!.buttonCount).toBeGreaterThanOrEqual(7);
    expect(h.getModalOpen()).toBe(false);
    expect(h.getFocusCalls()).toBe(0);
  });

  it("captures runtime errors from onerror/error listeners and ignores overlay noise", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.emitWindowError("TypeError: app broke", "https://example.test/app.js");
    h.triggerWindowOnerror("ReferenceError: missing helper", "https://example.test/app.js");
    const overlay = createMockElement("div", {
      attrs: { "data-sensepatch-overlay": "highlight-box" },
    });
    h.emitWindowError("Failed to load overlay resource", undefined, overlay);

    const audit = runAuditNow(h);
    expect(audit.runtimeErrors).toEqual([
      "TypeError: app broke",
      "ReferenceError: missing helper",
    ]);
    expect(audit.functionalSnapshot?.runtimeErrorCount).toBe(2);
    expect(audit.functionalSnapshot?.runtimeErrors).toEqual([
      "TypeError: app broke",
      "ReferenceError: missing helper",
    ]);
  });

  it("injects early runtime error capture before user HTML scripts", () => {
    const html =
      '<!DOCTYPE html><html><head><script>window.__userScriptRan = true;</script></head><body><button>Go</button></body></html>';
    const srcdoc = buildSandboxedSrcdoc(html, "/* axe stub */");
    const captureIdx = srcdoc.indexOf('data-sensepatch-overlay="runtime-capture"');
    const userScriptIdx = srcdoc.indexOf("window.__userScriptRan = true;");
    expect(captureIdx).toBeGreaterThan(-1);
    expect(userScriptIdx).toBeGreaterThan(-1);
    expect(captureIdx).toBeLessThan(userScriptIdx);
    expect(srcdoc).toContain("window.__sensepatchRuntimeErrors");
  });

  it("highlights inputs and focuses them under suppressed focus without clicking", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    let clicks = 0;
    let focuses = 0;
    h.body.appendChild(
      createMockElement("input", {
        id: "voice-email",
        attrs: { type: "email", "aria-label": "Email" },
        onClick: () => {
          clicks++;
        },
        onFocus: () => {
          focuses++;
        },
      })
    );

    h.sendMessage({ type: "VOICE_COMMAND", command: 'focus "Email"' });
    h.flushTimers();
    expect(lastVoiceResult(h)).toMatchObject({
      matched: true,
      actionText: 'Voice command succeeded: activated "Email".',
      selector: "#voice-email",
      accessibleName: "Email",
    });
    const lastFocusStep = [...h.postedMessages]
      .reverse()
      .find((m) => m.type === "FOCUS_STEP");
    expect((lastFocusStep?.payload?.node as { selector?: string })?.selector).toBe(
      "#voice-email"
    );
    expect(clicks).toBe(0);
    expect(focuses).toBe(0);
    expect(h.overlays["highlight-box"].style.display).toBe("block");
  });

  it("emits deterministicFacts, [ESC-OK] modal proof, and full alt preview in compact a11y tree", () => {
    const h = createHarnessSandbox({ modalTabHandler: "wrap" });
    h.flushTimers();
    const longAlt =
      "Bar chart of monthly library visits showing 900 in March, 1500 in April, and 2100 in May";
    const img = createMockElement("img", {
      attrs: { src: "data:image/svg+xml,<svg/>", alt: longAlt },
    });
    h.body.appendChild(img);
    h.body.appendChild(
      createMockElement("a", {
        attrs: { href: "https://example.org/policy", target: "_blank" },
        text: "Full policy",
      })
    );

    const audit = runAuditNow(h) as AuditPayloadShape & {
      features?: Record<string, unknown>;
      deterministicFacts?: {
        modalCount: number;
        focusTrapCount: number;
        imageCount: number;
        descriptiveAltImages: string[];
        hasMainLandmark: boolean;
      };
    };
    expect(audit.compactA11yTree).toContain(longAlt);
    expect(audit.compactA11yTree).toContain("[ESC-OK]");
    expect(audit.compactA11yTree).toContain("[CLOSE-OK]");
    expect(audit.features?.hasExternalOrDownloadLinks).toBe(true);
    expect(audit.deterministicFacts).toMatchObject({
      modalCount: 1,
      focusTrapCount: 0,
      imageCount: 1,
      hasMainLandmark: false,
    });
    expect(audit.deterministicFacts?.descriptiveAltImages).toEqual([longAlt]);
    expect(audit.functionalSnapshot?.behavioralProbes?.length).toBeGreaterThanOrEqual(4);
  });

  it("classifies blocked Escape with a working exit button as serious incomplete dismissal, not critical trap", () => {
    const h = createHarnessSandbox({ blockEscape: true, modalCloseTag: "div" });
    h.flushTimers();
    const audit = runAuditNow(h);
    expect(audit.focusTraps).toHaveLength(1);
    expect(audit.focusTraps[0]).toMatchObject({
      blocksEscape: true,
      hasFocusableClose: false,
      isTrueKeyboardTrap: false,
      hasKeyboardExitControl: true,
      keyboardExitControl: "I Understand",
      severity: "serious",
    });
  });

  it("classifies blocked Escape with zero closing controls as critical true keyboard trap", () => {
    const h = createHarnessSandbox({
      blockEscape: true,
      modalControlCount: 1,
      disableAllModalCloseButtons: true,
    });
    h.flushTimers();
    const audit = runAuditNow(h);
    expect(audit.focusTraps).toHaveLength(1);
    expect(audit.focusTraps[0]).toMatchObject({
      blocksEscape: true,
      isTrueKeyboardTrap: true,
      hasKeyboardExitControl: false,
      severity: "critical",
    });
  });

  it("detects class-agnostic color-only green indicator spans in deterministicFacts and compact tree", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    const dot = createMockElement("span", {
      attrs: { style: "display:inline-block;width:12px;height:12px;border-radius:50%" },
    });
    dot.style.backgroundColor = "rgb(22, 163, 74)";
    dot.getBoundingClientRect = () => ({
      x: 10,
      y: 10,
      top: 10,
      left: 10,
      width: 12,
      height: 12,
      right: 22,
      bottom: 22,
    });
    h.body.appendChild(dot);

    const audit = runAuditNow(h) as AuditPayloadShape & {
      deterministicFacts?: { emptyColorDotCount: number };
    };
    expect(audit.deterministicFacts?.emptyColorDotCount).toBe(1);
    expect(audit.compactA11yTree).toContain("[COLOR-ONLY]");
  });

  it("detects non-modal Tab/Shift+Tab traps and keeps the simulated walker trapped on the control", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    // Clear existing elements so only the exact minimal repro is present
    h.body.children.length = 0;

    const main = createMockElement("main");
    const h1 = createMockElement("h1", { text: "Library" });
    const label = createMockElement("label", { attrs: { for: "q" }, text: "Search books" });
    const trappedInput = createMockElement("input", {
      id: "q",
      attrs: { type: "text" },
      onKeydown: (ev) => {
        if (ev.key === "Tab") ev.preventDefault();
      },
    });
    const searchBtn = createMockElement("button", { text: "Search" });
    main.appendChild(h1);
    main.appendChild(label);
    main.appendChild(trappedInput);
    main.appendChild(searchBtn);
    h.body.appendChild(main);

    const audit = runAuditNow(h) as AuditPayloadShape & {
      features?: { hasModals?: boolean; hasElementFocusTrap?: boolean; hasConstrainedInputsOrErrors?: boolean };
    };
    expect(audit.focusTraps).toHaveLength(1);
    expect(audit.focusTraps[0]).toMatchObject({
      selector: "#q",
      severity: "critical",
      isTrueKeyboardTrap: true,
      trapKind: "element",
    });
    expect(audit.features?.hasElementFocusTrap).toBe(true);
    expect(audit.features?.hasModals).toBe(false);
    expect(audit.compactA11yTree).toContain("element #q [TAB-TRAP]");

    h.postedMessages.length = 0;
    h.sendMessage({ type: "WALK_FOCUS", index: 0 });
    h.flushTimers();
    const firstStep = h.postedMessages.find((m) => m.type === "FOCUS_STEP");
    expect(firstStep?.payload?.index).toBe(0);
    expect((firstStep?.payload?.node as { selector?: string } | undefined)?.selector).toBe("#q");

    h.postedMessages.length = 0;
    h.sendMessage({ type: "WALK_FOCUS", direction: "next" });
    h.flushTimers();
    const nextStep = h.postedMessages.find((m) => m.type === "FOCUS_STEP");
    expect(nextStep?.payload?.index).toBe(0);
    expect(nextStep?.payload?.isTrapped).toBe(true);
    expect(String(nextStep?.payload?.eventNotice || "")).toContain("Tab blocked! Focus is trapped");

    h.postedMessages.length = 0;
    h.sendMessage({ type: "WALK_FOCUS", direction: "prev" });
    h.flushTimers();
    const prevStep = h.postedMessages.find((m) => m.type === "FOCUS_STEP");
    expect(prevStep?.payload?.index).toBe(0);
    expect(prevStep?.payload?.isTrapped).toBe(true);
    expect(String(prevStep?.payload?.eventNotice || "")).toContain("Shift+Tab blocked! Focus is trapped");
  });

  it("allows clean non-modal search input without preventDefault to advance normally", () => {
    const h = createHarnessSandbox();
    h.flushTimers();
    h.body.children.length = 0;

    const main = createMockElement("main");
    const h1 = createMockElement("h1", { text: "Library" });
    const label = createMockElement("label", { attrs: { for: "q" }, text: "Search books" });
    const cleanInput = createMockElement("input", {
      id: "q",
      attrs: { type: "text" },
    });
    const searchBtn = createMockElement("button", { text: "Search" });
    main.appendChild(h1);
    main.appendChild(label);
    main.appendChild(cleanInput);
    main.appendChild(searchBtn);
    h.body.appendChild(main);

    const audit = runAuditNow(h) as AuditPayloadShape & {
      features?: { hasElementFocusTrap?: boolean; hasConstrainedInputsOrErrors?: boolean };
    };
    expect(audit.focusTraps).toHaveLength(0);
    expect(audit.features?.hasElementFocusTrap).toBe(false);
    expect(audit.features?.hasConstrainedInputsOrErrors).toBe(false);

    h.postedMessages.length = 0;
    h.sendMessage({ type: "WALK_FOCUS", index: 0 });
    h.flushTimers();
    h.postedMessages.length = 0;
    h.sendMessage({ type: "WALK_FOCUS", direction: "next" });
    h.flushTimers();
    const nextStep = h.postedMessages.find((m) => m.type === "FOCUS_STEP");
    expect(nextStep?.payload?.index).toBe(1);
    expect(nextStep?.payload?.isTrapped).toBe(false);
  });
});
