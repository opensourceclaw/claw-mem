// v8.0.0-beta.3 — golden test suite for the deterministic conflict resolution
// core (V8 plan 1.3, T1). Design: docs/plan/v8-plan/beta.3-design.md §5.
// Every case = fixed input snapshot → exact output assertion (deep equal, no
// snapshot files, so golden rot cannot pass silently).
//
// Fixture rules (V-4): input snapshots carry NO report.id (detectDirect stamps
// crypto.randomUUID()) and bi-temporal keys nest inside `entry.metadata` in
// the writer's on-disk shape.

import { describe, it, expect } from "vitest";
import {
  resolveConflict,
  buildAuditEntry,
  enrichConflictGroup,
  deriveConflictKey,
  epochMsToIso,
  type ConflictCandidate,
  type MemoryAxisRecord,
  type AxisLookup,
  type ResolutionStrategy,
} from "../src/storage/conflict-resolution.js";
import type { ConflictItem } from "../src/inference/types.js";

const T10 = "2026-12-05T10:00:00.000Z";
const T11 = "2026-12-05T11:00:00.000Z";
const R10_05 = "2026-12-05T10:05:00.000Z";
const R10_07 = "2026-12-05T10:07:00.000Z";
const SEAL_12 = "2026-12-05T12:00:00.000Z";
const SEAL_13 = "2026-12-05T13:00:00.000Z";

function cand(over: Partial<ConflictCandidate> & { memoryId: string }): ConflictCandidate {
  return {
    value: "v",
    confidence: 0.5,
    validFrom: T10,
    validTo: null,
    recordedAt: null,
    provenance: null,
    ...over,
  };
}

function item(memoryId: string, timestamp: number, claim = "theme: v", confidence = 0.5): ConflictItem {
  return { memoryId, content: "c", claim, confidence, timestamp };
}

function lookupFrom(table: Record<string, MemoryAxisRecord>): AxisLookup {
  return (id) => table[id] ?? null;
}

describe("conflict resolution golden set (beta.3 §5)", () => {
  // G1 — TEMPORAL_PRECEDENCE basic order
  it("G1: TEMPORAL_PRECEDENCE picks the later validFrom and names both axes in basis", () => {
    const decision = resolveConflict([
      cand({ memoryId: "mem-early", validFrom: T10 }),
      cand({ memoryId: "mem-late", validFrom: T11 }),
    ]);
    expect(decision.winnerId).toBe("mem-late");
    expect(decision.loserIds).toEqual(["mem-early"]);
    expect(decision.strategy).toBe("TEMPORAL_PRECEDENCE");
    expect(decision.tieBreak).toBeNull();
    expect(decision.basis).toContain(T11);
    expect(decision.basis).toContain(T10);
    expect(decision.basis).toContain(`validFrom ${T11} > ${T10}`);
    expect(decision.compared.map((a) => a.memoryId)).toEqual(["mem-late", "mem-early"]);
  });

  // G2 — same validFrom, recordedAt decides (correction wins)
  it("G2: equal validFrom → later recordedAt wins with tieBreak recordedAt disclosed", () => {
    const decision = resolveConflict([
      cand({ memoryId: "mem-old", validFrom: T10, recordedAt: R10_05 }),
      cand({ memoryId: "mem-fix", validFrom: T10, recordedAt: R10_07 }),
    ]);
    expect(decision.winnerId).toBe("mem-fix");
    expect(decision.tieBreak).toBe("recordedAt");
    expect(decision.basis).toContain("tieBreak: recordedAt");
    // legacy no-stamp candidate loses to a stamped one at equal validFrom
    const mixed = resolveConflict([
      cand({ memoryId: "mem-legacy", validFrom: T10, recordedAt: null }),
      cand({ memoryId: "mem-fix", validFrom: T10, recordedAt: R10_07 }),
    ]);
    expect(mixed.winnerId).toBe("mem-fix");
    expect(mixed.tieBreak).toBe("recordedAt");
  });

  // G3 — true tie → memoryId full-order fallback, stable across runs
  it("G3: equal validFrom and recordedAt → memoryId fallback, same result every run", () => {
    const input = () => [
      cand({ memoryId: "mem-b", validFrom: T10, recordedAt: R10_05 }),
      cand({ memoryId: "mem-a", validFrom: T10, recordedAt: R10_05 }),
    ];
    const first = resolveConflict(input());
    const second = resolveConflict(input());
    expect(first.winnerId).toBe("mem-a");
    expect(first.tieBreak).toBe("memoryId");
    expect(first.basis).toContain("tieBreak: memoryId");
    expect(first).toEqual(second);
  });

  // G4 — legacy + beta.2 stamped mix: enrich backfills, group stays comparable
  it("G4: enrich backfills legacy validFrom from created_at; stamped candidate wins on axis", () => {
    const items = [
      item("legacy-1", 1735689600000, "theme: dark", 0.6),
      item("beta2-2", 1735776000000, "theme: light", 0.9),
    ];
    const lookup = lookupFrom({
      "beta2-2": {
        metadata: {
          _clawmem_recorded_at: T11,
          _clawmem_valid_from: T11,
        },
        provenance: { source: "agent" },
      },
      "legacy-1": {
        createdAt: "2025-01-01T00:00:00.000Z",
        provenance: { source: "user" },
      },
    });
    const candidates = enrichConflictGroup(items, lookup);
    expect(candidates.find((c) => c.memoryId === "legacy-1")?.validFrom).toBe("2025-01-01T00:00:00.000Z");
    expect(candidates.find((c) => c.memoryId === "beta2-2")?.validFrom).toBe(T11);
    expect(candidates.every((c) => c.validFrom !== null)).toBe(true);
    const decision = resolveConflict(candidates);
    expect(decision.winnerId).toBe("beta2-2");
    expect(decision.basis).not.toContain("degraded-to-wallclock");
  });

  // G5 — SOURCE_AUTHORITY: user beats agent; same grade falls back to TEMPORAL
  it("G5: SOURCE_AUTHORITY ranks user > agent > derived > unknown, then falls back to TEMPORAL", () => {
    const decision = resolveConflict(
      [
        cand({ memoryId: "mem-agent", validFrom: T11, provenance: { source: "agent" } }),
        cand({ memoryId: "mem-user", validFrom: T10, provenance: { source: "user" } }),
      ],
      "SOURCE_AUTHORITY",
    );
    expect(decision.winnerId).toBe("mem-user");
    expect(decision.basis).toContain("user(3)");
    expect(decision.basis).toContain("agent(2)");

    const sameGrade = resolveConflict(
      [
        cand({ memoryId: "mem-u1", validFrom: T10, provenance: { source: "user" } }),
        cand({ memoryId: "mem-u2", validFrom: T11, provenance: { source: "user" } }),
      ],
      "SOURCE_AUTHORITY",
    );
    expect(sameGrade.winnerId).toBe("mem-u2");
    expect(sameGrade.tieBreak).toBeNull();

    const unmatched = resolveConflict(
      [
        cand({ memoryId: "mem-hook", validFrom: T11, provenance: { source: "webhook" } }),
        cand({ memoryId: "mem-derived", validFrom: T10, provenance: { source: "derived" } }),
      ],
      "SOURCE_AUTHORITY",
    );
    expect(unmatched.winnerId).toBe("mem-derived");
  });

  // G6 — CONFIDENCE_RECENCY: higher confidence wins; equal confidence → validFrom
  it("G6: CONFIDENCE_RECENCY picks 0.9 over 0.8; equal confidence falls back to validFrom", () => {
    const decision = resolveConflict(
      [
        cand({ memoryId: "mem-low", confidence: 0.8, validFrom: T11 }),
        cand({ memoryId: "mem-high", confidence: 0.9, validFrom: T10 }),
      ],
      "CONFIDENCE_RECENCY",
    );
    expect(decision.winnerId).toBe("mem-high");
    expect(decision.basis).toContain("confidence 0.9 > 0.8");

    const fallback = resolveConflict(
      [
        cand({ memoryId: "mem-x", confidence: 0.9, validFrom: T10 }),
        cand({ memoryId: "mem-y", confidence: 0.9, validFrom: T11 }),
      ],
      "CONFIDENCE_RECENCY",
    );
    expect(fallback.winnerId).toBe("mem-y");
  });

  // G7 — single candidate = no conflict
  it("G7: single candidate wins alone with empty losers", () => {
    const decision = resolveConflict([cand({ memoryId: "mem-solo", validFrom: T11 })]);
    expect(decision.winnerId).toBe("mem-solo");
    expect(decision.loserIds).toEqual([]);
    expect(decision.tieBreak).toBeNull();
    expect(decision.basis).toContain("single candidate, no conflict");
  });

  // G8 — determinism: byte-identical output across runs and input orders
  it("G8: same input thrice and shuffled input produce byte-identical decisions", () => {
    const input = () => [
      cand({ memoryId: "mem-b", validFrom: T10, recordedAt: R10_05, confidence: 0.7 }),
      cand({ memoryId: "mem-a", validFrom: T11, recordedAt: null, confidence: 0.7 }),
      cand({ memoryId: "mem-c", validFrom: T11, recordedAt: R10_07, confidence: 0.4 }),
    ];
    const run1 = JSON.stringify(resolveConflict(input()));
    const run2 = JSON.stringify(resolveConflict(input()));
    const run3 = JSON.stringify(resolveConflict(input()));
    expect(run1).toBe(run2);
    expect(run2).toBe(run3);
    const shuffled = JSON.stringify(
      resolveConflict([input()[2], input()[0], input()[1]]),
    );
    expect(shuffled).toBe(run1);
  });

  // G9 — observe audit row: exact frozen field set (additive-only contract)
  it("G9: buildAuditEntry emits exactly the §4 schema field set with injected id/time", () => {
    const decision = resolveConflict([
      cand({ memoryId: "mem-old", validFrom: T10, recordedAt: R10_05 }),
      cand({ memoryId: "mem-fix", validFrom: T10, recordedAt: R10_07 }),
    ]);
    const entry = buildAuditEntry(
      decision,
      "observe",
      "2026-12-05T12:00:00.000Z",
      "audit-fixed-id",
      { conflictKey: deriveConflictKey(["mem-old", "mem-fix"]), subject: "peter", attribute: "theme" },
    );
    expect(Object.keys(entry).sort()).toEqual(
      [
        "auditId",
        "conflictKey",
        "subject",
        "attribute",
        "strategy",
        "mode",
        "winnerMemoryId",
        "loserMemoryIds",
        "basis",
        "tieBreak",
        "decidedAt",
        "axes",
      ].sort(),
    );
    expect(entry.auditId).toBe("audit-fixed-id");
    expect(entry.decidedAt).toBe("2026-12-05T12:00:00.000Z");
    expect(entry.mode).toBe("observe");
    expect(entry.tieBreak).toBe("recordedAt");
    expect(entry.strategy).toBe("TEMPORAL_PRECEDENCE");
    expect(entry.winnerMemoryId).toBe("mem-fix");
    expect(entry.loserMemoryIds).toEqual(["mem-old"]);
    expect(entry.axes).toEqual([
      { memoryId: "mem-fix", validFrom: T10, validTo: null, confidence: 0.5 },
      { memoryId: "mem-old", validFrom: T10, validTo: null, confidence: 0.5 },
    ]);
    expect(typeof entry.conflictKey).toBe("string");
    expect(entry.conflictKey.length).toBeGreaterThan(0);
  });

  // G10 — invalid strategy must error, never silently fall back
  it("G10: unknown strategy throws instead of falling back", () => {
    const input = [cand({ memoryId: "mem-a" }), cand({ memoryId: "mem-b", validFrom: T11 })];
    expect(() => resolveConflict(input, "KEEP_NEWER" as ResolutionStrategy)).toThrow(/unknown resolution strategy/);
    expect(() => resolveConflict(input, "temporal" as ResolutionStrategy)).toThrow(/unknown resolution strategy/);
  });

  // G11 — sealed candidates (preference.ts sealVersion shape): live wins;
  // all-sealed group → latest validTo wins with disclosure
  it("G11: live candidate beats a later-but-sealed one; all-sealed group picks latest validTo", () => {
    const live = resolveConflict([
      cand({ memoryId: "mem-live", validFrom: T10, validTo: null }),
      cand({ memoryId: "mem-sealed", validFrom: T11, validTo: SEAL_12 }),
    ]);
    expect(live.winnerId).toBe("mem-live");
    expect(live.basis).toContain("live candidate preferred over superseded");

    const allSealed = resolveConflict([
      cand({ memoryId: "mem-old", validFrom: T10, validTo: SEAL_13 }),
      cand({ memoryId: "mem-new", validFrom: T11, validTo: SEAL_12 }),
    ]);
    expect(allSealed.winnerId).toBe("mem-old");
    expect(allSealed.basis).toContain("all-superseded");
    expect(allSealed.basis).toContain(SEAL_13);
  });

  // G12 — CONFIDENCE_RECENCY total tie falls back to memoryId
  it("G12: CONFIDENCE_RECENCY full tie → memoryId fallback disclosed", () => {
    const decision = resolveConflict(
      [
        cand({ memoryId: "mem-y", confidence: 0.9, validFrom: T10 }),
        cand({ memoryId: "mem-x", confidence: 0.9, validFrom: T10 }),
      ],
      "CONFIDENCE_RECENCY",
    );
    expect(decision.winnerId).toBe("mem-x");
    expect(decision.tieBreak).toBe("memoryId");
    expect(decision.basis).toContain("tieBreak: memoryId");
  });

  // G13 — epoch ms ↔ ISO conversion locked (UTC, ms precision, no offset)
  it("G13: epochMsToIso is UTC Z with millisecond precision; enrich falls back to it", () => {
    expect(epochMsToIso(0)).toBe("1970-01-01T00:00:00.000Z");
    expect(epochMsToIso(1735689600000)).toBe("2025-01-01T00:00:00.000Z");
    expect(epochMsToIso(1735689600123)).toBe("2025-01-01T00:00:00.123Z");
    const candidates = enrichConflictGroup([item("mem-raw", 1735689600123)], () => null);
    expect(candidates[0].validFrom).toBe("2025-01-01T00:00:00.123Z");
  });

  // G14 — zero-candidate group: no decision, no audit entry
  it("G14: empty group refuses to decide (callers cannot audit a phantom)", () => {
    expect(() => resolveConflict([], "TEMPORAL_PRECEDENCE")).toThrow(/empty candidate group/);
    expect(enrichConflictGroup([], () => null)).toEqual([]);
  });

  // V-2 — purely legacy group must disclose the wall-clock degradation
  it("V-2: pure legacy group discloses degraded-to-wallclock in basis", () => {
    const decision = resolveConflict([
      cand({ memoryId: "mem-l1", validFrom: "2025-01-01T00:00:00.000Z", recordedAt: null }),
      cand({ memoryId: "mem-l2", validFrom: "2025-06-01T00:00:00.000Z", recordedAt: null }),
    ]);
    expect(decision.basis).toContain("degraded-to-wallclock (legacy records lack eventTime)");
    // a stamped group must NOT carry the degradation mark
    const stamped = resolveConflict([
      cand({ memoryId: "mem-l1", validFrom: T10, recordedAt: R10_05 }),
      cand({ memoryId: "mem-l2", validFrom: T11, recordedAt: R10_07 }),
    ]);
    expect(stamped.basis).not.toContain("degraded-to-wallclock");
  });

  // V-1 — conflictKey derives from sorted member ids deterministically
  it("V-1: deriveConflictKey is deterministic, order-independent, 12-hex prefix (C-1)", () => {
    const k1 = deriveConflictKey(["mem-b", "mem-a"]);
    const k2 = deriveConflictKey(["mem-a", "mem-b"]);
    expect(k1).toBe(k2);
    expect(deriveConflictKey(["mem-a", "mem-b", "mem-c"])).not.toBe(k1);
    expect(k1).toMatch(/^[0-9a-f]{12}$/);
  });
});
