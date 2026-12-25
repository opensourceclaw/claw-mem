// v8.0.1 B1 — manager.store() must preserve an explicit metadata.session_id
// (and only fall back to this.sessionId when the key is absent). Regression
// fixtures for the "undefined" round-trip that made recap/session-snapshot
// same-session overwrites unreachable.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

describe("B1: metadata.session_id round-trip", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-b1-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  function rawDailyFiles(): string {
    const dir = path.join(tmpDir, "memory");
    return fs.readdirSync(dir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
      .map((f) => fs.readFileSync(path.join(dir, f), "utf-8"))
      .join("\n");
  }

  it("explicit session_id survives round-trip and drives same-session overwrite", () => {
    expect(manager.store("[recap] v1", "session_recap", [], { session_id: "sess-42" })).toBe(true);
    const first = manager.search("[recap] v1", "episodic", 10);
    expect(first.length).toBeGreaterThan(0);
    expect(first[0].metadata?.session_id).toBe("sess-42");
    expect(first[0].session_id).toBe("sess-42");
    expect(rawDailyFiles()).toContain("session: sess-42");
    expect(rawDailyFiles()).not.toContain("session_id: undefined");

    // Same-session re-store takes the overwrite branch (same record id).
    expect(manager.store("[recap] v2", "session_recap", [], { session_id: "sess-42" })).toBe(true);
    const recaps = manager.search("[recap]", "episodic", 10);
    const ids = new Set(recaps.map((r) => r.id));
    expect(ids.size).toBe(1);
    expect(recaps.every((r) => r.metadata?.session_id === "sess-42")).toBe(true);
  });

  it("omitted session_id falls back to this.sessionId; unset stays absent (never 'undefined')", () => {
    manager.sessionId = "sess-fallback";
    expect(manager.store("fallback body", "episodic", [], {})).toBe(true);
    const fallback = manager.search("fallback body", "episodic", 10)[0];
    expect(fallback.metadata?.session_id).toBe("sess-fallback");
    expect(fallback.session_id).toBe("sess-fallback");

    manager.sessionId = null;
    expect(manager.store("no session body", "episodic", [], {})).toBe(true);
    const noSession = manager.search("no session body", "episodic", 10)[0];
    expect(noSession.metadata?.session_id).toBeUndefined();
    expect(rawDailyFiles()).not.toContain("session_id: undefined");
  });

  it("storeBatch preserves explicit metadata.session_id and falls back to this.sessionId", () => {
    manager.sessionId = "sess-manager";
    const n = manager.storeBatch([
      { content: "batch explicit", metadata: { session_id: "sess-batch" } },
      { content: "batch fallback", metadata: {} },
    ]);
    expect(n).toBe(2);

    const explicit = manager.search("batch explicit", "episodic", 10)[0];
    expect(explicit.session_id).toBe("sess-batch");
    expect(explicit.metadata?.session_id).toBe("sess-batch");

    const fallback = manager.search("batch fallback", "episodic", 10)[0];
    expect(fallback.session_id).toBe("sess-manager");
    expect(fallback.metadata?.session_id).toBe("sess-manager");
  });
});
