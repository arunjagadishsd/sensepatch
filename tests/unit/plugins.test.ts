import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("SensePatch multi-surface plugins", () => {
  it("ships a valid Manifest V3 Chrome Extension with bundled axe-core and icons", () => {
    const manifestPath = path.join(ROOT, "extension/manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      manifest_version: number;
      permissions: string[];
      icons: Record<string, string>;
      action: { default_popup: string };
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain("activeTab");
    expect(manifest.permissions).toContain("scripting");
    expect(fs.existsSync(path.join(ROOT, "extension", manifest.action.default_popup))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "extension/axe.min.js"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "extension/content-audit.js"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "extension/popup.js"))).toBe(true);

    for (const iconRel of Object.values(manifest.icons)) {
      expect(fs.existsSync(path.join(ROOT, "extension", iconRel))).toBe(true);
    }
  });

  it("ships a valid cross-harness SKILL.md with frontmatter", () => {
    const skillPath = path.join(ROOT, "skills/sensepatch/SKILL.md");
    const content = fs.readFileSync(skillPath, "utf8");
    expect(content).toMatch(/^---\r?\nname:\s*sensepatch\r?\ndescription:/);
    expect(content).toContain("sensepatch_audit_html");
    expect(content).toContain("sensepatch_compile_patch");
  });

  it("CLI --help exits 0 and prints usage", async () => {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(ROOT, "cli/sensepatch.mjs"), "--help"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (d) => (out += String(d)));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0) reject(new Error(`CLI exited ${code}`));
        else resolve(out);
      });
    });

    expect(output).toContain("sensepatch audit");
    expect(output).toContain("sensepatch fix");
  });

  it("Universal MCP server responds to initialize and lists all 4 tools over stdio", async () => {
    const responses = await new Promise<Array<{ id: number; result?: { tools?: Array<{ name: string }> } }>>(
      (resolve, reject) => {
        const child = spawn(process.execPath, [path.join(ROOT, "mcp/server.mjs")], {
          stdio: ["pipe", "pipe", "pipe"],
        });
        const collected: Array<{ id: number; result?: { tools?: Array<{ name: string }> } }> = [];
        let buf = "";

        const timer = setTimeout(() => {
          child.kill();
          reject(new Error("MCP stdio smoke test timed out"));
        }, 5000);

        child.stdout.on("data", (chunk) => {
          buf += String(chunk);
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            collected.push(JSON.parse(line));
          }
          if (collected.length >= 2) {
            clearTimeout(timer);
            child.kill();
            resolve(collected);
          }
        });

        child.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });

        child.stdin.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0.0" } },
          }) + "\n"
        );
        child.stdin.write(
          JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n"
        );
      }
    );

    const listResp = responses.find((r) => r.id === 2);
    const toolNames = (listResp?.result?.tools ?? []).map((t) => t.name);
    expect(toolNames).toEqual([
      "sensepatch_health",
      "sensepatch_audit_html",
      "sensepatch_compile_patch",
      "sensepatch_screen_reader_tts",
    ]);
  });
});
