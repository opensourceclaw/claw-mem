// v8.0.1 A3 (R-3) — live coverage chain:
// bridge store (facts pass the V-ref write gate) -> queryFacts / facts_query
// -> inference_detect_contradictions consumes facts -> conflict-audit schema.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { handleRequest } from "../../src/bridge.js";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

const AUDIT_FIELDS = [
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
].sort();

describe("A3 R-3: live facts coverage chain", () => {
  let tmpDir: string;
  let manager: MemoryManager;
  let ids: string[];

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-a3-live-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });

    ids = [];
    for (const [content, object] of [
      ["alpha fact carrier", "Shanghai"],
      ["beta fact carrier", "Beijing"],
    ] as const) {
      // A real workspace file makes the V-ref sourceRef resolvable.
      fs.writeFileSync(path.join(tmpDir, `${content}.md`), content, "utf-8");
      const res = await handleRequest(
        {
          jsonrpc: "2.0",
          method: "store",
          params: {
            content,
            memory_type: "episodic",
            tags: ["person:peter"],
            metadata: {
              eventTime: "2026-01-01",
              evidence: [{ span: content, sourceRefs: [`${content}.md`] }],
              facts: [
                {
                  subject: "peter",
                  predicate: "lives_in",
                  object,
                  evidence: 0,
                },
              ],
            },
          },
          id: ids.length + 1,
        },
        manager,
      );
      expect(res.error).toBeUndefined();
      expect((res.result as Record<string, unknown>).success).toBe(true);
      const rec = (manager.episodic.getAll() as Array<Record<string, unknown>>).find(
        (r) => String(r.content ?? "") === content,
      );
      expect(rec).toBeDefined();
      ids.push(String(rec!.id));
    }
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("store (V-ref gate) -> queryFacts/facts_query -> detect consumes facts", async () => {
    // Bridge store passed the V-ref + V-fact write gates and queryFacts sees both.
    const direct = manager.queryFacts({ subject: "peter", predicate: "lives_in" });
    expect(direct.ok).toBe(true);
    if (direct.ok) {
      expect(direct.facts.map((f) => f.object).sort()).toEqual(["Beijing", "Shanghai"]);
      expect(direct.facts.map((f) => f.memoryId).sort()).toEqual([...ids].sort());
    }

    const qRes = await handleRequest(
      { jsonrpc: "2.0", method: "facts_query", params: { subject: "peter", predicate: "lives_in" }, id: 10 },
      manager,
    );
    expect(qRes.error).toBeUndefined();
    const qPayload = qRes.result as Record<string, any>;
    expect(qPayload.ok).toBe(true);
    expect(qPayload.facts.map((f: any) => f.object).sort()).toEqual(["Beijing", "Shanghai"]);

    const dRes = await handleRequest(
      { jsonrpc: "2.0", method: "inference_detect_contradictions", params: { includeSuggestions: false }, id: 11 },
      manager,
    );
    expect(dRes.error).toBeUndefined();
    const dPayload = dRes.result as Record<string, any>;
    expect(dPayload.count).toBeGreaterThanOrEqual(1);
    const report = dPayload.contradictions.find(
      (r: any) => String(r.description).includes("peter") && String(r.description).includes("lives_in"),
    );
    expect(report).toBeDefined();
    expect(report.conflicts.map((c: any) => String(c.memoryId)).sort()).toEqual([...ids].sort());
    expect(report.conflicts.map((c: any) => String(c.claim)).sort()).toEqual([
      "lives_in: Beijing",
      "lives_in: Shanghai",
    ]);
  });

  it("facts-derived contradictions flow through the frozen conflict-audit schema", async () => {
    const res = await handleRequest(
      {
        jsonrpc: "2.0",
        method: "inference_resolve_conflicts",
        params: { memoryIds: ids },
        id: 20,
      },
      manager,
    );
    expect(res.error).toBeUndefined();
    const payload = res.result as Record<string, any>;
    expect(payload.decisions).toHaveLength(1);
    expect(payload.auditEntries).toHaveLength(1);
    const entry = payload.auditEntries[0];
    expect(Object.keys(entry).sort()).toEqual(AUDIT_FIELDS);
    expect(entry.mode).toBe("observe");
    expect(entry.strategy).toBe("TEMPORAL_PRECEDENCE");
    expect(entry.winnerMemoryId).toBeTruthy();
    expect(entry.loserMemoryIds).toHaveLength(1);
    const lines = fs.readFileSync(payload.auditFile, "utf-8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual(entry);
  });
});
