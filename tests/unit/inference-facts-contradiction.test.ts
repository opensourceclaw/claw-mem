// v8.0.1 A3 (R-2) — red-arm tests for facts[] consumption in the contradiction
// detector. Written BEFORE the detector change; both tests fail on base
// 1d0fe3ef (the detector reads prose only and misses SPO conflicts).

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { handleRequest } from "../../src/bridge.js";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

async function detect(manager: MemoryManager): Promise<Record<string, any>> {
  const res = await handleRequest(
    { jsonrpc: "2.0", method: "inference_detect_contradictions", params: {}, id: 1 },
    manager,
  );
  expect(res.error).toBeUndefined();
  return res.result as Record<string, any>;
}

describe("A3 R-2: facts-only contradictions", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-a3-facts-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("detects mutually exclusive facts across two records even when the prose has no contradiction", async () => {
    // Text layer deliberately has no lives_in / is / works_as pattern.
    expect(
      manager.store("alpha fact carrier", "episodic", [], {}, {
        eventTime: "2026-01-01",
        facts: [{ subject: "peter", predicate: "lives_in", object: "Shanghai" }],
      } as any),
    ).toBe(true);
    expect(
      manager.store("beta fact carrier", "episodic", [], {}, {
        eventTime: "2026-01-02",
        facts: [{ subject: "peter", predicate: "lives_in", object: "Beijing" }],
      } as any),
    ).toBe(true);

    const payload = await detect(manager);
    expect(payload.count).toBeGreaterThanOrEqual(1);
    const report = payload.contradictions.find(
      (r: any) => String(r.description).includes("peter") && String(r.description).includes("lives_in"),
    );
    expect(report).toBeDefined();
    const claims = report.conflicts.map((c: any) => String(c.claim)).sort();
    expect(claims).toEqual(["lives_in: Beijing", "lives_in: Shanghai"]);
    expect(new Set(report.conflicts.map((c: any) => String(c.memoryId))).size).toBe(2);
  });

  it("requires overlapping valid-time windows and skips superseded records", async () => {
    // Control overlap pair: [Jan 1, Feb 1) ∩ [Jan 15, Mar 1) ≠ ∅ → 1 report.
    manager.store("alpha fact carrier", "episodic", [], {}, {
      facts: [
        {
          subject: "peter",
          predicate: "lives_in",
          object: "Shanghai",
          valid_from: "2026-01-01",
          valid_to: "2026-02-01",
        },
      ],
    } as any);
    manager.store("beta fact carrier", "episodic", [], {}, {
      facts: [
        {
          subject: "peter",
          predicate: "lives_in",
          object: "Beijing",
          valid_from: "2026-01-15",
          valid_to: "2026-03-01",
        },
      ],
    } as any);

    // Non-overlapping pair: [Jan 1, Feb 1) vs [Mar 1, Apr 1) → no report.
    manager.store("gamma fact carrier", "episodic", [], {}, {
      facts: [
        {
          subject: "alice",
          predicate: "lives_in",
          object: "Paris",
          valid_from: "2026-01-01",
          valid_to: "2026-02-01",
        },
      ],
    } as any);
    manager.store("delta fact carrier", "episodic", [], {}, {
      facts: [
        {
          subject: "alice",
          predicate: "lives_in",
          object: "Berlin",
          valid_from: "2026-03-01",
          valid_to: "2026-04-01",
        },
      ],
    } as any);

    // Superseded record: even with an overlapping open window it must not pair.
    manager.store("epsilon fact carrier", "episodic", [], { _clawmem_superseded_at: "2026-01-20" }, {
      eventTime: "2026-01-01",
      facts: [{ subject: "carol", predicate: "lives_in", object: "Rome" }],
    } as any);
    manager.store("zeta fact carrier", "episodic", [], {}, {
      eventTime: "2026-01-01",
      facts: [{ subject: "carol", predicate: "lives_in", object: "Milan" }],
    } as any);

    const payload = await detect(manager);
    expect(payload.count).toBe(1);
    const description = String(payload.contradictions[0].description);
    expect(description).toContain("peter");
    expect(description).toContain("lives_in");
    expect(description).not.toContain("alice");
    expect(description).not.toContain("carol");
  });
});
