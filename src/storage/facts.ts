// v8.0.0-rc.1 (V8 plan 1.4, T1) — facts[] pure-function core.
// Design: docs/plan/v8-plan/rc.1-design.md §3 / §4. Zero IO, zero clock, zero
// LLM: the manager (T2) owns persistence and wiring; this module only owns the
// schema, the validation gate, the envelope codec, the derived key, and the
// effective-time window projection.
//
// Predicate naming convention (Q8 — convention only, the RE below is the only
// enforcement): snake_case verb phrases in the present tense, no abbreviations
// (`lives_in`, `works_at`, `owns`). Reason: rc.2 contradiction signals group
// by exact (subject, predicate) equality; synonymous predicates would dilute
// the signal.
//
// Persistence: one reserved metadata key `_clawmem_facts`, holding
// base64(JSON({"v":1,"facts":[...]})) — base64 for the same reason as
// evidence (memory_manager.ts:29-32): the metadata comment parser splits on
// ";" and the base64 alphabet never contains one.

import { createHash } from "crypto";
import { isValidAt, type TimeAxisRecord } from "./bi-temporal.js";
import type { MemoryFact } from "../types.js";

export type { MemoryFact } from "../types.js";

/** Reserved metadata key carrying the facts envelope (design §4). */
export const FACTS_META_KEY = "_clawmem_facts";
/** Envelope version. Unknown versions read as "no facts" (read-wide). */
export const FACTS_ENVELOPE_VERSION = 1;
/** Hard cap per record (design §3.3; worst case ≈9.6KB base64 for 16 facts). */
export const MAX_FACTS_PER_RECORD = 16;
export const SUBJECT_MAX = 128;
export const PREDICATE_MAX = 64;
export const OBJECT_MAX = 256;
/** Lowercase snake_case identifier; the only enforced predicate shape. */
export const PREDICATE_RE = /^[a-z][a-z0-9_]*$/;

/**
 * Window format — same shape as `EVENT_TIME_RE` in memory_manager.ts:37
 * (YYYY / YYYY-MM / YYYY-MM-DD / full ISO). Duplicated rather than imported
 * because the manager's copy is private; keep the two in sync if either
 * changes.
 */
const WINDOW_RE = /^\d{4}(?:-\d{2}(?:-\d{2}(?:T[\d:.+-]+)?)?)?$/;
/** v1 frozen keys — write side rejects anything else, read side strips it. */
const FACT_V1_KEYS = ["subject", "predicate", "object", "valid_from", "valid_to", "evidence"] as const;
const FACT_V1_KEY_SET: ReadonlySet<string> = new Set(FACT_V1_KEYS);
/** Standard base64 with padding — `Buffer.from(s, "base64")` alone is too lenient. */
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export type ValidateFactsResult =
  | { ok: true; facts: MemoryFact[] }
  | { ok: false; ruleId: string; reason: string; index?: number };

/**
 * V-fact write gate (design §3.3, mirrors V-ref: write strict, read wide).
 * Fixed evaluation order so first-failure is deterministic: array shape → cap →
 * per-entry (malformed → components → predicate → lengths → window → evidence)
 * → duplicate check over the normalized, in-order result.
 *
 * `evidenceCount`, when given, is the record's evidence[] length: a fact's
 * `evidence` index must be in bounds (Q2 kept the pointer optional, but a
 * dangling index never reaches storage).
 */
export function validateFacts(raw: unknown, evidenceCount?: number): ValidateFactsResult {
  if (!Array.isArray(raw)) {
    return { ok: false, ruleId: "f-fact-malformed", reason: "facts must be an array" };
  }
  if (raw.length > MAX_FACTS_PER_RECORD) {
    return {
      ok: false,
      ruleId: "f-fact-cap",
      reason: `at most ${MAX_FACTS_PER_RECORD} facts per record`,
    };
  }

  const normalized: MemoryFact[] = [];
  for (let index = 0; index < raw.length; index++) {
    const entry: unknown = raw[index];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, ruleId: "f-fact-malformed", reason: "fact entry must be an object", index };
    }
    const obj = entry as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (!FACT_V1_KEY_SET.has(key)) {
        return { ok: false, ruleId: "f-fact-malformed", reason: `unknown fact key "${key}"`, index };
      }
    }

    const subjectRaw = obj.subject;
    const predicateRaw = obj.predicate;
    const objectRaw = obj.object;
    if (
      typeof subjectRaw !== "string" || subjectRaw.trim() === "" ||
      typeof predicateRaw !== "string" || predicateRaw.trim() === "" ||
      typeof objectRaw !== "string" || objectRaw.trim() === ""
    ) {
      return {
        ok: false,
        ruleId: "f-fact-component-missing",
        reason: "subject, predicate and object must be non-empty strings",
        index,
      };
    }
    const subject = subjectRaw.trim();
    const predicate = predicateRaw.trim();
    const object = objectRaw.trim();

    if (!PREDICATE_RE.test(predicate) || predicate.length > PREDICATE_MAX) {
      return {
        ok: false,
        ruleId: "f-fact-predicate-format",
        reason: `predicate must match ${String(PREDICATE_RE)} and be <= ${PREDICATE_MAX} chars`,
        index,
      };
    }
    if (subject.length > SUBJECT_MAX || object.length > OBJECT_MAX) {
      return {
        ok: false,
        ruleId: "f-fact-component-too-long",
        reason: `subject <= ${SUBJECT_MAX} chars, object <= ${OBJECT_MAX} chars`,
        index,
      };
    }

    const validFrom = obj.valid_from;
    const validTo = obj.valid_to;
    if (validFrom !== undefined && (typeof validFrom !== "string" || !WINDOW_RE.test(validFrom))) {
      return { ok: false, ruleId: "f-fact-window-malformed", reason: "valid_from is not an ISO-8601 prefix", index };
    }
    if (validTo !== undefined && (typeof validTo !== "string" || !WINDOW_RE.test(validTo))) {
      return { ok: false, ruleId: "f-fact-window-malformed", reason: "valid_to is not an ISO-8601 prefix", index };
    }
    if (typeof validFrom === "string" && typeof validTo === "string" && validTo <= validFrom) {
      return { ok: false, ruleId: "f-fact-window-malformed", reason: "valid_to must be after valid_from", index };
    }

    const evidence = obj.evidence;
    if (evidence !== undefined) {
      if (typeof evidence !== "number" || !Number.isInteger(evidence) || evidence < 0) {
        return { ok: false, ruleId: "f-fact-evidence-unresolved", reason: "evidence must be a non-negative integer", index };
      }
      if (evidenceCount !== undefined && evidence >= evidenceCount) {
        return {
          ok: false,
          ruleId: "f-fact-evidence-unresolved",
          reason: `evidence index ${evidence} is out of bounds (record has ${evidenceCount})`,
          index,
        };
      }
    }

    // Normalization is trim-only (design §3.2): no case folding, no NFKC, no
    // synonym merging. Only v1 keys survive — the write gate already rejected
    // anything else. Caller order is preserved.
    const fact: MemoryFact = { subject, predicate, object };
    if (typeof validFrom === "string") fact.valid_from = validFrom;
    if (typeof validTo === "string") fact.valid_to = validTo;
    if (typeof evidence === "number") fact.evidence = evidence;
    normalized.push(fact);
  }

  // Duplicate check after all per-entry rules (fixed order, design §3.3 step
  // 4): identical (subject, predicate, object, valid_from, valid_to) within one
  // record; reports the index of the second occurrence.
  const seen = new Map<string, number>();
  for (let index = 0; index < normalized.length; index++) {
    const f = normalized[index];
    const key = JSON.stringify([f.subject, f.predicate, f.object, f.valid_from ?? null, f.valid_to ?? null]);
    const first = seen.get(key);
    if (first !== undefined) {
      return {
        ok: false,
        ruleId: "f-fact-duplicate",
        reason: `duplicate of fact #${first}`,
        index,
      };
    }
    seen.set(key, index);
  }

  return { ok: true, facts: normalized };
}

/** Encode the frozen v1 envelope: base64(JSON({"v":1,"facts":[...]})). */
export function encodeFactsMetadata(facts: MemoryFact[]): string {
  return Buffer.from(
    JSON.stringify({ v: FACTS_ENVELOPE_VERSION, facts }),
    "utf-8",
  ).toString("base64");
}

/**
 * Decode the v1 envelope; corrupt/unknown payloads behave as "no facts"
 * (read wide, design §4). Read-side stripping (V-4): each entry keeps only the
 * v1 frozen keys — fields written by rc.2+ never leak into the rc.1 getter.
 * Field types are not enforced and missing fields are surfaced as-is; a
 * non-object entry is dropped individually (never the whole envelope).
 */
export function decodeFactsMetadata(raw: unknown): MemoryFact[] | undefined {
  if (typeof raw !== "string" || raw === "") return undefined;
  if (raw.length % 4 !== 0 || !BASE64_RE.test(raw)) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64").toString("utf-8"));
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;

  const envelope = parsed as Record<string, unknown>;
  if (envelope.v !== FACTS_ENVELOPE_VERSION) return undefined;
  if (!Array.isArray(envelope.facts)) return undefined;

  const out: MemoryFact[] = [];
  for (const entry of envelope.facts) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const src = entry as Record<string, unknown>;
    const fact: Record<string, unknown> = {};
    for (const key of FACT_V1_KEYS) {
      if (key in src) fact[key] = src[key];
    }
    out.push(fact as unknown as MemoryFact);
  }
  return out;
}

/**
 * Deterministic fact id: 12-hex sha256 prefix over the normalized
 * (subject ⟂ predicate ⟂ object) triple, NUL-separated — same 12-hex
 * convention as `deriveConflictKey` / `deriveAuditId`. Derived, never stored.
 */
export function deriveFactId(fact: MemoryFact): string {
  return createHash("sha256")
    .update([fact.subject, fact.predicate, fact.object].join("\u0000"), "utf-8")
    .digest("hex")
    .slice(0, 12);
}

/**
 * Effective-time window of a fact: its own valid_from / valid_to when present,
 * otherwise inherited from the record-level axis (design §3.5). Facts do not
 * carry a transaction-time axis; recorded_at stays record-level.
 */
export function resolveFactWindow(fact: MemoryFact, recordWindow: TimeAxisRecord): TimeAxisRecord {
  return {
    valid_from: fact.valid_from ?? recordWindow.valid_from,
    valid_to: fact.valid_to ?? recordWindow.valid_to,
  };
}

/** `resolveFactWindow` fed into the shared bi-temporal predicate (no second interval implementation). */
export function factIsValidAt(fact: MemoryFact, recordWindow: TimeAxisRecord, asOfValid: string): boolean {
  return isValidAt(resolveFactWindow(fact, recordWindow), asOfValid);
}
