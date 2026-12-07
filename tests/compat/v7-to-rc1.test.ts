// v8.0.0-rc.1 (T7) — cross-version compatibility: v7-era data read through
// the rc.1 path. Design: rc.1-design.md §6 (T7b fixture layer), §13.
//
// The fixture (tests/fixtures/v7-daily-sample.md) is FULLY SYNTHETIC: five
// records shaped like the real library's five first-tags (raw-evidence /
// session_snapshot / session_summary / session_recap / reset-handoff), with
// placeholder English bodies and fake ids/session ids only. It deliberately
// carries no _clawmem_facts / _clawmem_evidence; one record carries a beta.2
// _clawmem_recorded_at and one carries a v7.10 _clawmem_event_time so the same
// file covers cross-generation coexistence.
//
// Out of scope (design §13): the REVERSE direction (v7.12.1 reading rc.1
// files) belongs to the rc.3 rollback drill — this ticket does not claim it.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

const FIXTURE_PATH = path.resolve(__dirname, "../fixtures/v7-daily-sample.md");
const FIXTURE_IDS = ["v7-raw-001", "v7-snap-002", "v7-sum-003", "v7-recap-004", "v7-hand-005"];

describe("v7 → rc.1 data read compatibility", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-compat-v7-"));
    fs.mkdirSync(path.join(tmpDir, "memory"), { recursive: true });
    fs.copyFileSync(FIXTURE_PATH, path.join(tmpDir, "memory", "2026-01-15.md"));
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("1: every v7 record is readable by id and counted by list", () => {
    const items = manager.listMemories({ layer: "episodic" });
    expect(items).toHaveLength(FIXTURE_IDS.length);
    for (const id of FIXTURE_IDS) {
      const got = manager.getMemoryById(id);
      expect(got, id).not.toBeNull();
      expect(got!.text.length).toBeGreaterThan(0);
    }
  });

  it("2: no fabricated facts — v7 records have facts undefined (not []) and queryFacts misses", () => {
    for (const id of FIXTURE_IDS) {
      expect(manager.getMemoryById(id)!.facts, id).toBeUndefined();
    }
    const res = manager.queryFacts({ subject: "placeholder" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.matched).toBe(0);
      expect(res.facts).toEqual([]);
      expect(res.scanned).toBe(FIXTURE_IDS.length);
    }
  });

  it("3: the stats/status surface reads the full fixture without throwing", () => {
    expect(() => manager.getStats()).not.toThrow();
    const stats = manager.getStats();
    expect(stats.episodicCount).toBe(FIXTURE_IDS.length);
    // A full read pass again — still zero errors.
    expect(() => manager.queryCurrent()).not.toThrow();
  });

  it("4: lazy bi-temporal semantics — queryCurrent sees unstamped old records; queryAsOf derives axes", () => {
    const current = manager.queryCurrent();
    expect(current).not.toBeNull();
    expect(current!.map((v) => v.id).sort()).toEqual([...FIXTURE_IDS].sort());

    // _clawmem_event_time (v7.10) wins as valid_from for the raw-evidence row.
    const at2025 = manager.queryAsOf("2025-12-15");
    expect(at2025).not.toBeNull();
    expect(at2025!.map((v) => v.id)).toEqual(["v7-raw-001"]);

    // Before every derived valid_from → no data (null, Vision V-2).
    expect(manager.queryAsOf("2025-11-30")).toBeNull();
  });

  it("5: cross-generation coexistence — stamped and unstamped records read side by side", () => {
    const stamped = manager.getMemoryById("v7-hand-005")!;
    expect(stamped.recorded_at).toBe("2026-01-15T12:00:00.000Z"); // explicit beta.2 stamp

    const unstamped = manager.getMemoryById("v7-raw-001")!;
    expect(unstamped.recorded_at).toBe("2026-01-15T08:00:00.000Z"); // lazy-derived from created_at

    const both = manager.queryCurrent()!.map((v) => v.id);
    expect(both).toContain("v7-hand-005");
    expect(both).toContain("v7-raw-001");
  });

  it("6: write-then-read — new facts-bearing record coexists without touching old records", () => {
    const fresh = {
      subject: "synthetic",
      predicate: "placeholder_predicate",
      object: "placeholder_object",
    };
    expect(
      manager.store("Synthetic new rc.1 record with structured facts", "episodic", [], {}, {
        facts: [fresh],
      }),
    ).toBe(true);

    const res = manager.queryFacts({ subject: "synthetic" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.matched).toBe(1);
      expect(res.facts[0].memoryId).not.toBe("v7-raw-001");
    }

    for (const id of FIXTURE_IDS) {
      expect(manager.getMemoryById(id)!.facts, id).toBeUndefined();
    }
  });
});
