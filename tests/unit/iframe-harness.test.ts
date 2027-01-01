import { describe, expect, it } from "vitest";
import { buildSandboxedSrcdoc, estimateTokens } from "@/lib/iframe-harness";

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

  it("includes required postMessage handlers in the injected harness", () => {
    const srcdoc = buildSandboxedSrcdoc(
      "<!DOCTYPE html><html><body><button>Go</button></body></html>",
      "/* axe stub */"
    );

    expect(srcdoc).toContain("RUN_AUDIT");
    expect(srcdoc).toContain("HIGHLIGHT_SELECTOR");
    expect(srcdoc).toContain("WALK_FOCUS");
    expect(srcdoc).toContain("SET_VISION_FILTER");
    expect(srcdoc).toContain("AUDIT_RESULT");
    expect(srcdoc).toContain("FOCUS_STEP");
    expect(srcdoc).toContain("data-sensepatch-overlay");
  });

  it("estimates tokens conservatively using positive integer rounding", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcdefghij")).toBe(3);
  });
});
