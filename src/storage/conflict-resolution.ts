// v8.0.0-beta.3 (V8 plan 1.3, T1) — deterministic conflict resolution core.
// Design: docs/plan/v8-plan/beta.3-design.md §3/§4 (Vision APPROVED-WITH-FINDINGS,
// V-1..V-5 closed per §11 revision log). Implementation ticket:
// inbox/inbox-code/task-friday-claw-mem-beta3-conflict-core-20261205.md
//
// Pure functions only: zero LLM, zero IO, zero clock. auditId/decidedAt are
// injected by the caller (buildAuditEntry args); the decision path never
// reads a wall clock, a randomness source, the environment, or the filesystem.
// Same input array (order-independent) always yields the same
// ResolutionDecision (§3.3).
//
// Strategy note (design §4 V-5): the detector's legacy suggestion surface
// (keep_newer/keep_higher_confidence/ask_user) does NOT participate in 1.3
// decisions — this module is the only resolution path.

import { createHash } from "crypto";
import type { ConflictItem } from "../inference/types.js";

// ── types (§3.1/§3.3/§4) ────────────────────────────────────────────────────

export type ResolutionStrategy =
  | "TEMPORAL_PRECEDENCE"
  | "SOURCE_AUTHORITY"
  | "CONFIDENCE_RECENCY";

export type ConflictMode = "observe" | "enforce";

export type TieBreak = "recordedAt" | "memoryId";

/**
 * Enrich output (§3.1). The enrich layer backfills legacy (pre-beta.2) records
 * per the 1.2b rule (validFrom = created_at), so resolveConflict never sees a
 * null validFrom — enforced by an entry guard (fail-loud on contract breach).
 * `recordedAt` carries the transaction-time axis the tie-break needs (§3.2);
 * null = legacy record without `_clawmem_recorded_at`.
 */
export interface ConflictCandidate {
  memoryId: string;
  value: string;
  confidence: number;
  validFrom: string | null;
  validTo: string | null;
  recordedAt: string | null;
  provenance: { source: string; author?: string } | null;
}

/** Per-candidate axis snapshot carried on the decision for audit (§3.3). */
export interface AxisSnapshot {
  memoryId: string;
  validFrom: string;
  validTo: string | null;
  confidence: number;
}

export interface ResolutionDecision {
  winnerId: string;
  loserIds: string[];
  strategy: ResolutionStrategy;
  basis: string;
  /** Which tie layer actually decided; null = the strategy key decided. */
  tieBreak: TieBreak | null;
  compared: AxisSnapshot[];
}

/** Audit schema (§4). Field set is frozen additive-only (G9 locks it). */
export interface ConflictAuditEntry {
  auditId: string;
  conflictKey: string;
  subject: string;
  attribute: string;
  strategy: ResolutionStrategy;
  mode: ConflictMode;
  winnerMemoryId: string;
  loserMemoryIds: string[];
  basis: string;
  tieBreak: string | null;
  decidedAt: string;
  axes: AxisSnapshot[];
}

/** Display-only identifiers for the audit row (V-1: never a machine contract). */
export interface AuditEntryContext {
  conflictKey: string;
  subject: string;
  attribute: string;
}

// ── enrich layer (§3.4; lookup injected, pure here) ─────────────────────────

const VALID_FROM_KEY = "_clawmem_valid_from";
const VALID_TO_KEY = "_clawmem_valid_to";
const RECORDED_AT_KEY = "_clawmem_recorded_at";

/**
 * Axis record the caller resolves per memoryId (bridge layer reads
 * VersionChain/record metadata — IO lives there, not here). Bi-temporal keys
 * arrive nested in `metadata` in the writer's on-disk shape (V-4).
 */
export interface MemoryAxisRecord {
  createdAt?: string | null;
  provenance?: { source: string; author?: string } | null;
  metadata?: Record<string, unknown> | null;
}

export type AxisLookup = (memoryId: string) => MemoryAxisRecord | null | undefined;

/**
 * `ConflictItem.timestamp` is epoch milliseconds (inference/types.ts:204).
 * Locked conversion rule (G13): UTC, millisecond precision, Z suffix, no
 * timezone offset — i.e. Date#toISOString.
 */
export function epochMsToIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function metaString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Enrich a detector conflict group into candidates (§3.4). Backfill chain for
 * validFrom: `_clawmem_valid_from` → `createdAt` (1.2b legacy rule) → the
 * conflict item's epoch timestamp. `lookup` may miss a record (returns null) —
 * the candidate then relies on the item's own timestamp so the group stays
 * comparable; resolveConflict still rejects a null validFrom.
 */
export function enrichConflictGroup(items: ConflictItem[], lookup: AxisLookup): ConflictCandidate[] {
  return items.map((item) => {
    const record = lookup(String(item.memoryId)) ?? {};
    const meta = record.metadata ?? {};
    const validFrom =
      metaString(meta[VALID_FROM_KEY]) ?? record.createdAt ?? epochMsToIso(item.timestamp);
    const validTo = metaString(meta[VALID_TO_KEY]) ?? null;
    const recordedAt = metaString(meta[RECORDED_AT_KEY]) ?? null;
    return {
      memoryId: String(item.memoryId),
      // ConflictItem carries no normalized value (it lives inside the
      // detector); `claim` is its value-bearing field. Value never enters the
      // comparison — axes do — so this is data passthrough only.
      value: item.claim,
      confidence: item.confidence,
      validFrom,
      validTo,
      recordedAt,
      provenance: record.provenance ?? null,
    };
  });
}

/** V-1: conflict key derives from the sorted member id set, not prose.
 *  C-1: 12-hex digest PREFIX (repo convention `@sha256:<12-hex prefix>`). */
export function deriveConflictKey(memoryIds: string[]): string {
  return createHash("sha256").update([...memoryIds].sort().join("|")).digest("hex").slice(0, 12);
}

// ── decision core (§3.2/§3.3) ───────────────────────────────────────────────

const STRATEGIES: readonly ResolutionStrategy[] = [
  "TEMPORAL_PRECEDENCE",
  "SOURCE_AUTHORITY",
  "CONFIDENCE_RECENCY",
];

/** §3.2 SOURCE_AUTHORITY grades: user > agent > derived > unknown. */
const SOURCE_RANK: Record<string, number> = { user: 3, agent: 2, derived: 1, unknown: 0 };

function sourceRank(source: string | undefined): number {
  if (source && source in SOURCE_RANK) return SOURCE_RANK[source];
  return SOURCE_RANK.unknown;
}

function compareMemoryIds(a: ConflictCandidate, b: ConflictCandidate): number {
  return a.memoryId < b.memoryId ? -1 : a.memoryId > b.memoryId ? 1 : 0;
}

function compareDesc(a: string | null, b: string | null): number {
  // ISO strings compare lexicographically; null sorts oldest (loses to any
  // real stamp under descending order).
  const av = a ?? "";
  const bv = b ?? "";
  return av === bv ? 0 : av < bv ? 1 : -1;
}

/**
 * G11 layer, shared by every strategy (④ 双时相联动): a live candidate
 * (validTo == null) beats a superseded one; when the whole group is sealed,
 * the latest validTo wins.
 */
function compareSuperseded(a: ConflictCandidate, b: ConflictCandidate): number {
  const aSealed = a.validTo !== null;
  const bSealed = b.validTo !== null;
  if (aSealed !== bSealed) return aSealed ? 1 : -1;
  if (aSealed && bSealed && a.validTo !== b.validTo) return compareDesc(a.validTo, b.validTo);
  return 0;
}

function compareWithin(strategy: ResolutionStrategy, a: ConflictCandidate, b: ConflictCandidate): number {
  const superseded = compareSuperseded(a, b);
  if (superseded !== 0) return superseded;
  if (strategy === "SOURCE_AUTHORITY") {
    const rank = sourceRank(a.provenance?.source) - sourceRank(b.provenance?.source);
    if (rank !== 0) return -rank;
  }
  if (strategy === "CONFIDENCE_RECENCY") {
    if (a.confidence !== b.confidence) return b.confidence - a.confidence;
  }
  // TEMPORAL_PRECEDENCE main key + SOURCE/CONFIDENCE fallback: validFrom desc.
  const from = compareDesc(a.validFrom, b.validFrom);
  if (from !== 0) return from;
  // recordedAt desc participates wherever TEMPORAL_PRECEDENCE semantics apply
  // (main strategy and the SOURCE_AUTHORITY same-grade fallback).
  if (strategy !== "CONFIDENCE_RECENCY") {
    const recorded = compareDesc(a.recordedAt, b.recordedAt);
    if (recorded !== 0) return recorded;
  }
  return compareMemoryIds(a, b);
}

function g11Key(candidate: ConflictCandidate): string {
  return candidate.validTo === null ? "live" : `sealed:${candidate.validTo}`;
}

function strategyKey(strategy: ResolutionStrategy, candidate: ConflictCandidate): string {
  if (strategy === "SOURCE_AUTHORITY") return String(sourceRank(candidate.provenance?.source));
  if (strategy === "CONFIDENCE_RECENCY") return String(candidate.confidence);
  return "";
}

/** Which tie layer actually decided the winner (null = the strategy key did). */
function tieBreakFor(strategy: ResolutionStrategy, sorted: ConflictCandidate[]): TieBreak | null {
  if (sorted.length < 2) return null;
  const [a, b] = sorted;
  if (g11Key(a) !== g11Key(b)) return null;
  if (strategyKey(strategy, a) !== strategyKey(strategy, b)) return null;
  if (a.validFrom !== b.validFrom) return null;
  if (strategy !== "CONFIDENCE_RECENCY" && (a.recordedAt ?? "") !== (b.recordedAt ?? "")) {
    return "recordedAt";
  }
  return "memoryId";
}

function describeLoserAxes(sorted: ConflictCandidate[]): string {
  return sorted
    .slice(1)
    .map((c) => c.validFrom)
    .join(", ");
}

function buildBasis(strategy: ResolutionStrategy, sorted: ConflictCandidate[], tieBreak: TieBreak | null): string {
  const winner = sorted[0];
  if (sorted.length === 1) {
    return "single candidate, no conflict";
  }
  const parts: string[] = [];

  const allSealed = sorted.every((c) => c.validTo !== null);
  if (allSealed) {
    parts.push(`all-superseded: latest validTo wins (${winner.validTo})`);
  } else if (winner.validTo === null && sorted.slice(1).some((c) => c.validTo !== null)) {
    parts.push("live candidate preferred over superseded");
  }

  if (strategy === "SOURCE_AUTHORITY") {
    const w = winner.provenance?.source ?? "unknown";
    parts.push(
      `source authority ${w}(${sourceRank(winner.provenance?.source)}) > ${sorted
        .slice(1)
        .map((c) => `${c.provenance?.source ?? "unknown"}(${sourceRank(c.provenance?.source)})`)
        .join(", ")}`,
    );
  } else if (strategy === "CONFIDENCE_RECENCY") {
    parts.push(
      `confidence ${winner.confidence} > ${sorted
        .slice(1)
        .map((c) => c.confidence)
        .join(", ")}`,
    );
  } else {
    parts.push(`validFrom ${winner.validFrom} > ${describeLoserAxes(sorted)}`);
  }

  if (tieBreak === "recordedAt") {
    parts.push('tieBreak: recordedAt (later recordedAt wins as correction)');
  } else if (tieBreak === "memoryId") {
    parts.push("tieBreak: memoryId (full-order fallback)");
  }

  // V-2: a purely legacy group has validFrom = created_at and no recorded_at,
  // so the effective-time comparison numerically degrades to write order.
  // Disclose it so audits never misread it as a valid-time ruling.
  const pureLegacy = sorted.every((c) => c.recordedAt === null);
  if (pureLegacy && strategy !== "CONFIDENCE_RECENCY") {
    parts.push("degraded-to-wallclock (legacy records lack eventTime)");
  }

  return parts.join("; ");
}

/**
 * Deterministic conflict resolution (§3.2/§3.3). Order-independent: the input
 * is sorted by memoryId first. Total order: superseded layer → strategy key →
 * validFrom → recordedAt (where applicable) → memoryId, so ties are
 * impossible. Throws on: unknown strategy (G10), empty group (G14), and an
 * un-enriched candidate (null validFrom — the enrich layer's contract, §3.1).
 */
export function resolveConflict(
  candidates: ConflictCandidate[],
  strategy: ResolutionStrategy = "TEMPORAL_PRECEDENCE",
): ResolutionDecision {
  if (!STRATEGIES.includes(strategy)) {
    throw new Error(`unknown resolution strategy: ${String(strategy)}`);
  }
  if (candidates.length === 0) {
    throw new Error("resolveConflict: empty candidate group — no decision, no audit entry");
  }
  const unEnriched = candidates.find((c) => c.validFrom === null);
  if (unEnriched) {
    throw new Error(
      `resolveConflict: candidate ${unEnriched.memoryId} has null validFrom — legacy backfill is the enrich layer's duty (§3.1)`,
    );
  }

  const sorted = [...candidates].sort((a, b) => compareWithin(strategy, a, b));
  const tieBreak = tieBreakFor(strategy, sorted);

  return {
    winnerId: sorted[0].memoryId,
    loserIds: sorted.slice(1).map((c) => c.memoryId),
    strategy,
    basis: buildBasis(strategy, sorted, tieBreak),
    tieBreak,
    compared: sorted.map((c) => ({
      memoryId: c.memoryId,
      validFrom: c.validFrom as string,
      validTo: c.validTo,
      confidence: c.confidence,
    })),
  };
}

/**
 * Audit entry builder (§4). Pure: `now` (decidedAt) and `auditId` are injected
 * by the falling-to-disk layer (T2), keeping the decision path clock-free.
 */
export function buildAuditEntry(
  decision: ResolutionDecision,
  mode: ConflictMode,
  now: string,
  auditId: string,
  context: AuditEntryContext,
): ConflictAuditEntry {
  return {
    auditId,
    conflictKey: context.conflictKey,
    subject: context.subject,
    attribute: context.attribute,
    strategy: decision.strategy,
    mode,
    winnerMemoryId: decision.winnerId,
    loserMemoryIds: decision.loserIds,
    basis: decision.basis,
    tieBreak: decision.tieBreak,
    decidedAt: now,
    axes: decision.compared,
  };
}
