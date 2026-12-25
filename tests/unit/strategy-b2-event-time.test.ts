// v8.0.1 B2 — error-pattern-card eventTime channel. The card write path must
// accept an optional eventTime and stamp valid_from = eventTime ?? wall-clock
// (bi-temporal derivation), instead of binding every card to wall-clock time.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";
import type { ErrorPatternCardInput } from "../../src/types.js";

const TA = "2026-12-01T08:00:00.000";
const TMID = "2026-12-02T08:00:00.000";
const TB = "2026-12-03T08:00:00.000";

function cardInput(overrides: Partial<ErrorPatternCardInput> = {}): ErrorPatternCardInput {
  return {
    cardId: "epc:event-time",
    errorSignature: { trigger: "event-time trigger", symptom: "event-time symptom" },
    rootCauseCategory: "state-defect",
    resolution: "old resolution text long enough",
    provenance: { source: "test" },
    ...overrides,
  };
}

describe("B2: error-pattern-card eventTime channel", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-b2-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("accepts eventTime on create and makes the card visible at that valid time", () => {
    expect(
      manager.storeErrorPatternCard(cardInput({ eventTime: TA })),
    ).toMatchObject({ ok: true, cardId: "epc:event-time", version: 1, edited: false });

    const atMid = manager.queryAsOf(TMID);
    expect(atMid).not.toBeNull();
    const cardView = atMid!.find((v) => v.text.includes("old resolution text"));
    expect(cardView).toBeDefined();
    expect(cardView?.valid_from).toBe(TA);

    // eventTime is persisted (memory_get exposes it; recorded_at stays write time).
    const got = manager.getMemoryById(cardView!.id);
    expect(got?.eventTime).toBe(TA);
    expect(got?.valid_from).toBe(TA);
    expect(got?.recorded_at).toBeTruthy();
  });

  it("edit with eventTime seals the old card at that event time and new card is effective after it", () => {
    expect(manager.storeErrorPatternCard(cardInput({ eventTime: TA }))).toMatchObject({ ok: true, version: 1 });
    expect(
      manager.storeErrorPatternCard(cardInput({ eventTime: TB, resolution: "new resolution text long enough" })),
    ).toMatchObject({ ok: true, version: 2, edited: true });

    const atMid = manager.queryAsOf(TMID);
    expect(atMid).not.toBeNull();
    const textsAtMid = atMid!.map((v) => v.text);
    expect(textsAtMid).toContain("old resolution text long enough");
    expect(textsAtMid).not.toContain("new resolution text long enough");

    const now = manager.queryCurrent();
    expect(now).not.toBeNull();
    const textsNow = now!.map((v) => v.text);
    expect(textsNow).toContain("new resolution text long enough");
    expect(textsNow).not.toContain("old resolution text long enough");

    // The archived v1 is sealed at TB.
    const corrections = manager.getCorrections("card:epc:event-time");
    expect(corrections).toHaveLength(1);
    expect(corrections[0].valid_from).toBe(TA);
    expect(corrections[0].valid_to).toBe(TB);
  });

  it("rejects malformed eventTime without writing a card", () => {
    const result = manager.storeErrorPatternCard(cardInput({ eventTime: "2026-12-22T00:00:00.000Z" }));
    expect(result).toMatchObject({ ok: false, ruleId: "event-time-format" });
    expect(manager.queryErrorPatternCards({ includeInactive: true })).toHaveLength(0);
  });

  it("bridge store_error_pattern_card accepts eventTime via flat params and JSON intent text", async () => {
    const { handleRequest } = await import("../../src/bridge.js");

    const flat = await handleRequest({
      id: 1,
      method: "store_error_pattern_card",
      params: {
        card_id: "epc:bridge-flat",
        trigger: "bridge flat trigger",
        symptom: "bridge flat symptom",
        root_cause_category: "state-defect",
        resolution: "bridge flat resolution text long enough",
        source: "test",
        eventTime: TA,
      },
    } as never, manager);
    expect(flat.result).toMatchObject({ ok: true, cardId: "epc:bridge-flat" });
    expect(manager.queryAsOf(TMID)?.some((v) => v.text.includes("bridge flat resolution") && v.valid_from === TA)).toBe(true);

    const payload = JSON.stringify({
      card_id: "epc:bridge-json",
      trigger: "bridge json trigger",
      symptom: "bridge json symptom",
      root_cause_category: "state-defect",
      resolution: "bridge json resolution text long enough",
      source: "test",
      event_time: TA,
    });
    const viaText = await handleRequest({
      id: 2,
      method: "store_error_pattern_card",
      params: { text: `error pattern: ${payload}` },
    } as never, manager);
    expect(viaText.result).toMatchObject({ ok: true, cardId: "epc:bridge-json" });
    expect(manager.queryAsOf(TMID)?.some((v) => v.text.includes("bridge json resolution") && v.valid_from === TA)).toBe(true);
  });
});
