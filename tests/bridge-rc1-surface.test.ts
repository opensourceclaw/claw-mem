// v8.0.0-rc.1 (T4) — bridge-layer tests for facts_query and
// inference_conflict_audit_query. Real handleRequest + real MemoryManager on a
// temp workspace (no mocks), same pattern as bridge-detect-fetch.test.ts.
// Design: rc.1-design.md §3.7 / §7; Vision Q3 (read-only bridge surface, no
// new store API) and Q6 (scan-based audit read).

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { handleRequest } from "../src/bridge.js";
import { MemoryManager, resetMemoryManager } from "../src/memory_manager.js";
import {
  appendConflictAudit,
} from "../src/storage/conflict-audit.js";
import {
  buildAuditEntry,
  type ResolutionDecision,
  type ConflictAuditEntry,
} from "../src/storage/conflict-resolution.js";

function fixtureDecision(winnerId: string): ResolutionDecision {
  return {
    winnerId,
    loserIds: [],
    strategy: "TEMPORAL_PRECEDENCE",
    basis: "bridge fixture basis",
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

describe("rc.1 bridge surface (real manager)", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-bridge-rc1-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  async function call(method: string, params: Record<string, unknown> = {}, id = 1) {
    return handleRequest({ jsonrpc: "2.0", method, params, id }, manager);
  }

  it("1: write → facts_query round trip (matched, factId shape)", async () => {
    expect(
      manager.store("paul lives in shanghai", "episodic", [], {}, {
        facts: [{ subject: "paul", predicate: "lives_in", object: "shanghai" }],
      }),
    ).toBe(true);

    const res = await call("facts_query", { subject: "paul" });
    expect(res.error).toBeUndefined();
    const payload = res.result as Record<string, any>;
    expect(payload.ok).toBe(true);
    expect(payload.matched).toBe(1);
    expect(payload.scanned).toBe(1);
    expect(payload.facts).toHaveLength(1);
    expect(payload.facts[0].factId).toMatch(/^[0-9a-f]{12}$/);
    expect(payload.facts[0]).toMatchObject({
      subject: "paul",
      predicate: "lives_in",
      object: "shanghai",
    });
  });

  it("2: empty guard is a business result, not a JSON-RPC error", async () => {
    const res = await call("facts_query", {});
    expect(res.error).toBeUndefined();
    const payload = res.result as Record<string, any>;
    expect(payload.ok).toBe(false);
    expect(payload.ruleId).toBe("f-query-empty");
    expect(typeof payload.reason).toBe("string");
  });

  it("3: exact matching is case-sensitive", async () => {
    expect(
      manager.store("paul lives in shanghai", "episodic", [], {}, {
        facts: [{ subject: "paul", predicate: "lives_in", object: "shanghai" }],
      }),
    ).toBe(true);

    const res = await call("facts_query", { subject: "Paul" });
    expect(res.error).toBeUndefined();
    const payload = res.result as Record<string, any>;
    expect(payload.ok).toBe(true);
    expect(payload.matched).toBe(0);
  });

  it("4: asOfValid passes through — outside the fact window 0 rows, inside 1 row", async () => {
    expect(
      manager.store("paul lived in shanghai", "episodic", [], {}, {
        facts: [{
          subject: "paul",
          predicate: "lives_in",
          object: "shanghai",
          valid_from: "2020-01-01",
          valid_to: "2021-01-01",
        }],
      }),
    ).toBe(true);

    const outside = await call("facts_query", { subject: "paul", asOfValid: "2019-01-01" });
    const outsidePayload = outside.result as Record<string, any>;
    expect(outside.error).toBeUndefined();
    expect(outsidePayload.ok).toBe(true);
    expect(outsidePayload.matched).toBe(0);

    const inside = await call("facts_query", { subject: "paul", asOfValid: "2020-06-01" });
    const insidePayload = inside.result as Record<string, any>;
    expect(inside.error).toBeUndefined();
    expect(insidePayload.ok).toBe(true);
    expect(insidePayload.matched).toBe(1);
  });

  it("5: inference_conflict_audit_query reads real audit entries by conflictKey", async () => {
    appendConflictAudit(
      [
        fixtureEntry("k-a", "mem-1", "2026-12-06T10:00:00.000Z", "audit-id-aa"),
        fixtureEntry("k-b", "mem-2", "2026-12-06T11:00:00.000Z", "audit-id-bb"),
      ],
      tmpDir,
    );

    const res = await call("inference_conflict_audit_query", { conflictKey: "k-a" });
    expect(res.error).toBeUndefined();
    const payload = res.result as Record<string, any>;
    expect(payload.entries).toHaveLength(1);
    expect(payload.entries[0].conflictKey).toBe("k-a");
    expect(payload.entries[0].auditId).toBe("audit-id-aa");
    expect(payload.filesScanned).toBe(1);
    expect(payload.tornLines).toBe(0);
  });

  it("6: missing audit directory returns the zero result without throwing", async () => {
    const res = await call("inference_conflict_audit_query", {});
    expect(res.error).toBeUndefined();
    expect(res.result).toEqual({ entries: [], filesScanned: 0, tornLines: 0 });
    expect(fs.existsSync(path.join(tmpDir, "memory", "conflicts"))).toBe(false);
  });
});
