// v8.0.0-beta.2 (bi-temporal) — S2: queryAsOf / queryCurrent / corrections / diff.
// Design: docs/plan/v8-plan/beta.2-design.md §2.3-§2.4.
// Vision V-2: queryAsOf returns null (not []) when nothing matches.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("bi-temporal S2 — two-axis queries", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-bitemporal-s2-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("keeps the old value as-of its valid window after a correction (§2.4)", async () => {
    expect(manager.store("dark", "preference", [], { pref_key: "theme" })).toBe(true);
    await sleep(8);
    expect(manager.store("light", "preference", [], { pref_key: "theme" })).toBe(true);

    const corrections = manager.getCorrections("pref:theme");
    expect(corrections).toHaveLength(1); // v1 (dark); v2 mirrors the live value
    const t1 = corrections[0].recorded_at as string;
    const t2 = corrections[0].valid_to as string; // derived from v2's valid_from
    expect(typeof t1).toBe("string");
    expect(typeof t2).toBe("string");
    expect(t1 < t2).toBe(true);

    const atT1 = new Date(Date.parse(t1) + 1).toISOString();
    const result = manager.queryAsOf(atT1, new Date().toISOString());
    expect(result).not.toBeNull();
    const texts = result!.map((r) => r.text);
    expect(texts).toContain("dark");
    expect(texts).not.toContain("light");

    const current = manager.queryCurrent();
    expect(current).not.toBeNull();
    const currentTexts = current!.map((r) => r.text);
    expect(currentTexts).toContain("light");
    expect(currentTexts).not.toContain("dark");
  });

  it("returns null when nothing matches (Vision V-2)", () => {
    expect(manager.queryAsOf("2000-01-01T00:00:00.000Z")).toBeNull();
    expect(manager.queryCurrent()).toBeNull();
  });

  it("excludes versions not yet recorded at knownAt", () => {
    expect(manager.store("early record", "episodic")).toBe(true);
    const entry = manager.search("early record", "episodic", 5)[0] as Record<string, any>;
    const before = new Date(Date.parse(entry.timestamp) - 1000).toISOString();
    expect(manager.queryAsOf(entry.timestamp, before)).toBeNull();
  });

  it("partial-precision eventTime acts as the period start (Vision V-3)", () => {
    // Month granularity: the event is valid from May 2026.
    expect(manager.store("monthly event", "episodic", [], {}, { eventTime: "2026-05" })).toBe(true);

    const midMonth = manager.queryAsOf("2026-05-15T00:00:00.000Z");
    expect(midMonth).not.toBeNull();
    expect(midMonth!.map((r) => r.text)).toContain("monthly event");

    expect(manager.queryAsOf("2026-04-30T23:59:59.000Z")).toBeNull();
  });

  it("diffAsOf reports the field-level change across a correction", async () => {
    expect(manager.store("v1", "preference", [], { pref_key: "mode" })).toBe(true);
    await sleep(8);
    expect(manager.store("v2", "preference", [], { pref_key: "mode" })).toBe(true);

    const corrections = manager.getCorrections("pref:mode");
    expect(corrections).toHaveLength(1);
    const t1 = new Date(Date.parse(corrections[0].recorded_at as string) + 1).toISOString();
    const t2 = new Date(Date.now() + 1).toISOString();
    const diff = manager.diffAsOf("pref:mode", t1, t2);
    expect(diff).not.toBeNull();
    const textDiff = diff!.find((d) => d.field === "text");
    expect(textDiff).toMatchObject({ before: "v1", after: "v2" });
  });
});
