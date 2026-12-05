#!/usr/bin/env ts-node
// v8.0.0-beta.2 (bi-temporal) — 1.2b migration drill (design §2.5).
//
// Backfills the transaction-time axis onto pre-beta.2 data files:
//   _clawmem_recorded_at: <record timestamp>       (recorded_at = created_at)
//   _clawmem_valid_from:  <eventTime ?? timestamp> (the single-axis expression)
//
// Default is --dry-run: parse + count, never writes. --write copies every
// touched file into a timestamped backup dir first, then rewrites atomically.
// --rollback <backupDir> restores the backup over the workspace.
//
// usage:
//   ts-node --transpile-only scripts/migrate-bitemporal.ts [--dry-run|--write]
//       [--workspace <dir>] [--backup-dir <dir>]
//   ts-node --transpile-only scripts/migrate-bitemporal.ts --rollback <backupDir>
//       [--workspace <dir>]

import * as fs from "fs";
import * as path from "path";
import * as os from "os";

interface MigrationStats {
  files: number;
  records: number;
  filled: number;
  skipped: number;
  elapsedMs: number;
}

const RECORDED_KEY = "_clawmem_recorded_at";
const VALID_FROM_KEY = "_clawmem_valid_from";
const EVENT_TIME_KEYS = ["_clawmem_event_time", "eventTime"];

function parseArgs(argv: string[]): {
  mode: "dry-run" | "write" | "rollback";
  workspace: string;
  backupDir?: string;
} {
  let mode: "dry-run" | "write" | "rollback" = "dry-run";
  let workspace = path.join(os.homedir(), ".openclaw", "workspace");
  let backupDir: string | undefined;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") mode = "dry-run";
    else if (arg === "--write") mode = "write";
    else if (arg === "--rollback") {
      mode = "rollback";
      backupDir = argv[++i];
    } else if (arg === "--workspace") workspace = argv[++i] ?? workspace;
    else if (arg === "--backup-dir") backupDir = argv[++i];
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "usage: migrate-bitemporal.ts [--dry-run|--write] [--workspace DIR] [--backup-dir DIR]\n" +
          "       migrate-bitemporal.ts --rollback <backupDir> [--workspace DIR]",
      );
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return { mode, workspace, backupDir };
}

/** Metadata comment = `<!-- k: v; ... -->` with at least one key:value pair. */
function isMetaComment(trimmed: string): boolean {
  if (!(trimmed.startsWith("<!--") && trimmed.endsWith("-->"))) return false;
  const inner = trimmed.slice(4, -3).trim();
  return inner.split(";").some((item) => item.includes(":"));
}

function metaInner(trimmed: string): string {
  return trimmed.slice(4, -3).trim();
}

function metaValue(inner: string, key: string): string | undefined {
  for (const item of inner.split(";")) {
    const trimmed = item.trim();
    const idx = trimmed.indexOf(":");
    if (idx === -1) continue;
    if (trimmed.slice(0, idx).trim() === key) return trimmed.slice(idx + 1).trim();
  }
  return undefined;
}

/** Record timestamp from the trailing `<!-- ts:... -->` or the `[ts]` form. */
function recordTimestamp(trimmed: string): string | undefined {
  const trailing = trimmed.match(/<!--\s*ts:([^>]+?)\s*-->$/);
  if (trailing) return trailing[1].trim();
  const legacy = trimmed.match(/^\[([^\]]+)\]/);
  if (legacy) return legacy[1].trim();
  return undefined;
}

function listTargetFiles(workspace: string): string[] {
  const files: string[] = [];
  const memoryMd = path.join(workspace, "MEMORY.md");
  if (fs.existsSync(memoryMd)) files.push(memoryMd);
  const memoryDir = path.join(workspace, "memory");
  if (fs.existsSync(memoryDir)) {
    for (const name of fs.readdirSync(memoryDir)) {
      const full = path.join(memoryDir, name);
      if (name.endsWith(".md") && fs.statSync(full).isFile()) files.push(full);
    }
    const skillsDir = path.join(memoryDir, "skills");
    if (fs.existsSync(skillsDir)) {
      for (const name of fs.readdirSync(skillsDir)) {
        const full = path.join(skillsDir, name);
        if (name.endsWith(".md") && fs.statSync(full).isFile()) files.push(full);
      }
    }
  }
  return files;
}

function migrateFile(
  filePath: string,
  write: boolean,
  stats: MigrationStats,
): { filled: number; skipped: number } {
  const raw = fs.readFileSync(filePath, "utf-8");
  const lines = raw.split("\n");
  const out: string[] = [];
  let pendingMeta: string | null = null;
  let fileFilled = 0;
  let fileSkipped = 0;

  for (const original of lines) {
    const trimmed = original.trim();
    if (!trimmed) {
      out.push(original);
      continue;
    }
    if (trimmed.startsWith("#")) {
      out.push(original);
      pendingMeta = null;
      continue;
    }
    if (isMetaComment(trimmed)) {
      pendingMeta = original;
      continue;
    }
    const ts = recordTimestamp(trimmed);
    if (!ts) {
      // Not a record line (header/prose): flush a pending comment verbatim.
      if (pendingMeta !== null) {
        out.push(pendingMeta);
        pendingMeta = null;
      }
      out.push(original);
      continue;
    }

    stats.records++;
    const inner = pendingMeta !== null ? metaInner(pendingMeta.trim()) : "";
    const alreadyStamped =
      inner !== "" && inner.split(";").some((item) => item.trim().startsWith(`${RECORDED_KEY}:`));
    if (alreadyStamped) {
      fileSkipped++;
      if (pendingMeta !== null) out.push(pendingMeta);
      pendingMeta = null;
      out.push(original);
      continue;
    }

    fileFilled++;
    const eventTime = EVENT_TIME_KEYS.map((key) => metaValue(inner, key)).find(
      (value): value is string => value !== undefined && value !== "",
    );
    const validFrom = eventTime ?? ts;
    if (write) {
      const addition = `${RECORDED_KEY}: ${ts}; ${VALID_FROM_KEY}: ${validFrom}`;
      out.push(`<!-- ${inner ? `${inner}; ${addition}` : addition} -->`);
    } else if (pendingMeta !== null) {
      out.push(pendingMeta);
    }
    pendingMeta = null;
    out.push(original);
  }
  if (pendingMeta !== null) out.push(pendingMeta);

  if (write && fileFilled > 0) {
    const tmp = `${filePath}.tmp.${Date.now()}`;
    fs.writeFileSync(tmp, out.join("\n"), "utf-8");
    fs.renameSync(tmp, filePath);
  }
  return { filled: fileFilled, skipped: fileSkipped };
}

function copyIntoBackup(workspace: string, backupDir: string, filePath: string): void {
  const rel = path.relative(workspace, filePath);
  const dest = path.join(backupDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(filePath, dest);
}

function rollback(backupDir: string, workspace: string): number {
  if (!fs.existsSync(backupDir)) {
    console.error(`FATAL: backup dir not found: ${backupDir}`);
    process.exit(1);
  }
  let restored = 0;
  const walk = (dir: string): void => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      const rel = path.relative(backupDir, full);
      const dest = path.join(workspace, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(full, dest);
      restored++;
    }
  };
  walk(backupDir);
  return restored;
}

function main(): void {
  const { mode, workspace, backupDir } = parseArgs(process.argv);
  const startedAt = Date.now();

  if (mode === "rollback") {
    if (!backupDir) {
      console.error("FATAL: --rollback requires a backup directory");
      process.exit(2);
    }
    const restored = rollback(backupDir, workspace);
    console.log(
      JSON.stringify({
        mode,
        workspace,
        backupDir,
        restored,
        elapsedMs: Date.now() - startedAt,
      }),
    );
    return;
  }

  const stats: MigrationStats = { files: 0, records: 0, filled: 0, skipped: 0, elapsedMs: 0 };
  const targets = listTargetFiles(workspace);
  const write = mode === "write";
  const effectiveBackupDir =
    backupDir ?? path.join(workspace, `.bitemporal-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`);

  for (const file of targets) {
    const before = fs.statSync(file);
    // Backup BEFORE the rewrite: a rollback must restore pre-migration bytes.
    if (write) copyIntoBackup(workspace, effectiveBackupDir, file);
    const result = migrateFile(file, write, stats);
    stats.filled += result.filled;
    stats.skipped += result.skipped;
    if (write && result.filled > 0) {
      // Preserve the original mtime best-effort after the rewrite.
      try {
        fs.utimesSync(file, before.atime, before.mtime);
      } catch {
        /* best-effort */
      }
    }
    stats.files++;
    console.log(
      `${path.relative(workspace, file)}: records=${result.filled + result.skipped} filled=${result.filled} skipped=${result.skipped}`,
    );
  }
  stats.elapsedMs = Date.now() - startedAt;
  console.log(JSON.stringify({ mode, workspace, ...stats, ...(write ? { backupDir: effectiveBackupDir } : {}) }));
}

main();
