// v8.0.0-rc.1 (T3, audit-read) — scan-based reader tests for
// readConflictAudit. Fixture rule (anti "green-for-wrong-shape"): every JSONL
// line is produced by the real `appendConflictAudit` into a temp workspace;
// torn lines are made by byte-truncating a real file's tail — never by
// hand-writing JSON fixtures. `decidedAt`/`auditId` are injected fixed values
// (the decision core has no clock) so newest→oldest order is assertable.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  appendConflictAudit,
  readConflictAudit,
} from "../../src/storage/conflict-audit.js";
import {
  buildAuditEntry,
  type ResolutionDecision,
  type ConflictAuditEntry,
} from "../../src/storage/conflict-resolution.js";

function fixtureDecision(winnerId: string): ResolutionDecision {
  return {
    winnerId,
    loserIds: [],
    strategy: "TEMPORAL_PRECEDENCE",
    basis: "fixture basis",
    tieBreak: null,
    compared: [
      { memoryId: winnerId, validFrom: "2026-12-06T00:00:00.000Z", validTo: null, confidence: 0.5 },
    ],
  };
}

function fixtureEntry(conflictKey: string, winner: string, decidedAt: string, auditId: string): ConflictAuditEntry {
  return buildAuditEntry(fixtureDecision(winner), "observe", decidedAt, auditId, {
    conflictKey,
    subject: "paul",
    attribute: "lives_in",
  });
}

describe("readConflictAudit (scan-based audit reader, rc.1 §7)", () => {
  let ws: string;
  let conflictsDir: string;

  beforeEach(() => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-audit-read-"));
    conflictsDir = path.join(ws, "memory", "conflicts");
  });

  afterEach(() => {
    fs.rmSync(ws, { recursive: true, force: true });
  });

  /** Append real entries via the real writer, then rename the day file to a
   *  fixed name — fixtures never depend on the wall-clock date, and every
   *  line still originates from `appendConflictAudit`. */
  function appendAndSeed(entries: ConflictAuditEntry[], renameTo: string): void {
    const { auditFile } = appendConflictAudit(entries, ws);
    fs.renameSync(auditFile, path.join(conflictsDir, renameTo));
  }

  function seedThreeFiles(): void {
    appendAndSeed([fixtureEntry("k-one", "mem-old", "2026-12-01T10:00:00.000Z", "audit-id-01")], "audit-20261201.jsonl");
    appendAndSeed([fixtureEntry("k-two", "mem-mid", "2026-12-02T11:00:00.000Z", "audit-id-02")], "audit-20261202.jsonl");
    // Two entries in the same (last) file: the second line is the newest.
    appendAndSeed(
      [
        fixtureEntry("k-one", "mem-a", "2026-12-06T12:00:00.000Z", "audit-id-03"),
        fixtureEntry("k-two", "mem-b", "2026-12-06T13:00:00.000Z", "audit-id-04"),
      ],
      "audit-20261206.jsonl",
    );
  }

  it("A1: cross-file newest→oldest order, filesScanned, exact conflictKey, from/to closed interval, limit cut", () => {
    seedThreeFiles();

    const all = readConflictAudit(ws);
    expect(all.filesScanned).toBe(3);
    expect(all.tornLines).toBe(0);
    expect(all.entries.map((e) => e.auditId)).toEqual([
      "audit-id-04",
      "audit-id-03",
      "audit-id-02",
      "audit-id-01",
    ]);

    const byKey = readConflictAudit(ws, { conflictKey: "k-one" });
    expect(byKey.entries.map((e) => e.auditId)).toEqual(["audit-id-03", "audit-id-01"]);
    expect(byKey.filesScanned).toBe(3);

    const ranged = readConflictAudit(ws, { from: "2026-12-02T11:00:00.000Z", to: "2026-12-06T12:00:00.000Z" });
    expect(ranged.entries.map((e) => e.auditId)).toEqual(["audit-id-03", "audit-id-02"]);

    const limited = readConflictAudit(ws, { limit: 2 });
    expect(limited.entries.map((e) => e.auditId)).toEqual(["audit-id-04", "audit-id-03"]);
    expect(limited.filesScanned).toBe(3);
  });

  it("A2: torn tail line is skipped and counted; intact entries of the same file and other files all survive", () => {
    seedThreeFiles();
    const files = fs.readdirSync(conflictsDir).sort();
    const lastFile = path.join(conflictsDir, files[files.length - 1]);
    const raw = fs.readFileSync(lastFile, "utf-8");
    // Byte-truncate the tail mid-line so the last entry no longer parses.
    fs.writeFileSync(lastFile, raw.slice(0, raw.length - 15), "utf-8");

    const res = readConflictAudit(ws);
    expect(res.tornLines).toBe(1);
    expect(res.filesScanned).toBe(3);
    expect(res.entries.map((e) => e.auditId)).toEqual(["audit-id-03", "audit-id-02", "audit-id-01"]);
  });

  it("A3: missing and empty audit directories yield the zero result without throwing and without creating the directory", () => {
    const missing = readConflictAudit(ws);
    expect(missing).toEqual({ entries: [], filesScanned: 0, tornLines: 0 });
    expect(fs.existsSync(conflictsDir)).toBe(false);

    fs.mkdirSync(conflictsDir, { recursive: true });
    const empty = readConflictAudit(ws);
    expect(empty).toEqual({ entries: [], filesScanned: 0, tornLines: 0 });
  });

  it("A4: reads are side-effect free — audit bytes and directory listing identical before/after", () => {
    seedThreeFiles();
    const snapshot = () => {
      const names = fs.readdirSync(conflictsDir).sort();
      return names.map((name) => ({
        name,
        bytes: fs.readFileSync(path.join(conflictsDir, name)),
      }));
    };
    const treeBefore = fs.readdirSync(ws, { recursive: true }).sort();
    const before = snapshot();
    readConflictAudit(ws);
    readConflictAudit(ws, { conflictKey: "k-one", from: "2026-12-01T00:00:00.000Z", limit: 1 });
    const after = snapshot();
    expect(after.map((f) => f.name)).toEqual(before.map((f) => f.name));
    for (let i = 0; i < before.length; i++) {
      expect(Buffer.compare(after[i].bytes, before[i].bytes)).toBe(0);
    }
    expect(fs.readdirSync(ws, { recursive: true }).sort()).toEqual(treeBefore);
  });

  it("A5: deterministic — two reads of the same input are deeply equal", () => {
    seedThreeFiles();
    const opts = { conflictKey: "k-two", from: "2026-12-01T00:00:00.000Z", limit: 5 };
    const first = readConflictAudit(ws, opts);
    const second = readConflictAudit(ws, opts);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first).toEqual(second);
  });
});
