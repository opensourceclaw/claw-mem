// v8.0.0-beta.2 (bi-temporal) — pure two-axis predicates + snapshot diff.
// Design: docs/plan/v8-plan/beta.2-design.md §2.3. No IO in this module: the
// manager projects live/archived versions into these shapes.

// v8.0.0-beta.2 (bi-temporal): reserved metadata keys shared by the manager and
// the strategy write paths. Storage metadata is string-typed; ISO-8601 values.
export const RECORDED_AT_META_KEY = "_clawmem_recorded_at";
export const VALID_FROM_META_KEY = "_clawmem_valid_from";
export const VALID_TO_META_KEY = "_clawmem_valid_to";
export const SUPERSEDED_AT_META_KEY = "_clawmem_superseded_at";

/** A record's two time axes (both ISO-8601; eventTime precision may be coarser). */
export interface TimeAxisRecord {
  /** Effective-time window start. Absent = open start (pre-beta.2 legacy). */
  valid_from?: string;
  /** Effective-time window end. Absent = still valid. */
  valid_to?: string;
  /** Transaction-time: when this version was recorded. */
  recorded_at?: string;
  /** Transaction-time: when this version was superseded. Absent = never. */
  superseded_at?: string;
}

/**
 * `valid_from <= asOfValid < (valid_to ?? ∞)`.
 * An absent `valid_from` is treated as an open start (legacy data before the
 * lazy backfill never hides itself), an absent `valid_to` as still valid.
 *
 * Partial-precision bounds (Vision V-3): the ISO strings compare
 * lexicographically, so `"2026-05"` is a prefix of every `"2026-05-…"`
 * timestamp — a YYYY / YYYY-MM bound acts as the PERIOD START for the lower
 * bound ("valid from May" ⇒ hits on 2026-05-15, misses on 2026-04-30).
 */
export function isValidAt(record: TimeAxisRecord, asOfValid: string): boolean {
  if (record.valid_from && asOfValid < record.valid_from) return false;
  if (record.valid_to && asOfValid >= record.valid_to) return false;
  return true;
}

/**
 * `recorded_at <= asOfKnown && (superseded_at absent || superseded_at > asOfKnown)`.
 *
 * "Was this version still the current one as of `asOfKnown`" — the
 * transaction-time axis. An absent `recorded_at` (pre-beta.2 legacy) counts as
 * known; an absent `superseded_at` means never superseded.
 *
 * NOTE: `queryAsOf` intentionally does NOT apply the supersession clause when
 * selecting valid-time history — a superseded version is still the answer for
 * its own valid window (design §2.4: a correction must not erase the old
 * value). The manager uses `recorded_at <= knownAt` (existence in the
 * transaction timeline) for that query and documents it there.
 */
export function wasKnownAt(record: TimeAxisRecord, asOfKnown: string): boolean {
  if (record.recorded_at && asOfKnown < record.recorded_at) return false;
  if (record.superseded_at && record.superseded_at <= asOfKnown) return false;
  return true;
}

export interface FieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

/** Field-level snapshot diff; stable key order, JSON-equality on values. */
export function diffSnapshots(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): FieldDiff[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out: FieldDiff[] = [];
  for (const field of [...keys].sort()) {
    const before = a[field];
    const after = b[field];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      out.push({ field, before, after });
    }
  }
  return out;
}

/** One projected version (live entry or archived chain entry). */
export interface BiTemporalVersion extends TimeAxisRecord {
  id: string;
  text: string;
  memory_type: string;
  /** "live" = current storage entry; "archive" = VersionChain history entry. */
  source: "live" | "archive";
  /** Chain version number (archive entries only). */
  version?: number;
  metadata?: Record<string, unknown>;
}
