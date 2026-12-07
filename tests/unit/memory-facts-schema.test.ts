// v8.0.0-rc.1 (T1, facts-core) — pure-function tests for the facts schema core.
// Design: docs/plan/v8-plan/rc.1-design.md §3 / §4 / §8. F1-F8 are the eight
// gate rules (one negative case each, asserting ruleId and index); F9 / F13 /
// F15 / F16 / F17 cover the codec, corrupt-payload handling, read-side
// stripping, the derived id, and the effective-time window. No IO, no clock.

import { describe, it, expect } from "vitest";
import {
  MAX_FACTS_PER_RECORD,
  SUBJECT_MAX,
  OBJECT_MAX,
  PREDICATE_MAX,
  validateFacts,
  encodeFactsMetadata,
  decodeFactsMetadata,
  deriveFactId,
  resolveFactWindow,
  factIsValidAt,
  type MemoryFact,
} from "../../src/storage/facts.js";

const b64 = (s: string): string => Buffer.from(s, "utf-8").toString("base64");

function fact(over: Partial<MemoryFact> = {}): MemoryFact {
  return { subject: "paul", predicate: "lives_in", object: "shanghai", ...over };
}

describe("validateFacts — V-fact write gate (F1-F8 + normalization golden)", () => {
  it("F1: f-fact-malformed — non-array, non-object entry, unknown key", () => {
    for (const raw of [null, undefined, {}, "facts", 42]) {
      const res = validateFacts(raw);
      expect(res).toMatchObject({ ok: false, ruleId: "f-fact-malformed" });
      if (!res.ok) expect(res.index).toBeUndefined();
    }
    const arrayLevel = validateFacts([null]);
    expect(arrayLevel).toMatchObject({ ok: false, ruleId: "f-fact-malformed", index: 0 });

    const unknownKey = validateFacts([fact(), { ...fact(), futureKey: 1 }]);
    expect(unknownKey).toMatchObject({ ok: false, ruleId: "f-fact-malformed", index: 1 });
  });

  it("F2: f-fact-cap — more than 16 facts", () => {
    const over = Array.from({ length: MAX_FACTS_PER_RECORD + 1 }, (_, i) => fact({ object: `o${i}` }));
    const res = validateFacts(over);
    expect(res).toMatchObject({ ok: false, ruleId: "f-fact-cap" });
    if (!res.ok) expect(res.index).toBeUndefined();

    const atCap = Array.from({ length: MAX_FACTS_PER_RECORD }, (_, i) => fact({ object: `o${i}` }));
    expect(validateFacts(atCap)).toMatchObject({ ok: true });
  });

  it("F3: f-fact-component-missing — absent, empty, whitespace-only, non-string components", () => {
    const cases: Array<Record<string, unknown>> = [
      { predicate: "lives_in", object: "shanghai" },
      { subject: "paul", object: "shanghai" },
      { subject: "paul", predicate: "lives_in" },
      { subject: "   ", predicate: "lives_in", object: "shanghai" },
      { subject: "paul", predicate: "", object: "shanghai" },
      { subject: "paul", predicate: "lives_in", object: 42 },
    ];
    for (const entry of cases) {
      expect(validateFacts([entry])).toMatchObject({
        ok: false,
        ruleId: "f-fact-component-missing",
        index: 0,
      });
    }
  });

  it("F4: f-fact-predicate-format — uppercase, hyphen, leading digit, too long", () => {
    const cases = ["Lives_in", "lives-in", "1lives_in", "a".repeat(PREDICATE_MAX + 1)];
    for (const predicate of cases) {
      expect(validateFacts([fact({ predicate })])).toMatchObject({
        ok: false,
        ruleId: "f-fact-predicate-format",
        index: 0,
      });
    }
  });

  it("F5: f-fact-component-too-long — subject > 128 / object > 256 after trim", () => {
    expect(validateFacts([fact({ subject: "x".repeat(SUBJECT_MAX + 1) })])).toMatchObject({
      ok: false,
      ruleId: "f-fact-component-too-long",
      index: 0,
    });
    expect(validateFacts([fact({ object: "x".repeat(OBJECT_MAX + 1) })])).toMatchObject({
      ok: false,
      ruleId: "f-fact-component-too-long",
      index: 0,
    });
    // Whitespace is trimmed before the length check, so padding does not trip it.
    expect(validateFacts([fact({ subject: ` ${"x".repeat(SUBJECT_MAX)} ` })])).toMatchObject({ ok: true });
  });

  it("F6: f-fact-window-malformed — bad format, non-string, valid_to <= valid_from", () => {
    const cases: Array<Partial<MemoryFact>> = [
      { valid_from: "2026-1" },
      { valid_from: "not-a-date" },
      { valid_to: "2026/01/01" },
      { valid_from: 2026 as unknown as string },
      { valid_from: "2026-02-01", valid_to: "2026-01-01" },
      { valid_from: "2026-01", valid_to: "2026-01" },
    ];
    for (const over of cases) {
      expect(validateFacts([fact(over)])).toMatchObject({
        ok: false,
        ruleId: "f-fact-window-malformed",
        index: 0,
      });
    }
  });

  it("F7: f-fact-evidence-unresolved — non-integer, negative, out of bounds", () => {
    for (const evidence of [1.5, -1, "0", Number.NaN]) {
      expect(validateFacts([fact({ evidence: evidence as unknown as number })])).toMatchObject({
        ok: false,
        ruleId: "f-fact-evidence-unresolved",
        index: 0,
      });
    }
    expect(validateFacts([fact({ evidence: 2 })], 2)).toMatchObject({
      ok: false,
      ruleId: "f-fact-evidence-unresolved",
      index: 0,
    });
    expect(validateFacts([fact({ evidence: 1 })], 2)).toMatchObject({ ok: true });
    // Without evidenceCount only the shape is checked (no bound known).
    expect(validateFacts([fact({ evidence: 99 })])).toMatchObject({ ok: true });
  });

  it("F8: f-fact-duplicate — identical five-tuple reports the second index", () => {
    const res = validateFacts([
      fact(),
      fact({ object: "beijing" }),
      fact({ subject: " paul " }), // trims to the same tuple as #0
    ]);
    expect(res).toMatchObject({ ok: false, ruleId: "f-fact-duplicate", index: 2 });

    // Different window => not a duplicate.
    expect(validateFacts([fact(), fact({ valid_from: "2020" })])).toMatchObject({ ok: true });
  });

  it("golden: normalization is trim-only, v1-only, caller order preserved", () => {
    const raw = [
      { subject: "  paul ", predicate: " lives_in", object: " shanghai  ", valid_from: "2020", evidence: 0 },
      { object: " beijing ", subject: "paul", predicate: "lives_in" },
    ];
    expect(validateFacts(raw, 1)).toEqual({
      ok: true,
      facts: [
        { subject: "paul", predicate: "lives_in", object: "shanghai", valid_from: "2020", evidence: 0 },
        { subject: "paul", predicate: "lives_in", object: "beijing" },
      ],
    });
    expect(validateFacts([])).toEqual({ ok: true, facts: [] });
  });
});

describe("facts envelope codec (F9 / F13 / F15)", () => {
  it("F9: encode→decode roundtrip preserves order; encoding is byte-stable", () => {
    const facts: MemoryFact[] = [
      fact({ object: "b" }),
      fact({ object: "a", valid_from: "2020", valid_to: "2021" }),
    ];
    const encoded = encodeFactsMetadata(facts);
    expect(encodeFactsMetadata(facts)).toBe(encoded);

    const decoded = decodeFactsMetadata(encoded);
    expect(decoded).toEqual(facts);
    expect(decoded!.map((f) => f.object)).toEqual(["b", "a"]);
  });

  it("F13: corrupt / unrecognized payloads decode as undefined", () => {
    expect(decodeFactsMetadata("")).toBeUndefined();
    expect(decodeFactsMetadata("not-base64!!!")).toBeUndefined();
    expect(decodeFactsMetadata(b64("not json"))).toBeUndefined();
    expect(decodeFactsMetadata(b64("[]"))).toBeUndefined();
    expect(decodeFactsMetadata(b64(JSON.stringify({ facts: [] })))).toBeUndefined();
    expect(decodeFactsMetadata(b64(JSON.stringify({ v: 2, facts: [] })))).toBeUndefined();
    expect(decodeFactsMetadata(b64(JSON.stringify({ v: 1, facts: "nope" })))).toBeUndefined();
    expect(decodeFactsMetadata(42)).toBeUndefined();
  });

  it("F15: read-side stripping drops non-v1 keys; non-object entries drop individually", () => {
    const raw = b64(JSON.stringify({
      v: 1,
      facts: [
        { subject: "paul", predicate: "lives_in", object: "shanghai", futureKey: "leak" },
        42,
        { subject: "paul" },
      ],
    }));
    const decoded = decodeFactsMetadata(raw);
    expect(decoded).toHaveLength(2);
    expect(decoded![0]).toEqual({ subject: "paul", predicate: "lives_in", object: "shanghai" });
    expect("futureKey" in decoded![0]).toBe(false);
    expect(decoded![1]).toEqual({ subject: "paul" });
  });
});

describe("deriveFactId (F16)", () => {
  it("F16: stable per triple; whitespace and role order change the id; key order does not", () => {
    const base = fact();
    expect(deriveFactId(base)).toMatch(/^[0-9a-f]{12}$/);
    expect(deriveFactId({ ...base })).toBe(deriveFactId(base));

    // Internal whitespace makes a different triple.
    expect(deriveFactId(fact({ object: "sha nghai" }))).not.toBe(deriveFactId(base));
    // Swapping role values makes a different triple (field order matters).
    expect(deriveFactId({ subject: "shanghai", predicate: "lives_in", object: "paul" }))
      .not.toBe(deriveFactId(base));
    // Object literal key order is irrelevant: values are read by role.
    expect(deriveFactId({ predicate: base.predicate, object: base.object, subject: base.subject }))
      .toBe(deriveFactId(base));
  });
});

describe("effective-time window (F17)", () => {
  const recordWindow = { valid_from: "2020-01-01", valid_to: "2021-01-01" };

  it("F17a: fact window overrides per field, otherwise inherits the record axis", () => {
    expect(resolveFactWindow(fact(), recordWindow)).toEqual(recordWindow);
    expect(resolveFactWindow(fact({ valid_from: "2019-01-01" }), recordWindow)).toEqual({
      valid_from: "2019-01-01",
      valid_to: "2021-01-01",
    });
    expect(resolveFactWindow(fact({ valid_to: "2022-01-01" }), recordWindow)).toEqual({
      valid_from: "2020-01-01",
      valid_to: "2022-01-01",
    });
  });

  it("F17b: factIsValidAt uses valid_from closed / valid_to open boundaries", () => {
    expect(factIsValidAt(fact(), recordWindow, "2020-01-01")).toBe(true);
    expect(factIsValidAt(fact(), recordWindow, "2020-12-31")).toBe(true);
    expect(factIsValidAt(fact(), recordWindow, "2021-01-01")).toBe(false);
    expect(factIsValidAt(fact(), recordWindow, "2019-12-31")).toBe(false);

    const overriding = fact({ valid_from: "2019-01-01", valid_to: "2019-12-31" });
    expect(factIsValidAt(overriding, recordWindow, "2019-01-01")).toBe(true);
    expect(factIsValidAt(overriding, recordWindow, "2019-12-31")).toBe(false);
    expect(factIsValidAt(overriding, recordWindow, "2020-06-01")).toBe(false);
  });
});
