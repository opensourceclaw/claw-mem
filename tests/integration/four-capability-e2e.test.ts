// v8.0.0-rc.2 (V8 plan 1.5, design §2.1) — end-to-end four-capability chain:
// strategy storage × bi-temporal queries × observe conflict resolution ×
// facts/evidence. Follows the §2.1 ①–⑦ chain verbatim, plus the frozen
// negative assertion "the detector does not consume facts[]" (the rc.3
// red/green baseline).
//
// Incident guard (design §1.4): the manager is ALWAYS constructed with the
// object signature + autoDetect:false + an explicit mkdtemp workspace, and
// the resolved workspace is re-asserted to live under os.tmpdir() before any
// write. Never pass a bare string — that is how the 1200-fact production
// write-through happened on 2026-12-07.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { handleRequest } from "../../src/bridge.js";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";
import type { MemoryEvidence, MemoryFact } from "../../src/types.js";

// Fixed effective-time axis. All writes carry an explicit eventTime so the
// decision basis strings are clock-free; only recorded_at / decidedAt /
// auditId are time-derived (the ⑥ mask set). NOTE: the write gate's
// EVENT_TIME_RE accepts "YYYY-MM-DDTHH:MM:SS.mmm" but NOT a trailing "Z".
const T0 = "2026-11-01T00:00:00.000"; // before any record: knownAt(T0) sees nothing
const T1 = "2026-12-01T10:00:00.000"; // A's effective window start
const T2 = "2026-12-02T10:00:00.000"; // B supersedes A at T2 (A sealed valid_to=T2)
const T3 = "2026-12-03T10:00:00.000"; // C enters at T3

// Evidence sourceRefs must resolve (ADR-007 V-ref gate): a bare id without
// path separators resolves as a transcript session id, so the fixtures write
// a real transcript session named "session-a" into the workspace.
const TRANSCRIPT_SESSION = "session-a";

function evidenceFor(text: string): MemoryEvidence[] {
  return [{ span: text, sourceRefs: [TRANSCRIPT_SESSION] }];
}

function factsFor(city: string): MemoryFact[] {
  return [{ subject: "peter", predicate: "lives_in", object: city, evidence: 0 }];
}

interface BuiltRecord {
  id: string;
  text: string;
}

/** Write one prose lives_in record (optionally carrying facts[]). */
function writeLivesIn(
  manager: MemoryManager,
  opts: { city: string; eventTime: string; validTo?: string; withFacts: boolean },
): BuiltRecord {
  const text = `Peter lives in ${opts.city}`;
  const metadata: Record<string, unknown> = {};
  // Sealing via the reserved axis key is honoured by isValidAt on read; the
  // generic store only overwrites _clawmem_valid_from, never valid_to.
  if (opts.validTo) metadata._clawmem_valid_to = opts.validTo;
  const extras: Record<string, unknown> = { eventTime: opts.eventTime };
  if (opts.withFacts) {
    extras.evidence = evidenceFor(text);
    extras.facts = factsFor(opts.city);
  }
  const ok = manager.store(text, "episodic", ["person:peter"], metadata, extras as any);
  expect(ok).toBe(true);
  const rec = (manager.episodic.getAll() as Array<Record<string, unknown>>).find(
    (r) => String(r.content ?? "") === text,
  );
  expect(rec).toBeDefined();
  return { id: String(rec!.id), text };
}

/** Fresh sealed manager; returns the manager plus A/B ids (B supersedes A). */
function buildFixture(withFacts: boolean): {
  manager: MemoryManager;
  tmpDir: string;
  a: BuiltRecord;
  b: BuiltRecord;
} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-rc2-e2e-"));
  // Guard (design §1.4): the workspace must stay inside the system tmpdir.
  expect(tmpDir.startsWith(os.tmpdir() + path.sep)).toBe(true);
  fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
  resetMemoryManager();
  const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  // Second guard: the resolved workspace must equal the tmpdir we created.
  expect(manager.workspace).toBe(tmpDir);
  // Real transcript session so evidence.sourceRefs resolve (⑦ back-reference).
  manager.startTranscriptSession(TRANSCRIPT_SESSION, "cli");
  manager.appendTranscriptMessage({
    role: "user",
    content: `${T1} Peter lives in Beijing; corrected later: Peter lives in Shanghai.`,
    timestamp: T1,
  });
  manager.endTranscriptSession();
  const a = writeLivesIn(manager, {
    city: "Beijing",
    eventTime: T1,
    validTo: T2,
    withFacts,
  });
  const b = writeLivesIn(manager, { city: "Shanghai", eventTime: T2, withFacts });
  return { manager, tmpDir, a, b };
}

/** Strip clock-derived / instance-derived fields before byte comparison. */
function maskUnstable(value: unknown): string {
  return JSON.stringify(value, (key, v) => {
    if (key === "timestamp" || key === "decidedAt" || key === "auditId") return "<masked>";
    if (key === "id" && typeof v === "string") return "<masked>";
    if (key === "winnerId" && typeof v === "string") return "<masked>";
    if (
      (key === "memoryId" ||
        key === "winnerMemoryId" ||
        key === "conflictKey" ||
        key === "preferredMemoryId") &&
      typeof v === "string"
    ) {
      return "<masked>";
    }
    if (key === "loserMemoryIds" && Array.isArray(v)) return v.map(() => "<masked>");
    if (key === "loserIds" && Array.isArray(v)) return v.map(() => "<masked>");
    return v;
  });
}

async function detectViaBridge(manager: MemoryManager): Promise<Record<string, unknown>> {
  const res = await handleRequest(
    { jsonrpc: "2.0", method: "inference_detect_contradictions", params: {}, id: 1 },
    manager,
  );
  expect(res.error).toBeUndefined();
  return res.result as Record<string, unknown>;
}

async function resolveViaBridge(
  manager: MemoryManager,
  memoryIds: string[],
  reqId: number,
): Promise<Record<string, unknown>> {
  const res = await handleRequest(
    {
      jsonrpc: "2.0",
      method: "inference_resolve_conflicts",
      params: { memoryIds },
      id: reqId,
    },
    manager,
  );
  expect(res.error).toBeUndefined();
  return res.result as Record<string, unknown>;
}

describe("four-capability e2e chain (rc.2 design §2.1)", () => {
  let ctx: ReturnType<typeof buildFixture>;

  beforeAll(() => {
    ctx = buildFixture(true);
  });

  afterAll(() => {
    fs.rmSync(ctx.tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  // ① Current-effective query: only B. A carries valid_to=T2, so it is
  // expired at now; B (valid_from=T2, open end) is the live value.
  it("① queryCurrent returns B and not the superseded A", () => {
    const current = ctx.manager.queryCurrent();
    expect(current).not.toBeNull();
    const texts = current!.map((v) => v.text);
    expect(texts).toContain("Peter lives in Shanghai");
    expect(texts).not.toContain("Peter lives in Beijing");
  });

  // ② As-of(T1): the immutable history still answers with A. B's window
  // starts at T2 > T1, so B must not appear.
  it("② queryAsOf(T1) returns A (correction must not erase history)", () => {
    const atT1 = ctx.manager.queryAsOf(T1);
    expect(atT1).not.toBeNull();
    const texts = atT1!.map((v) => v.text);
    expect(texts).toContain("Peter lives in Beijing");
    expect(texts).not.toContain("Peter lives in Shanghai");
  });

  // ③ As-of(T1, knownAt=T0): T0 precedes every recorded_at, so the
  // transaction axis excludes everything → null (Vision V-2: null, not []).
  it("③ queryAsOf(T1, knownAt=T0) returns null (nothing recorded yet)", () => {
    expect(ctx.manager.queryAsOf(T1, T0)).toBeNull();
  });

  it("③b queryFacts honours asOf windows on the fact envelope", () => {
    // Both facts are currently valid (A's fact window [T1,T2) is fact-owned,
    // B's fact inherits the record window [T2,∞)).
    const now = ctx.manager.queryFacts({ subject: "peter", predicate: "lives_in" });
    expect(now.ok).toBe(true);
    if (!now.ok) return;
    expect(now.facts.map((f) => f.object).sort()).toEqual(["Beijing", "Shanghai"]);
  });

  // ④–⑤ Contradiction via the existing observe path, then audit.
  describe("④⑤ observe detection → audit entry", () => {
    let c: BuiltRecord;
    let audit: Record<string, unknown>;

    beforeAll(async () => {
      c = writeLivesIn(ctx.manager, { city: "Chengdu", eventTime: T3, withFacts: true });
      // Negative precondition for the §2.1 negative assertion later: the C
      // write DID carry facts[].
      const fetched = ctx.manager.getMemoryById(c.id);
      expect(fetched?.facts).toHaveLength(1);
      await resolveViaBridge(ctx.manager, [c.id, ctx.b.id], 4).then((res) => {
        audit = res;
      });
    });

    it("④ detect surfaces the B↔C prose contradiction (same predicate, different object)", async () => {
      const report = await detectViaBridge(ctx.manager);
      const contradictions = report.contradictions as Array<Record<string, unknown>>;
      expect(contradictions.length).toBeGreaterThan(0);
      const livesIn = contradictions.find(
        (r) => String(r.description).includes("'Peter'") && String(r.description).includes("lives_in"),
      );
      expect(livesIn).toBeDefined();
    });

    it("⑤ one decision + one audit entry with the frozen field set and winner/loser/basis/strategy", () => {
      const decisions = audit.decisions as Array<Record<string, unknown>>;
      const entries = audit.auditEntries as Array<Record<string, unknown>>;
      expect(decisions).toHaveLength(1);
      expect(entries).toHaveLength(1);
      const entry = entries[0];
      expect(Object.keys(entry).sort()).toEqual(
        [
          "auditId",
          "axes",
          "attribute",
          "basis",
          "conflictKey",
          "decidedAt",
          "loserMemoryIds",
          "mode",
          "strategy",
          "subject",
          "tieBreak",
          "winnerMemoryId",
        ].sort(),
      );
      expect(entry.mode).toBe("observe");
      // TEMPORAL_PRECEDENCE is the rule identity carrier (no separate ruleId
      // field exists in the frozen audit schema).
      expect(entry.strategy).toBe("TEMPORAL_PRECEDENCE");
      expect(entry.subject).toBe("Peter");
      expect(entry.attribute).toBe("lives_in");
      // C (valid_from=T3) wins over B (valid_from=T2) on the strategy key.
      expect(entry.winnerMemoryId).toBe(c.id);
      expect(entry.loserMemoryIds).toEqual([ctx.b.id]);
      expect(typeof entry.basis).toBe("string");
      expect(String(entry.basis).length).toBeGreaterThan(0);
      // The audit JSONL sidecar persists the same entry.
      expect(audit.auditFile).toContain(path.join("memory", "conflicts", "audit-"));
      const lines = fs
        .readFileSync(String(audit.auditFile), "utf-8")
        .split("\n")
        .filter(Boolean);
      expect(lines.length).toBe(1);
      expect(JSON.parse(lines[0])).toEqual(entry);
    });

    // ⑥ Decision reproducibility: same state, second invocation → the
    // decision-visible fields are byte-identical; only the time-derived
    // fields (decidedAt / auditId) move (mask rule of design §2.1 / V-7,
    // following the conflict-resolution-golden precedent).
    it("⑥ second resolve reproduces the decision modulo masked time-derived fields", async () => {
      const first = audit;
      const second = await resolveViaBridge(ctx.manager, [c.id, ctx.b.id], 6);
      expect(maskUnstable(first.decisions)).toBe(maskUnstable(second.decisions));
      expect(maskUnstable(first.auditEntries)).toBe(maskUnstable(second.auditEntries));
    });

    // ⑦ Evidence back-reference via existing APIs only: the fact row points
    // at the record's evidence[] index, whose span resolves to the B text
    // and the transcript sourceRef.
    it("⑦ B's facts[] row resolves back to the transcript span via queryFacts + getMemoryById", () => {
      const q = ctx.manager.queryFacts({ subject: "peter", predicate: "lives_in", object: "Shanghai" });
      expect(q.ok).toBe(true);
      if (!q.ok) return;
      const row = q.facts.find((f) => f.memoryId === ctx.b.id);
      expect(row).toBeDefined();
      expect(row!.evidence).toBe(0);
      const rec = ctx.manager.getMemoryById(ctx.b.id);
      expect(rec).not.toBeNull();
      const evidence = rec!.evidence ?? [];
      expect(evidence).toHaveLength(1);
      expect(rec!.text.includes(evidence[0].span)).toBe(true);
      expect(evidence[0].sourceRefs).toContain(TRANSCRIPT_SESSION);
      // The ref resolves to a real transcript in this workspace.
      expect(ctx.manager.searchTranscripts("Shanghai")).not.toHaveLength(0);
    });
  });
});

// v8.0.1 A3: the former rc.2 negative assertion ("detector ignores facts[]")
// is superseded — the detector now consumes facts[] alongside prose. The
// facts fixture adds one structured B↔C report while the prose report and its
// deduped conflict-audit entry stay identical to the no-facts baseline.
describe("facts-aware detector (v8.0.1 A3; supersedes the rc.2 negative assertion)", () => {
  it("with facts[] adds a facts-derived report while prose detection and audit stay intact", async () => {
    const withFacts = buildFixture(true);
    const withoutFacts = buildFixture(false);
    try {
      const cWith = writeLivesIn(withFacts.manager, { city: "Chengdu", eventTime: T3, withFacts: true });
      const cWithout = writeLivesIn(withoutFacts.manager, { city: "Chengdu", eventTime: T3, withFacts: false });

      const reportWith = await detectViaBridge(withFacts.manager);
      const reportWithout = await detectViaBridge(withoutFacts.manager);
      expect(reportWithout.count).toBe(1); // prose-only baseline
      expect(reportWith.count).toBe(2); // + structured facts report (B↔C, overlapping windows)

      const proseWithout = (reportWithout.contradictions as Array<Record<string, unknown>>).find(
        (r) => String(r.description).includes("'Peter'") && String(r.description).includes("lives_in"),
      );
      const proseWith = (reportWith.contradictions as Array<Record<string, unknown>>).find(
        (r) => String(r.description).includes("'Peter'") && String(r.description).includes("lives_in"),
      );
      expect(proseWith).toBeDefined();
      expect(maskUnstable(proseWithout)).toBe(maskUnstable(proseWith));

      const factsReport = (reportWith.contradictions as Array<Record<string, unknown>>).find(
        (r) => String(r.description).includes("'peter'") && String(r.description).includes("lives_in"),
      );
      expect(factsReport).toBeDefined();
      const claims = (factsReport!.conflicts as Array<Record<string, unknown>>)
        .map((c) => String(c.claim))
        .sort();
      expect(claims).toEqual(["lives_in: Chengdu", "lives_in: Shanghai"]);

      const auditWith = await resolveViaBridge(withFacts.manager, [cWith.id, withFacts.b.id], 2);
      const auditWithout = await resolveViaBridge(
        withoutFacts.manager,
        [cWithout.id, withoutFacts.b.id],
        3,
      );
      // Duplicate prose/fact groups over the same member set collapse to one
      // member-derived conflictKey entry.
      expect(auditWith.auditEntries).toHaveLength(1);
      expect(maskUnstable(auditWith.decisions)).toBe(maskUnstable(auditWithout.decisions));
      expect(maskUnstable(auditWith.auditEntries)).toBe(maskUnstable(auditWithout.auditEntries));
    } finally {
      fs.rmSync(withFacts.tmpDir, { recursive: true, force: true });
      fs.rmSync(withoutFacts.tmpDir, { recursive: true, force: true });
      resetMemoryManager();
    }
  });

  it("a single record carrying facts cannot form a conflict pair", async () => {
    // One record whose fact object disagrees with its own prose (Shanghai vs
    // Chengdu) is not a cross-record contradiction; the fact is stored intact.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-rc2-e2e-neg-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    manager.startTranscriptSession(TRANSCRIPT_SESSION, "cli");
    manager.appendTranscriptMessage({
      role: "user",
      content: `Peter lives in Chengdu.`,
      timestamp: T3,
    });
    manager.endTranscriptSession();
    try {
      const text = "Peter lives in Chengdu";
      const ok = manager.store(text, "episodic", ["person:peter"], {}, {
        eventTime: T3,
        evidence: evidenceFor(text),
        facts: [{ subject: "peter", predicate: "lives_in", object: "Shanghai", evidence: 0 }],
      } as any);
      expect(ok).toBe(true);
      const report = await detectViaBridge(manager);
      // Only the C record exists → nothing conflicts within this workspace.
      expect(report.count).toBe(0);
      const fetched = manager.getMemoryById(
        String((manager.episodic.getAll() as Array<Record<string, unknown>>)[0].id),
      );
      expect(fetched?.facts?.[0]?.object).toBe("Shanghai");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      resetMemoryManager();
    }
  });
});
