// v8.0.0-beta.2 (bi-temporal) — S4: supersede/archive on the update paths.
// Design: docs/plan/v8-plan/beta.2-design.md §2.2/§2.5 (S4).
// Vision V-1: semantic is not append-only — preference and card updates must
// stamp the two axes and honour retainHistory.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function cardInput(cardId: string, resolution: string) {
  return {
    cardId,
    errorSignature: { trigger: "before deploying a schema change", symptom: "runtime rejects new fields" },
    rootCauseCategory: "state-defect" as const,
    resolution,
    provenance: { source: "test" },
  };
}

describe("bi-temporal S4 — supersede/archive", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-bitemporal-s4-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  /** Read a VersionChain file straight from disk (write-back evidence). */
  function readChain(dirName: string, key: string): {
    versions: Array<{ version: number; content: string; metadata?: Record<string, unknown> }>;
  } {
    const sanitized = key.replace(/[^a-zA-Z0-9_-]/g, "_");
    const file = path.join(tmpDir, "memory", dirName, `${sanitized}.json`);
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  }

  function expectFourKeys(metadata: Record<string, unknown> | undefined): void {
    expect(metadata?._clawmem_recorded_at).toBeTruthy();
    expect(metadata?._clawmem_valid_from).toBeTruthy();
    expect(metadata?._clawmem_valid_to).toBeTruthy();
    expect(metadata?._clawmem_superseded_at).toBeTruthy();
  }

  it("card edits archive the new value and keep the old value queryable as-of", async () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    expect(
      manager.storeErrorPatternCard(cardInput("epc:bt", "old resolution text long enough")),
    ).toMatchObject({ ok: true, version: 1, edited: false });
    await sleep(10);
    expect(
      manager.storeErrorPatternCard(cardInput("epc:bt", "new resolution text long enough")),
    ).toMatchObject({ ok: true, version: 2, edited: true });

    const corrections = manager.getCorrections("card:epc:bt");
    expect(corrections).toHaveLength(1); // v1 = old value; v2 mirrors the live record
    const t1 = corrections[0].recorded_at as string;
    const t2 = corrections[0].valid_to as string; // derived from v2's valid_from
    expect(t1 < t2).toBe(true);

    const atT1 = new Date(Date.parse(t1) + 1).toISOString();
    const before = manager.queryAsOf(atT1, new Date().toISOString());
    expect(before).not.toBeNull();
    expect(before!.map((r) => r.text)).toContain("old resolution text long enough");
    expect(before!.map((r) => r.text)).not.toContain("new resolution text long enough");

    const current = manager.queryCurrent();
    expect(current!.map((r) => r.text)).toContain("new resolution text long enough");
    expect(current!.map((r) => r.text)).not.toContain("old resolution text long enough");

    // Write-back evidence: the archived (superseded) entry carries all four
    // time-axis keys in the persisted chain JSON (card archive-old shape).
    const chainJson = readChain("error-pattern-cards", "epc:bt");
    expect(chainJson.versions).toHaveLength(2);
    expectFourKeys(chainJson.versions[1].metadata);
    expect(chainJson.versions[1].metadata?._clawmem_valid_to).toBe(t2);
  });

  it("preference supersede seals the superseded version with all four keys", async () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    expect(manager.store("dark", "preference", [], { pref_key: "theme" })).toBe(true);
    await sleep(8);
    expect(manager.store("light", "preference", [], { pref_key: "theme" })).toBe(true);

    const chainJson = readChain("preferences", "theme");
    expect(chainJson.versions).toHaveLength(2);

    // v1 = the superseded value: sealed with the validity end + the seal time.
    const superseded = chainJson.versions[0];
    expectFourKeys(superseded.metadata);
    const successor = chainJson.versions[1];
    expect(superseded.metadata?._clawmem_valid_to).toBe(successor.metadata?._clawmem_valid_from);
  });

  it("retainHistory=false skips the preference archive (history loss accepted)", async () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false, retainHistory: false });
    expect(manager.store("dark", "preference", [], { pref_key: "theme" })).toBe(true);
    await sleep(8);
    expect(manager.store("light", "preference", [], { pref_key: "theme" })).toBe(true);

    expect(manager.getCorrections("pref:theme")).toEqual([]); // v1 only; no new archive
    const current = manager.queryCurrent();
    expect(current).not.toBeNull();
    expect(current!.map((r) => r.text)).toContain("light");
    expect(current!.map((r) => r.text)).not.toContain("dark");
  });

  it("retainHistory=false skips the card edit archive but keeps the live edit", async () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false, retainHistory: false });
    expect(
      manager.storeErrorPatternCard(cardInput("epc:no-history", "old resolution text long enough")),
    ).toMatchObject({ ok: true, version: 1 });
    await sleep(8);
    expect(
      manager.storeErrorPatternCard(cardInput("epc:no-history", "new resolution text long enough")),
    ).toMatchObject({ ok: true, edited: true });

    expect(manager.getCorrections("card:epc:no-history")).toEqual([]);
    const current = manager.queryCurrent();
    expect(current!.map((r) => r.text)).toContain("new resolution text long enough");
  });
});
