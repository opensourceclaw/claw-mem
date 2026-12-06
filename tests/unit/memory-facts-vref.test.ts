// v8.0.0-rc.1 (T2, facts-write-read) — manager-layer tests for the facts
// write gate, read decoration and query. Design: rc.1-design.md §3.5-§3.7,
// §4, §8 (F1-F8 / F10 / F11 / F12 / F14). F1-F8 run through the real
// `store()` (not the T1 pure-function duplicates) and assert: store() returns
// false, the shared evidence-rejection sink carries the ruleId, and the
// record never lands. F-ec is the core wiring assertion: evidenceCount must
// actually reach validateFacts.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager, type MemoryStoreExtras } from "../../src/memory_manager.js";
import {
  decodeFactsMetadata,
  encodeFactsMetadata,
  FACTS_META_KEY,
  type MemoryFact,
} from "../../src/storage/facts.js";
import { SemanticStorage } from "../../src/storage/semantic.js";

const fact = (over: Partial<MemoryFact> = {}): MemoryFact => ({
  subject: "paul",
  predicate: "lives_in",
  object: "shanghai",
  ...over,
});

function readGateEvents(workspace: string): Array<Record<string, unknown>> {
  const dir = path.join(workspace, "memory", "evidence-rejections");
  if (!fs.existsSync(dir)) return [];
  const events: Array<Record<string, unknown>> = [];
  for (const name of fs.readdirSync(dir)) {
    const raw = fs.readFileSync(path.join(dir, name), "utf-8");
    for (const line of raw.split("\n")) {
      if (line.trim()) events.push(JSON.parse(line) as Record<string, unknown>);
    }
  }
  return events;
}

function readAllMemoryMarkdown(workspace: string): string {
  const root = path.join(workspace, "memory");
  if (!fs.existsSync(root)) return "";
  let out = "";
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".md")) out += fs.readFileSync(full, "utf-8");
    }
  };
  walk(root);
  return out;
}

describe("facts write gate through the real store() (F1-F8, F-ec)", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-facts-vref-"));
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    fs.writeFileSync(path.join(tmpDir, "raw.md"), "# raw source\n", "utf-8");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  function expectRejected(ruleId: string, extras: MemoryStoreExtras): void {
    const before = manager.listMemories().length;
    expect(manager.store("rule fixture text", "episodic", [], {}, extras)).toBe(false);
    expect(manager.listMemories().length).toBe(before);
    expect(readGateEvents(tmpDir).map((e) => e.ruleId)).toContain(ruleId);
  }

  it("F1: f-fact-malformed — non-array facts never reach storage", () => {
    expectRejected("f-fact-malformed", { facts: {} as unknown as MemoryFact[] });
  });

  it("F2: f-fact-cap — 17 facts rejected, record not stored", () => {
    const facts = Array.from({ length: 17 }, (_, i) => fact({ object: `o${i}` }));
    expectRejected("f-fact-cap", { facts });
  });

  it("F3: f-fact-component-missing — empty subject rejected", () => {
    expectRejected("f-fact-component-missing", { facts: [fact({ subject: "  " })] });
  });

  it("F4: f-fact-predicate-format — uppercase predicate rejected", () => {
    expectRejected("f-fact-predicate-format", { facts: [fact({ predicate: "Lives_in" })] });
  });

  it("F5: f-fact-component-too-long — 129-char subject rejected", () => {
    expectRejected("f-fact-component-too-long", { facts: [fact({ subject: "x".repeat(129) })] });
  });

  it("F6: f-fact-window-malformed — non-ISO window rejected", () => {
    expectRejected("f-fact-window-malformed", { facts: [fact({ valid_from: "not-a-date" })] });
  });

  it("F7: f-fact-evidence-unresolved — fractional index rejected", () => {
    expectRejected("f-fact-evidence-unresolved", {
      facts: [fact({ evidence: 1.5 as unknown as number })],
    });
  });

  it("F8: f-fact-duplicate — identical facts rejected", () => {
    expectRejected("f-fact-duplicate", { facts: [fact(), fact()] });
  });

  it("F-ec: evidenceCount reaches validateFacts — out-of-bounds index rejected, in-bounds accepted", () => {
    const evidence = [{ span: "rule fixture", sourceRefs: ["raw.md"] }];

    expect(
      manager.store("rule fixture text", "episodic", [], {}, {
        evidence,
        facts: [fact({ evidence: 1 })], // only index 0 exists
      }),
    ).toBe(false);
    expect(readGateEvents(tmpDir).map((e) => e.ruleId)).toContain("f-fact-evidence-unresolved");
    expect(manager.listMemories().length).toBe(0);

    expect(
      manager.store("rule fixture text", "episodic", [], {}, {
        evidence,
        facts: [fact({ evidence: 0 })],
      }),
    ).toBe(true);
    const id = manager.listMemories({ layer: "episodic" })[0].id;
    const got = manager.getMemoryById(id);
    expect(got!.facts).toEqual([fact({ evidence: 0 })]);
    expect(got!.evidence).toHaveLength(1);
  });
});

describe("facts read decoration (F10)", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-facts-read-"));
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("F10: no facts → no key on disk, no `facts` key in get (not [])", () => {
    expect(manager.store("plain note", "episodic")).toBe(true);
    expect(readAllMemoryMarkdown(tmpDir)).not.toContain(FACTS_META_KEY);

    const id = manager.listMemories({ layer: "episodic" })[0].id;
    const got = manager.getMemoryById(id)!;
    expect(got).not.toHaveProperty("facts");

    // Round trip with facts present: get returns the decoded array.
    expect(manager.store("fact note", "episodic", [], {}, { facts: [fact()] })).toBe(true);
    const factId = manager
      .listMemories({ layer: "episodic" })
      .find((item) => item.id !== id)!.id;
    expect(manager.getMemoryById(factId)!.facts).toEqual([fact()]);
  });
});

describe("manager-layer as-of and query semantics (F11 / F12)", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-facts-query-"));
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("F11: fact window overrides/inherits; asOfKnown earlier than recorded_at returns nothing", () => {
    const facts: MemoryFact[] = [
      fact({ valid_from: "2020-01-01", valid_to: "2021-01-01" }),
      fact({ object: "beijing" }), // inherits the record axis (eventTime "2026-01")
    ];
    expect(
      manager.store("paul lives in shanghai now in beijing", "episodic", [], {}, {
        eventTime: "2026-01",
        facts,
      }),
    ).toBe(true);

    const all = manager.queryFacts({ subject: "paul" });
    expect(all.ok).toBe(true);
    if (all.ok) expect(all.matched).toBe(2);

    // Own window: 2020-06 inside [2020-01, 2021-01) → only that fact is valid.
    const at2020 = manager.queryFacts({ subject: "paul", asOfValid: "2020-06-01" });
    expect(at2020.ok && at2020.facts.map((r) => r.index)).toEqual([0]);

    // 2021-01-01 is the open (exclusive) upper bound → no longer valid.
    const atBoundary = manager.queryFacts({ subject: "paul", asOfValid: "2021-01-01" });
    expect(atBoundary.ok && atBoundary.matched).toBe(0);

    // Inherited window (record valid_from = 2026-01): only the second fact.
    const at2026 = manager.queryFacts({ subject: "paul", asOfValid: "2026-02-01" });
    expect(at2026.ok && at2026.facts.map((r) => r.index)).toEqual([1]);

    // Transaction axis: recorded after 2000 → not known then.
    const beforeKnown = manager.queryFacts({ subject: "paul", asOfKnown: "2000-01-01T00:00:00.000Z" });
    expect(beforeKnown.ok && beforeKnown.matched).toBe(0);
    const afterKnown = manager.queryFacts({ subject: "paul", asOfKnown: new Date().toISOString() });
    expect(afterKnown.ok && afterKnown.matched).toBe(2);
  });

  it("F12: exact match, empty-guard, limit, matched/scanned, stable order, memory_type", () => {
    expect(
      manager.store("paul note", "episodic", [], {}, {
        facts: [
          fact({ subject: "Paul", predicate: "lives_in", object: "Shanghai" }),
          fact({ subject: "paul", predicate: "lives_in", object: "shanghai" }),
          fact({ subject: "paul", predicate: "works_at", object: "acme" }),
        ],
      }),
    ).toBe(true);
    expect(manager.store("unrelated note", "episodic")).toBe(true);

    const lower = manager.queryFacts({ subject: "paul" });
    expect(lower.ok).toBe(true);
    if (lower.ok) {
      expect(lower.matched).toBe(2); // case-sensitive: "Paul" row does not match
      expect(lower.scanned).toBe(2);
      expect(lower.facts.map((r) => r.index)).toEqual([1, 2]);
      const keys = lower.facts.map((r) => `${r.memoryId}\u0000${String(r.index).padStart(6, "0")}`);
      expect(keys).toEqual([...keys].sort());
      expect(lower.facts[0].factId).toMatch(/^[0-9a-f]{12}$/);
    }

    const upper = manager.queryFacts({ subject: "Paul" });
    expect(upper.ok && upper.matched).toBe(1);

    const limited = manager.queryFacts({ subject: "paul", limit: 1 });
    expect(limited.ok && limited.facts).toHaveLength(1);
    expect(limited.ok && limited.matched).toBe(2); // matched counts pre-truncation

    expect(manager.queryFacts({})).toMatchObject({ ok: false, ruleId: "f-query-empty" });
    expect(manager.queryFacts({ subject: "  " })).toMatchObject({ ok: false, ruleId: "f-query-empty" });

    // memory_type filter uses the logical type (fact strategy records live in
    // the episodic layer but are type "fact").
    expect(
      manager.store("boat fact", "fact", [], {}, {
        facts: [fact({ subject: "paul", predicate: "owns", object: "boat" })],
      }),
    ).toBe(true);
    const byType = manager.queryFacts({ subject: "paul", memory_type: "fact" });
    expect(byType.ok).toBe(true);
    if (byType.ok) {
      expect(byType.matched).toBe(1);
      expect(byType.scanned).toBe(1);
    }
  });
});

describe("facts persistence across rewrite paths (F14)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-facts-rewrite-"));
    resetMemoryManager();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("SemanticStorage update() / updateRecord() keep the facts key byte-identical", () => {
    const storage = new SemanticStorage(tmpDir);
    const facts: MemoryFact[] = [fact({ evidence: undefined })];
    const encoded = encodeFactsMetadata(facts);
    storage.store({
      content: "semantic with facts",
      tags: ["note"],
      timestamp: "2026-12-06T00:00:00.000Z",
      id: "sem-1",
      metadata: { [FACTS_META_KEY]: encoded },
    });

    expect(storage.update("sem-1", "updated content")).toBe(true);
    let entry = storage.getAll().find((e) => e.id === "sem-1")!;
    expect(entry.metadata[FACTS_META_KEY]).toBe(encoded);
    expect(decodeFactsMetadata(entry.metadata[FACTS_META_KEY])).toEqual(facts);

    expect(storage.updateRecord("sem-1", { tags: ["note", "edited"], metadata: { extra: "x" } })).toBe(true);
    entry = storage.getAll().find((e) => e.id === "sem-1")!;
    expect(entry.metadata[FACTS_META_KEY]).toBe(encoded);
    expect(decodeFactsMetadata(entry.metadata[FACTS_META_KEY])).toEqual(facts);
    expect(entry.metadata.extra).toBe("x");
  });

  it("_indexHybridRetriever does not throw and does not touch stored facts", () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    expect(manager.store("hybrid note", "episodic", [], {}, { facts: [fact()] })).toBe(true);
    const id = manager.listMemories({ layer: "episodic" })[0].id;

    expect(manager.hybridRetriever).not.toBeNull(); // lazy init runs the indexer
    expect(() => manager.rebuildHybridIndex()).not.toThrow();
    expect(manager.getMemoryById(id)!.facts).toEqual([fact()]);
  });
});
