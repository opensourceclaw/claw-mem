// v8.0.0-beta.3 (V8 plan 1.3, T2) — audit persistence for conflict resolution.
// Design: docs/plan/v8-plan/beta.3-design.md §4. Append-only JSONL sidecar
// under <workspace>/memory/conflicts/audit-<YYYYMMDD>.jsonl, day files named
// by LOCAL time. This is the non-pure persistence face of the audit schema:
// decidedAt/auditId are injected here-side (the T1 decision core never sees a
// clock), per C-1 the auditId uses the 12-hex digest PREFIX convention.
//
// Honest boundaries (design §4, Vision Q1/Q2): on-demand only — audit
// completeness correlates with invocation frequency; the JSONL day files have
// no index, cross-day conflictKey lookup requires scanning files (query
// surface is rc.1 scope).

import * as fs from "fs";
import * as path from "path";
import { createHash } from "crypto";
import type { ConflictAuditEntry } from "./conflict-resolution.js";

/** C-1: 12-hex digest prefix, same convention as deriveConflictKey. */
export function deriveAuditId(conflictKey: string, decidedAt: string): string {
  return createHash("sha256").update(conflictKey + decidedAt).digest("hex").slice(0, 12);
}

function localDateStamp(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

export interface AuditAppendResult {
  auditFile: string;
  appended: number;
}

/**
 * Append audit entries as single JSONL lines (one write per entry on an
 * O_APPEND fd, fsync before close) — a process crash can at most lose the
 * tail line, never tear a half line. Append-only: existing lines are never
 * rewritten. Empty input appends nothing and creates no file.
 */
export function appendConflictAudit(entries: ConflictAuditEntry[], workspace: string): AuditAppendResult {
  if (entries.length === 0) {
    return { auditFile: "", appended: 0 };
  }
  const dir = path.join(workspace, "memory", "conflicts");
  fs.mkdirSync(dir, { recursive: true });
  const auditFile = path.join(dir, `audit-${localDateStamp(new Date())}.jsonl`);
  let appended = 0;
  for (const entry of entries) {
    const fd = fs.openSync(auditFile, "a");
    try {
      fs.writeSync(fd, JSON.stringify(entry) + "\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    appended += 1;
  }
  return { auditFile, appended };
}

// ── scan-based read side (rc.1 design §7; no index by Vision Q6 ruling) ────

export interface ReadConflictAuditOptions {
  /** Exact-match filter on the audit entry's conflictKey. */
  conflictKey?: string;
  /** Closed-interval lower bound on `decidedAt` (ISO strings, lexicographic). */
  from?: string;
  /** Closed-interval upper bound on `decidedAt` (ISO strings, lexicographic). */
  to?: string;
  /** Positive integer, default 200. Applied AFTER filtering. */
  limit?: number;
}

export interface ReadConflictAuditResult {
  entries: ConflictAuditEntry[];
  filesScanned: number;
  tornLines: number;
}

const AUDIT_FILE_PATTERN = /^audit-.+\.jsonl$/;

function entryMatchesFilters(
  entry: ConflictAuditEntry,
  opts: ReadConflictAuditOptions,
): boolean {
  if (opts.conflictKey !== undefined && entry.conflictKey !== opts.conflictKey) return false;
  if (opts.from !== undefined || opts.to !== undefined) {
    // Entries without a string decidedAt never match a time-filtered query.
    if (typeof entry.decidedAt !== "string") return false;
    if (opts.from !== undefined && entry.decidedAt < opts.from) return false;
    if (opts.to !== undefined && entry.decidedAt > opts.to) return false;
  }
  return true;
}

/**
 * Scan-based, strictly read-only query over `memory/conflicts/audit-*.jsonl`
 * (rc.1 design §7). Files are read in ascending filename order (= oldest day
 * first); entries are returned NEWEST → OLDEST (file order reversed, line
 * order reversed within each file). Filtering happens before the `limit` cut.
 *
 * Fault tolerance: lines are split on `\n`; blank fragments are skipped
 * silently; a fragment that fails to parse as a JSON object counts as a torn
 * line and is skipped — a torn tail never discards the intact entries in
 * front of it within the same file. A missing audit directory yields the zero
 * result without throwing and without creating anything. No write, delete,
 * rename, or mkdir call exists in this function body.
 */
export function readConflictAudit(workspace: string, opts: ReadConflictAuditOptions = {}): ReadConflictAuditResult {
  const dir = path.join(workspace, "memory", "conflicts");
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { entries: [], filesScanned: 0, tornLines: 0 };
  }
  const files = names.filter((name) => AUDIT_FILE_PATTERN.test(name)).sort();

  const limit =
    typeof opts.limit === "number" && Number.isInteger(opts.limit) && opts.limit > 0
      ? opts.limit
      : 200;

  const entries: ConflictAuditEntry[] = [];
  let tornLines = 0;

  for (let fi = files.length - 1; fi >= 0; fi--) {
    let raw: string;
    try {
      raw = fs.readFileSync(path.join(dir, files[fi]), "utf-8");
    } catch {
      continue;
    }
    const fragments = raw.split("\n");
    for (let li = fragments.length - 1; li >= 0; li--) {
      const trimmed = fragments[li].trim();
      if (!trimmed) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        tornLines += 1;
        continue;
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        tornLines += 1;
        continue;
      }
      const entry = parsed as ConflictAuditEntry;
      if (entryMatchesFilters(entry, opts)) entries.push(entry);
    }
  }

  return {
    entries: entries.slice(0, limit),
    filesScanned: files.length,
    tornLines,
  };
}
