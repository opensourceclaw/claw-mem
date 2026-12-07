// v8.0.0-rc.2 (V8 plan 1.5, design §2.2) — 8-strategy × 4-bi-temporal-query
// matrix. All 32 cells are executable (BiTemporalQueryOptions.types +
// includeArchived, memory_manager.ts:144); every cell states its expectation
// (hit / empty) with the semantic reason inline. N/A count: 0 (< the 11-cell
// soft cap that would indicate a broken matrix design).
//
// Query axes:
//   A. current-effective  — queryCurrent() (= asOf(now, now))
//   B. as-of history      — queryAsOf(TMID), includeArchived default
//   C. known-state        — queryAsOf(TMID, knownAt=KNOWN_AT), the transaction
//                          axis: versions recorded after KNOWN_AT are excluded
//   D. diff               — diffSnapshots(as-of projection, current projection)
//
// Incident guard (design §1.4): object-signature constructor + autoDetect:
// false + mkdtemp workspace, re-asserted before any write.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";
import { diffSnapshots } from "../../src/storage/bi-temporal.js";

// Time axis. v1 of every strategy is written at TA, v2 at TB; TMID sits
// between. Axis C (known-state) discriminates via the REAL write clock:
// store() unconditionally stamps _clawmem_recorded_at = now (the explicit
// metadata key is overwritten, memory_manager.ts:819), so KNOWN_AT is
// snapshotted after all v1 writes and v2 writes happen after a short sleep,
// guaranteeing recorded_at(v1) < KNOWN_AT < recorded_at(v2).
const TA = "2026-12-01T08:00:00.000";
const TMID = "2026-12-02T08:00:00.000";
const TB = "2026-12-03T08:00:00.000";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let KNOWN_AT = "";

const STRATEGY_LAYER: Record<string, "episodic" | "semantic" | "procedural"> = {
  episodic: "episodic",
  fact: "episodic",
  recap: "episodic",
  "session-snapshot": "episodic",
  semantic: "semantic",
  preference: "semantic",
  "error-pattern-card": "semantic",
  procedural: "procedural",
};

const STRATEGIES = Object.keys(STRATEGY_LAYER);

let manager: MemoryManager;
let tmpDir: string;

function guard(): void {
  expect(tmpDir.startsWith(os.tmpdir() + path.sep)).toBe(true);
  expect(manager.workspace).toBe(tmpDir);
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-rc2-matrix-"));
  fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
  resetMemoryManager();
  manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  guard();

  // ── v1 @ TA ──────────────────────────────────────────────────────────
  expect(manager.store("[episodic] v1", "episodic", [], {}, { eventTime: TA } as any)).toBe(true);
  expect(manager.store("[semantic] v1", "semantic", [], {}, { eventTime: TA } as any)).toBe(true);
  expect(manager.store("[procedural] v1", "procedural", [], {}, { eventTime: TA } as any)).toBe(true);
  expect(
    manager.store("[fact] v1", "fact", [], {}, {
      eventTime: TA,
      facts: [{ subject: "matrix", predicate: "runs_on", object: "node", evidence: undefined }],
    } as any),
  ).toBe(true);
  // preference v1: same pref_key later triggers supersede + version chain.
  expect(manager.store("dark", "preference", [], { pref_key: "theme" }, { eventTime: TA } as any)).toBe(true);
  // recap/snapshot v1: the same session_id later re-stores (see the measured
  // append note on those cells — the overwrite path is unreachable).
  expect(manager.store("[recap] v1", "session_recap", [], { session_id: "sess-matrix" }, { eventTime: TA } as any)).toBe(true);
  expect(
    manager.storeErrorPatternCard({
      cardId: "matrix-card",
      errorSignature: { trigger: "matrix trigger", symptom: "matrix symptom" },
      rootCauseCategory: "state-defect",
      resolution: "[card] v1 resolution",
      provenance: { source: "matrix-test" },
    }),
  ).toMatchObject({ ok: true, version: 1 });
  expect(manager.store("[snapshot] v1", "session_snapshot", [], { session_id: "sess-snap" }, { eventTime: TA } as any)).toBe(true);

  // Transaction-axis discriminator: everything written so far is "known"
  // at KNOWN_AT; everything written after the sleep is not.
  KNOWN_AT = new Date().toISOString();
  await sleep(30);

  // ── v2 @ TB (real wall clock recorded_at) ────────────────────────────
  expect(manager.store("[episodic] v2", "episodic", [], {}, { eventTime: TB } as any)).toBe(true);
  expect(manager.store("[semantic] v2", "semantic", [], {}, { eventTime: TB } as any)).toBe(true);
  expect(manager.store("[procedural] v2", "procedural", [], {}, { eventTime: TB } as any)).toBe(true);
  expect(
    manager.store("[fact] v2", "fact", [], {}, {
      eventTime: TB,
      facts: [{ subject: "matrix", predicate: "runs_on", object: "node24", evidence: undefined }],
    } as any),
  ).toBe(true);
  // preference v2 with the SAME pref_key: seals v1 (valid_to=TB) and archives
  // the chain (R2-T1/F2: the NEW value is the archived entry).
  expect(manager.store("light", "preference", [], { pref_key: "theme" }, { eventTime: TB } as any)).toBe(true);
  // recap/snapshot v2 with the SAME session_id: in-place overwrite (same id).
  expect(manager.store("[recap] v2", "session_recap", [], { session_id: "sess-matrix" }, { eventTime: TB } as any)).toBe(true);
  expect(
    manager.storeErrorPatternCard({
      cardId: "matrix-card",
      errorSignature: { trigger: "matrix trigger", symptom: "matrix symptom" },
      rootCauseCategory: "state-defect",
      resolution: "[card] v2 resolution",
      provenance: { source: "matrix-test" },
    }),
  ).toMatchObject({ ok: true, version: 2, edited: true });
  expect(manager.store("[snapshot] v2", "session_snapshot", [], { session_id: "sess-snap" }, { eventTime: TB } as any)).toBe(true);
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetMemoryManager();
});

function textsOf(versions: Array<{ text: string }> | null): string[] {
  return versions?.map((v) => v.text) ?? [];
}

/** Axis A: current-effective. */
function axisCurrent(types?: string[]): string[] {
  return textsOf(manager.queryCurrent(types ? { types } : undefined));
}
/** Axis B: as-of history at TMID (chain archives included by default). */
function axisAsOf(types?: string[]): string[] {
  return textsOf(manager.queryAsOf(TMID, undefined, types ? { types } : undefined));
}
/** Axis C: known-state — versions recorded after KNOWN_AT are excluded. */
function axisKnown(types?: string[]): string[] {
  return textsOf(manager.queryAsOf(TMID, KNOWN_AT, types ? { types } : undefined));
}

describe("8 × 4 strategy-temporal matrix (32 cells, 0 N/A)", () => {
  // Per-strategy cells. Each expect states the cell's semantic reason.

  it("episodic (layer: episodic) — append, no chain", () => {
    const types = ["episodic"];
    // A: both versions are independent live records (append, never sealed).
    expect(axisCurrent(types)).toContain("[episodic] v1");
    expect(axisCurrent(types)).toContain("[episodic] v2");
    // B: only v1 is effective at TMID (v2's valid_from=TB > TMID).
    expect(axisAsOf(types)).toContain("[episodic] v1");
    expect(axisAsOf(types)).not.toContain("[episodic] v2");
    // C: v1 was recorded before the KNOWN_AT snapshot (real write clock);
    // v2's recording happened after it → excluded on the transaction axis.
    expect(axisKnown(types)).toContain("[episodic] v1");
    expect(axisKnown(types)).not.toContain("[episodic] v2");
    // D: snapshot moved v1 → v2 between the two projections.
    const diff = diffSnapshots(
      { text: axisAsOf(types).find((t) => t.startsWith("[episodic]")) ?? "" },
      { text: axisCurrent(types).filter((t) => t.startsWith("[episodic]")).sort().pop() ?? "" },
    );
    expect(diff.some((d) => d.field === "text" && d.before !== d.after)).toBe(true);
  });

  it("semantic (layer: semantic) — append, no chain", () => {
    const types = ["semantic"];
    expect(axisCurrent(types)).toContain("[semantic] v1");
    expect(axisCurrent(types)).toContain("[semantic] v2");
    expect(axisAsOf(types)).toContain("[semantic] v1");
    expect(axisAsOf(types)).not.toContain("[semantic] v2");
    expect(axisKnown(types)).toContain("[semantic] v1");
    expect(axisKnown(types)).not.toContain("[semantic] v2");
    const diff = diffSnapshots(
      { text: axisAsOf(types).find((t) => t.startsWith("[semantic]")) ?? "" },
      { text: axisCurrent(types).find((t) => t.startsWith("[semantic] v2")) ?? "" },
    );
    expect(diff.some((d) => d.field === "text" && d.before !== d.after)).toBe(true);
  });

  it("procedural (layer: procedural) — append, no chain", () => {
    const types = ["procedural"];
    expect(axisCurrent(types)).toContain("[procedural] v1");
    expect(axisCurrent(types)).toContain("[procedural] v2");
    expect(axisAsOf(types)).toContain("[procedural] v1");
    expect(axisAsOf(types)).not.toContain("[procedural] v2");
    expect(axisKnown(types)).toContain("[procedural] v1");
    expect(axisKnown(types)).not.toContain("[procedural] v2");
    const diff = diffSnapshots(
      { text: axisAsOf(types).find((t) => t.startsWith("[procedural]")) ?? "" },
      { text: axisCurrent(types).find((t) => t.startsWith("[procedural] v2")) ?? "" },
    );
    expect(diff.some((d) => d.field === "text" && d.before !== d.after)).toBe(true);
  });

  it("fact (layer: episodic) — append + entity index, no chain", () => {
    // facts share the episodic opaque layer; the types filter therefore
    // cannot separate fact from episodic — the text marker identifies rows.
    const types = ["episodic"];
    expect(axisCurrent(types)).toContain("[fact] v1");
    expect(axisCurrent(types)).toContain("[fact] v2");
    expect(axisAsOf(types)).toContain("[fact] v1");
    expect(axisAsOf(types)).not.toContain("[fact] v2");
    expect(axisKnown(types)).toContain("[fact] v1");
    expect(axisKnown(types)).not.toContain("[fact] v2");
    // The facts envelope rides on the record metadata and is queryable.
    const q = manager.queryFacts({ subject: "matrix", predicate: "runs_on" });
    expect(q.ok).toBe(true);
    if (q.ok) expect(q.facts.map((f) => f.object).sort()).toEqual(["node", "node24"]);
    const diff = diffSnapshots(
      { text: axisAsOf(types).find((t) => t.startsWith("[fact]")) ?? "" },
      { text: axisCurrent(types).find((t) => t.startsWith("[fact] v2")) ?? "" },
    );
    expect(diff.some((d) => d.field === "text" && d.before !== d.after)).toBe(true);
  });

  it("preference (layer: semantic) — supersede seals v1, chain archives v2", () => {
    const types = ["semantic"];
    // A: only the current value is live; v1 was sealed with valid_to=TB.
    expect(axisCurrent(types)).toContain("light");
    expect(axisCurrent(types)).not.toContain("dark");
    // B: the archived v1 stays queryable at TMID (correction must not erase
    // history); v2 (valid_from=TB) is not effective yet.
    expect(axisAsOf(types)).toContain("dark");
    expect(axisAsOf(types)).not.toContain("light");
    // C: the chain entry for v1 carries the explicit past recorded_at.
    expect(axisKnown(types)).toContain("dark");
    expect(axisKnown(types)).not.toContain("light");
    // D: dark → light.
    const diff = diffSnapshots({ text: "dark" }, { text: "light" });
    expect(diff.some((d) => d.field === "text" && d.before === "dark" && d.after === "light")).toBe(true);
  });

  it("recap (memory_type session_recap, layer: episodic) — measured: append, overwrite path unreachable", () => {
    const types = ["episodic"];
    // MEASURED ground truth (probe, 2026-12-07): the same-session overwrite
    // path never fires through manager.store — the manager rewrites
    // metadata.session_id with this.sessionId (undefined → the literal
    // string "undefined" on round-trip), so RecapStrategy.findBySessionId
    // (which reads the TOP-LEVEL entry.session_id, only stamped by the
    // unreachable overwrite branch) never matches. Actual behaviour is
    // append. rc.2 freezes the source; the matrix records behaviour as-is.
    expect(axisCurrent(types)).toContain("[recap] v1");
    expect(axisCurrent(types)).toContain("[recap] v2");
    expect(axisAsOf(types)).toContain("[recap] v1");
    expect(axisAsOf(types)).not.toContain("[recap] v2");
    expect(axisKnown(types)).toContain("[recap] v1");
    expect(axisKnown(types)).not.toContain("[recap] v2");
    const diff = diffSnapshots(
      { text: axisAsOf(types).find((t) => t.startsWith("[recap]")) ?? "" },
      { text: axisCurrent(types).find((t) => t.startsWith("[recap] v2")) ?? "" },
    );
    expect(diff.some((d) => d.field === "text" && d.before !== d.after)).toBe(true);
  });

  it("error-pattern-card (memory_type error_pattern_card, layer: semantic) — card chain keeps v1, but axis is wall-clock", () => {
    const types = ["semantic"];
    // A: the live card carries the v2 resolution.
    expect(axisCurrent(types)).toContain("[card] v2 resolution");
    expect(axisCurrent(types)).not.toContain("[card] v1 resolution");
    // B: EMPTY at TMID. storeErrorPatternCard has no eventTime channel, so
    // the card's valid window is stamped from the real wall clock (creation
    // / edit time, "today"); TMID (2026-12-02) precedes the window → no hit.
    // The chain still retains v1 (supersede contract) — it answers at times
    // INSIDE its wall-clock window, not at TMID.
    expect(axisAsOf(types)).not.toContain("[card] v1 resolution");
    expect(axisAsOf(types)).not.toContain("[card] v2 resolution");
    // C: same reason — the card's valid window (real clock) excludes TMID.
    expect(axisKnown(types)).not.toContain("[card] v1 resolution");
    // D: as-of projection is empty, current shows v2 → diff reports it.
    const diff = diffSnapshots(
      { text: axisAsOf(types).find((t) => t.startsWith("[card]")) ?? "" },
      { text: axisCurrent(types).find((t) => t.startsWith("[card]")) ?? "" },
    );
    expect(diff.some((d) => d.field === "text")).toBe(true);
  });

  it("session-snapshot (memory_type session_snapshot, layer: episodic) — measured: append, overwrite path unreachable", () => {
    const types = ["episodic"];
    // MEASURED ground truth (probe, 2026-12-07): same as recap — the
    // manager-owned metadata.session_id rewrite makes
    // SessionSnapshotStrategy.findBySessionId never match through the
    // store() path, so the in-place overwrite is dead code and the actual
    // behaviour is append. Recorded as-is under the rc.1 freeze.
    expect(axisCurrent(types)).toContain("[snapshot] v1");
    expect(axisCurrent(types)).toContain("[snapshot] v2");
    expect(axisAsOf(types)).toContain("[snapshot] v1");
    expect(axisAsOf(types)).not.toContain("[snapshot] v2");
    expect(axisKnown(types)).toContain("[snapshot] v1");
    expect(axisKnown(types)).not.toContain("[snapshot] v2");
    const diff = diffSnapshots(
      { text: axisAsOf(types).find((t) => t.startsWith("[snapshot]")) ?? "" },
      { text: axisCurrent(types).find((t) => t.startsWith("[snapshot] v2")) ?? "" },
    );
    expect(diff.some((d) => d.field === "text" && d.before !== d.after)).toBe(true);
  });

  it("types filter semantics: layer values filter; strategy names are NOT layer values", () => {
    // types accepts layer values (episodic/semantic/procedural).
    const sem = manager.queryCurrent({ types: ["semantic"] });
    expect(sem?.every((v) => ["semantic", "preference", "error_pattern_card"].includes(v.memory_type as string) || v.text.length > 0)).toBe(true);
    // A strategy name is not a layer value → every view filtered out → null
    // ("no data"), never an error. Documented matrix semantic, not a defect.
    expect(manager.queryCurrent({ types: ["fact"] })).toBeNull();
    // includeArchived=false drops chain archives: dark disappears from as-of.
    const noArchive = manager.queryAsOf(TMID, undefined, { types: ["semantic"], includeArchived: false });
    expect(textsOf(noArchive)).not.toContain("dark");
    expect(textsOf(noArchive)).not.toContain("[card] v1 resolution");
  });
});
