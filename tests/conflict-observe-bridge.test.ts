// v8.0.0-beta.3 (V8 plan 1.3, T2) — bridge-layer end-to-end for observe
// conflict resolution. Covers the T2 acceptance items as rerunnable tests:
// G9 audit schema through the real bridge path, zero mutation of memory
// bodies, enforce fail-closed, empty-group guard, invalid-strategy surfacing,
// and the V-5 legacy keep_newer declaration in the action doc.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { createHash } from "crypto";
import { fileURLToPath } from "url";
import { handleRequest } from "../src/bridge.js";
import { MemoryManager, resetMemoryManager } from "../src/memory_manager.js";

const AUDIT_FIELDS = [
  "auditId",
  "axes",
  "attribute",
  "basis",
  "conflictKey",
  "decidedAt",
  "loserMemoryIds",
  "mode",
  "strategy",
  "subject",
  "tieBreak",
  "winnerMemoryId",
].sort();

function snapshotTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = path.relative(root, full);
      if (fs.statSync(full).isDirectory()) {
        walk(full);
      } else {
        out[rel] = createHash("sha256").update(fs.readFileSync(full)).digest("hex");
      }
    }
  };
  walk(root);
  return out;
}

describe("inference_resolve_conflicts (observe bridge end-to-end)", () => {
  let tmpDir: string;
  let manager: MemoryManager;
  let storedIds: string[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-conflict-observe-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    manager.store("Peter lives in Shanghai", "episodic");
    manager.store("Peter lives in Beijing", "episodic");
    // manager.search short-circuits empty queries (memory_manager.ts:1931), so
    // the pickup path is the memoryIds one — same as production usage.
    storedIds = (manager.search("Peter lives in", "episodic", 10) as Array<Record<string, unknown>>)
      .map((r) => String(r.id));
    expect(storedIds).toHaveLength(2);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("G9 e2e: one call appends one JSONL line with the exact frozen field set", async () => {
    const res = await handleRequest(
      { jsonrpc: "2.0", method: "inference_resolve_conflicts", params: { memoryIds: storedIds }, id: 1 },
      manager,
    );
    const payload = res.result as Record<string, any>;
    expect(payload.decisions).toHaveLength(1);
    expect(payload.auditEntries).toHaveLength(1);
    expect(payload.auditFile).toContain(path.join("memory", "conflicts", "audit-"));

    const entry = payload.auditEntries[0];
    expect(Object.keys(entry).sort()).toEqual(AUDIT_FIELDS);
    expect(entry.mode).toBe("observe");
    expect(entry.strategy).toBe("TEMPORAL_PRECEDENCE");
    expect(typeof entry.winnerMemoryId).toBe("string");
    expect(entry.loserMemoryIds).toHaveLength(1);
    expect(entry.auditId).toMatch(/^[0-9a-f]{12}$/);
    expect(entry.conflictKey).toMatch(/^[0-9a-f]{12}$/);
    expect(typeof entry.decidedAt).toBe("string");

    const lines = fs.readFileSync(payload.auditFile, "utf-8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual(entry);
  });

  it("memory bodies untouched: only the audit file is new, nothing else changes", async () => {
    const before = snapshotTree(tmpDir);
    await handleRequest(
      { jsonrpc: "2.0", method: "inference_resolve_conflicts", params: { memoryIds: storedIds }, id: 1 },
      manager,
    );
    const after = snapshotTree(tmpDir);
    const added = Object.keys(after).filter((k) => !(k in before));
    expect(added).toHaveLength(1);
    expect(added[0]).toContain(path.join("memory", "conflicts", "audit-"));
    const removed = Object.keys(before).filter((k) => !(k in after));
    expect(removed).toEqual([]);
    for (const key of Object.keys(before)) {
      expect(after[key]).toBe(before[key]);
    }
  });

  it("enforce is fail-closed with the approval message and writes nothing", async () => {
    const res = await handleRequest(
      { jsonrpc: "2.0", method: "inference_resolve_conflicts", params: { mode: "enforce" }, id: 2 },
      manager,
    );
    expect(res.error).toBeDefined();
    expect(res.error!.message).toContain("enforce requires separate Peter approval");
    expect(fs.existsSync(path.join(tmpDir, "memory", "conflicts"))).toBe(false);
  });

  it("empty conflict group: guard returns empty arrays and creates no audit file", async () => {
    const res = await handleRequest(
      { jsonrpc: "2.0", method: "inference_resolve_conflicts", params: { memoryIds: ["nonexistent-id"] }, id: 3 },
      manager,
    );
    const payload = res.result as Record<string, any>;
    expect(payload.decisions).toEqual([]);
    expect(payload.auditEntries).toEqual([]);
    expect(payload.auditFile).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, "memory", "conflicts"))).toBe(false);
  });

  it("invalid strategy surfaces the G10 error through the bridge error channel", async () => {
    const res = await handleRequest(
      { jsonrpc: "2.0", method: "inference_resolve_conflicts", params: { memoryIds: storedIds, strategy: "KEEP_NEWER" }, id: 4 },
      manager,
    );
    expect(res.error).toBeDefined();
    expect(res.error!.message).toContain("unknown resolution strategy");
    expect(fs.existsSync(path.join(tmpDir, "memory", "conflicts"))).toBe(false);
  });

  it("V-5 declaration: the action doc marks keep_newer as legacy and outside 1.3", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs.readFileSync(path.join(here, "..", "src", "bridge.ts"), "utf-8");
    const anchor = src.indexOf('case "inference_resolve_conflicts"');
    expect(anchor).toBeGreaterThan(-1);
    const doc = src.slice(Math.max(0, anchor - 1200), anchor);
    expect(doc).toContain("keep_newer");
    expect(doc).toContain("LEGACY");
    expect(doc).toContain("do NOT participate in 1.3 decisions");
  });
});
