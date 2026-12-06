// v8.0.0-beta.3 — bridge-layer fetch tests for inference_detect_contradictions.
// The action's data pickup silently returned nothing against a real manager
// (empty-query short-circuit; ids are not content substrings) and bridge-layer
// coverage was zero — these tests use a REAL MemoryManager on a temp
// workspace, no mock search, to lock actual detection end to end.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { handleRequest } from "../src/bridge.js";
import { MemoryManager, resetMemoryManager } from "../src/memory_manager.js";

describe("inference_detect_contradictions fetch (real manager)", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-detect-fetch-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    manager.store("Paul lives in Shanghai", "episodic");
    manager.store("Paul lives in Beijing", "episodic");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("detects contradictions across all memories without memoryIds (end-to-end real pickup)", async () => {
    const res = await handleRequest(
      { jsonrpc: "2.0", method: "inference_detect_contradictions", params: { includeSuggestions: false }, id: 1 },
      manager,
    );
    const payload = res.result as Record<string, any>;
    expect(res.error).toBeUndefined();
    expect(payload.count).toBeGreaterThanOrEqual(1);
    expect(payload.contradictions.length).toBe(payload.count);
    const report = payload.contradictions[0];
    expect(report.conflicts.length).toBeGreaterThanOrEqual(2);
    const ids = report.conflicts.map((c: any) => String(c.memoryId));
    expect(ids).toHaveLength(new Set(ids).size);
  });

  it("memoryIds branch: equal-id pool filter returns the contradiction for the requested records", async () => {
    const all = manager.search("Paul lives in", "episodic", 10) as Array<Record<string, unknown>>;
    const ids = all.map((r) => String(r.id));
    expect(ids).toHaveLength(2);
    const res = await handleRequest(
      { jsonrpc: "2.0", method: "inference_detect_contradictions", params: { memoryIds: ids, includeSuggestions: false }, id: 2 },
      manager,
    );
    const payload = res.result as Record<string, any>;
    expect(payload.count).toBeGreaterThanOrEqual(1);
    for (const report of payload.contradictions) {
      for (const conflict of report.conflicts) {
        expect(ids).toContain(String(conflict.memoryId));
      }
    }
  });

  it("limit takes effect: truncating to a single record yields no contradiction", async () => {
    const res = await handleRequest(
      { jsonrpc: "2.0", method: "inference_detect_contradictions", params: { limit: 1, includeSuggestions: false }, id: 3 },
      manager,
    );
    const payload = res.result as Record<string, any>;
    expect(payload.count).toBe(0);
    expect(payload.contradictions).toEqual([]);
  });

  it("empty workspace: count 0, no throw", async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-detect-fetch-empty-"));
    fs.writeFileSync(path.join(emptyDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    try {
      resetMemoryManager();
      const emptyManager = new MemoryManager({ workspace: emptyDir, autoDetect: false });
      const res = await handleRequest(
        { jsonrpc: "2.0", method: "inference_detect_contradictions", params: {}, id: 4 },
        emptyManager,
      );
      const payload = res.result as Record<string, any>;
      expect(payload.count).toBe(0);
      expect(payload.contradictions).toEqual([]);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
      resetMemoryManager();
    }
  });
});
