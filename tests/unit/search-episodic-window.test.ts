// Issue #59: search() only considered the 500 most recent episodic records.
// A record stored before 500+ later stores could never be retrieved.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

describe("search() covers the whole episodic store (issue #59)", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-search-window-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false, retainHistory: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("retrieves the oldest record after 600 later stores", () => {
    const marker = "ZEBRAQUARTZ_UNIQUE_MARKER_ALPHA";
    expect(manager.store(`note: ${marker}`, "episodic", ["old"], { timestamp: "2024-01-01T00:00:00Z" })).toBe(true);

    for (let i = 0; i < 600; i++) {
      manager.store(`filler record number ${i}`, "episodic", ["filler"]);
    }
    manager.buildIndex();

    const results = manager.search(marker, "episodic", 10);
    expect(results.some((r) => String(r.content).includes(marker))).toBe(true);
  });

  it("buildIndex indexes older records too", () => {
    manager.store("early unique token QUARTZION", "episodic", ["old"]);
    for (let i = 0; i < 600; i++) manager.store(`filler ${i}`, "episodic", ["filler"]);

    manager.buildIndex();

    expect(manager.getStats().bm25DocCount).toBe(601);
  });

  it("keyword search still finds recent records", () => {
    manager.store("recent unique token MAGNOLIAWAVE", "episodic", ["recent"]);
    manager.buildIndex();

    const results = manager.search("MAGNOLIAWAVE", "episodic", 5);
    expect(results.length).toBeGreaterThan(0);
  });
});
