---
name: sensepatch
description: Audit and auto-patch HTML/UI components for WCAG 2.2 AA accessibility barriers using SensePatch (Gemini Decision 2 semantic gates, Gemini Helium Interactions API patching, and Gemini 3.8 Flash TTS). Works across Google Antigravity, Claude Code, Cursor, Codex, Windsurf, and VS Code Copilot.
---

# SensePatch — Live WCAG 2.2 AA Accessibility Compiler

Use this skill whenever the user asks to audit, test, fix, or verify HTML/UI accessibility, ADA Title II readiness, screen-reader quality, keyboard focus traps, or WCAG 2.2 AA compliance.

## Live Backend
Default public backend (zero API key required on client):
`https://sensepatch.arunjagadishsd-843.workers.dev`

Override via `SENSEPATCH_API_URL` if using a self-hosted deployment.

## Workflow
1. **Audit HTML** using `sensepatch_audit_html` (MCP) or `node cli/sensepatch.mjs audit <file.html> --fail-on-error` (CLI).
   - Evaluates 28 atomic WCAG 2.2 AA semantic gates via `gemini-decision-2` with `outputTokens: 0`.
2. **Compile verified patch** using `sensepatch_compile_patch` (MCP) or `node cli/sensepatch.mjs fix <file.html> --diff-out patch.diff` (CLI).
   - Preserves visual branding and layout while fixing missing `lang`, low contrast, unlabeled inputs, nameless icon buttons, ambiguous links, color-only status cues, filename `alt` text, and modal focus traps.
   - If follow-up verification catches remaining issues, call `sensepatch_compile_patch` again with `previousInteractionId` and `failureReport` (`turn: 2`).
3. **Optional audio preview:** Call `sensepatch_screen_reader_tts` to synthesize realistic screen-reader narration via `gemini-3.8-flash-tts`.

## Universal MCP Config (Antigravity, Claude Code, Cursor, Codex, Windsurf)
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
