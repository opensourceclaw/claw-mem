// v8.0.0-beta.2 (bi-temporal) — S1: four additive fields + first-write stamping.
// Design: docs/plan/v8-plan/beta.2-design.md §2.1/§2.2.
// Dispatch: inbox/inbox-code/dispatch-friday-v8-beta2-code-20261205.md

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

describe("bi-temporal S1 — schema + write stamping", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-bitemporal-s1-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  function findEntry(query: string): Record<string, any> {
    const hits = manager.search(query, "episodic", 10);
    expect(hits.length).toBe(1);
    return hits[0] as Record<string, any>;
  }

  it("stamps recorded_at == created_at and valid_from == created_at without eventTime", () => {
    expect(manager.store("bitemporal stamp probe one", "episodic")).toBe(true);
    const entry = findEntry("bitemporal stamp probe one");
    const meta = entry.metadata as Record<string, unknown>;
    expect(meta._clawmem_recorded_at).toBe(entry.timestamp);
    expect(meta._clawmem_valid_from).toBe(entry.timestamp);
    expect(meta._clawmem_valid_to).toBeUndefined();
    expect(meta._clawmem_superseded_at).toBeUndefined();
  });

  it("derives valid_from from eventTime while recorded_at stays the write time", () => {
    expect(
      // ADR-007 eventTime precision: YYYY / YYYY-MM / YYYY-MM-DD only.
      manager.store("bitemporal stamp probe two", "episodic", [], {}, { eventTime: "2026-01-01" }),
    ).toBe(true);
    const entry = findEntry("bitemporal stamp probe two");
    const meta = entry.metadata as Record<string, unknown>;
    expect(meta._clawmem_valid_from).toBe("2026-01-01");
    expect(meta._clawmem_recorded_at).toBe(entry.timestamp);
    expect(meta._clawmem_recorded_at).not.toBe("2026-01-01");
  });

  it("getMemoryById surfaces the fields; valid_to/superseded_at stay absent", () => {
    expect(manager.store("bitemporal stamp probe three", "episodic")).toBe(true);
    const entry = findEntry("bitemporal stamp probe three");
    const got = manager.getMemoryById(String(entry.id));
    expect(got).not.toBeNull();
    expect(got!.recorded_at).toBe(entry.timestamp);
    expect(got!.valid_from).toBe(entry.timestamp);
    expect(got!.valid_to).toBeUndefined();
    expect(got!.superseded_at).toBeUndefined();
  });
});
