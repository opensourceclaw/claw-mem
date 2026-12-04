// v8.0.0-beta.1 — 8-strategy first-class convergence (design beta.1 T1/T3/T4).
// Ticket: inbox/inbox-code/task-friday-v8.0.0-beta.1-code-2026-12-04.md
// (Ticket wording says "9 classes"; the PLAN design measured 8 strategy files —
//  design D4: the measured count is authoritative, README/tests use 8.)
//
// Locks three invariants:
//   1. Registration convergence (G1/G2): all eight storage strategies are in the
//      registry, inc. episodic (wildcard fallback) and recap (session_recap).
//   2. Retrieval-path isolation: a procedural write never touches the semantic
//      strategy and vice versa; the unknown-type fallback stays on the wildcard
//      strategy (a designed path, not an isolation failure).
//   3. getStrategyStats() schema + non-overlapping counts + write observation.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../src/memory_manager.js";
import { EpisodicStrategy } from "../src/storage/strategies/episodic.js";
import { SemanticStrategy } from "../src/storage/strategies/semantic.js";
import { ProceduralStrategy } from "../src/storage/strategies/procedural.js";

const EIGHT = [
  "episodic",
  "session-snapshot",
  "fact",
  "preference",
  "semantic",
  "procedural",
  "recap",
  "error-pattern-card",
];

describe("v8.0.0-beta.1 strategy isolation + stats", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  function statsByName(): Map<string, ReturnType<MemoryManager["getStrategyStats"]>[number]> {
    return new Map(manager.getStrategyStats().map((s) => [s.name, s]));
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-v8b1-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  // ── G1/G2/G3: registration convergence ──────────────────────────────

  it("registers all eight strategies including episodic and recap", () => {
    const list = manager.listStrategies();
    expect(list).toHaveLength(8);
    expect(list.map((s) => s.name).sort()).toEqual([...EIGHT].sort());
    expect(list.find((s) => s.name === "episodic")?.memoryTypes).toEqual(["episodic", "*"]);
    expect(list.find((s) => s.name === "recap")?.memoryTypes).toEqual(["session_recap"]);
  });

  it("routes session_recap to the recap strategy (previously unreachable)", () => {
    expect(manager.getStoreStrategy("session_recap")).toBe("recap");
    expect(manager.store("session recap body", "session_recap", [], { session_id: "s-1" })).toBe(true);
  });

  it("keeps the wildcard fallback for unknown types (beta.1 D1 scope)", () => {
    expect(manager.getStoreStrategy("unknown_type")).toBe("episodic");
  });

  // ── isolation ────────────────────────────────────────────────────────

  it("procedural writes never touch the semantic strategy", () => {
    const semanticSpy = vi.spyOn(SemanticStrategy.prototype, "store");
    const proceduralSpy = vi.spyOn(ProceduralStrategy.prototype, "store");

    expect(manager.store("deploy steps: build then test", "procedural")).toBe(true);

    expect(proceduralSpy).toHaveBeenCalledTimes(1);
    expect(semanticSpy).not.toHaveBeenCalled();
  });

  it("semantic writes never touch the procedural strategy", () => {
    const semanticSpy = vi.spyOn(SemanticStrategy.prototype, "store");
    const proceduralSpy = vi.spyOn(ProceduralStrategy.prototype, "store");

    expect(manager.store("semantic knowledge entry", "semantic")).toBe(true);

    expect(semanticSpy).toHaveBeenCalledTimes(1);
    expect(proceduralSpy).not.toHaveBeenCalled();
  });

  it("unknown types reach only the wildcard episodic strategy (designed fallback)", () => {
    const episodicSpy = vi.spyOn(EpisodicStrategy.prototype, "store");
    const semanticSpy = vi.spyOn(SemanticStrategy.prototype, "store");
    const proceduralSpy = vi.spyOn(ProceduralStrategy.prototype, "store");

    expect(manager.store("untyped payload", "totally_unknown_type")).toBe(true);

    expect(episodicSpy).toHaveBeenCalledTimes(1);
    expect(semanticSpy).not.toHaveBeenCalled();
    expect(proceduralSpy).not.toHaveBeenCalled();
  });

  // ── stats schema + non-overlapping counts ───────────────────────────

  it("getStrategyStats returns the documented schema for all eight strategies", () => {
    const stats = manager.getStrategyStats();
    expect(stats).toHaveLength(8);
    for (const entry of stats) {
      expect(typeof entry.name).toBe("string");
      expect(Array.isArray(entry.memoryTypes)).toBe(true);
      expect(typeof entry.count).toBe("number");
      expect(entry.count).toBeGreaterThanOrEqual(0);
      expect(entry.lastWriteAt === null || typeof entry.lastWriteAt === "string").toBe(true);
      expect(entry.path === "registry" || entry.path === "fallback").toBe(true);
    }
    const fallbacks = stats.filter((s) => s.path === "fallback");
    expect(fallbacks.map((s) => s.name)).toEqual(["episodic"]);
  });

  it("counts are per-strategy and do not overlap across shared backing stores", () => {
    expect(manager.store("a semantic knowledge entry", "semantic")).toBe(true);
    expect(manager.store("dark", "preference", [], { pref_key: "theme" })).toBe(true);
    manager.store("raw episodic interaction", "episodic");

    const m = statsByName();
    expect(m.get("semantic")!.count).toBe(1); // preference entry excluded
    expect(m.get("preference")!.count).toBe(1);
    expect(m.get("episodic")!.count).toBe(1); // specialist entries not double-counted
  });

  it("episodic-backed specialists are counted once each and excluded from episodic", () => {
    manager.store("raw", "episodic");
    manager.store("claw-mem stores facts in the episodic layer", "fact");
    manager.store("snapshot body", "session_snapshot", [], { session_id: "s-1" });
    manager.store("recap body", "session_recap", [], { session_id: "s-1" });

    const m = statsByName();
    expect(m.get("episodic")!.count).toBe(1);
    expect(m.get("fact")!.count).toBe(1);
    expect(m.get("session-snapshot")!.count).toBe(1);
    expect(m.get("recap")!.count).toBe(1);
  });

  it("lastWriteAt is null until a write is observed, then ISO-8601", () => {
    const before = statsByName();
    expect(before.get("procedural")!.lastWriteAt).toBeNull();

    expect(manager.store("deploy steps: build then test", "procedural")).toBe(true);

    const after = statsByName();
    const written = after.get("procedural")!.lastWriteAt;
    expect(written).not.toBeNull();
    expect(new Date(written as string).toISOString()).toBe(written);
  });
});
