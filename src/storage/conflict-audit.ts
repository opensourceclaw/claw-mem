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
