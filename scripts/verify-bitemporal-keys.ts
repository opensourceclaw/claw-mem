#!/usr/bin/env node
// v8.0.0-beta.3 — acceptance probe: bi-temporal four-key persistence check.
// Strictly read-only: reads chain files, writes nothing (no temp files either).
//
// Chain-file discovery derives from the authoritative writer — NOT a parallel
// glob guess:
//   src/storage/version-chain.ts  getFilePath: <workspace>/memory/<dirName>/<sanitized>.json
//   src/memory_manager.ts:349     new VersionChain(workspace)             → memory/preferences/
//   src/memory_manager.ts:352     new VersionChain(workspace, "error-pattern-cards")
//                                             → memory/error-pattern-cards/
// `_archive/` (clearHistory quarantine) and writeAtomic `*.tmp.<ts>` residue
// are not live chain files and are skipped.
//
// Superseded semantics align with the writer shape (v8.0.0-beta.2): preference
// seals the previous entry on every update, error-pattern-card seals only the
// edit-archived entry (the creation-time archive of entry 1 is never sealed).
// An entry therefore counts as superseded iff a seal key
// (`_clawmem_valid_to` / `_clawmem_superseded_at`) is present — same probe
// semantics as Karen's beta.2 recheck. Entries without seal keys (including
// chain tails) count as nonSuperseded and are legal.
//
// usage:
//   npx tsx scripts/verify-bitemporal-keys.ts --workspace <dir>
//   node scripts/verify-bitemporal-keys.ts --workspace <dir>
//
// exit: 0 all green · 1 violations found · 2 usage error

import * as fs from "fs";
import * as path from "path";

const RECORDED_AT = "_clawmem_recorded_at";
const VALID_FROM = "_clawmem_valid_from";
const VALID_TO = "_clawmem_valid_to";
const SUPERSEDED_AT = "_clawmem_superseded_at";
const FOUR_KEYS = [RECORDED_AT, VALID_FROM, VALID_TO, SUPERSEDED_AT];

const CHAIN_DIR_NAMES = ["preferences", "error-pattern-cards"];

interface Violation {
  file: string;
  entry: string;
  missing?: string;
  misalign?: string;
}

interface Summary {
  files: number;
  entries: number;
  superseded: number;
  fourKeyOk: boolean;
  alignmentOk: boolean;
  nonSuperseded: number;
  violations: Violation[];
}

function printUsageAndExit(code: number): never {
  console.error("usage: verify-bitemporal-keys.ts --workspace <dir>");
  process.exit(code);
}

function parseArgs(argv: string[]): { workspace: string } {
  let workspace: string | undefined;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--workspace") {
      workspace = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      printUsageAndExit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (!workspace) printUsageAndExit(2);
  return { workspace };
}

function listChainFiles(workspace: string): string[] {
  const files: string[] = [];
  const memoryDir = path.join(workspace, "memory");
  for (const dirName of CHAIN_DIR_NAMES) {
    const dir = path.join(memoryDir, dirName);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const full = path.join(dir, name);
      if (!fs.statSync(full).isFile()) continue;
      files.push(full);
    }
  }
  return files.sort();
}

function entryMetadata(entry: unknown): Record<string, unknown> {
  if (entry === null || typeof entry !== "object") return {};
  const meta = (entry as { metadata?: unknown }).metadata;
  if (meta === null || typeof meta !== "object") return {};
  return meta as Record<string, unknown>;
}

function entryLabel(entry: unknown, index: number): string {
  const version = (entry as { version?: unknown } | null)?.version;
  return typeof version === "number" ? String(version) : `#${index + 1}`;
}

function checkChain(filePath: string, versions: unknown[], summary: Summary): void {
  versions.forEach((entry, i) => {
    summary.entries += 1;
    const meta = entryMetadata(entry);
    const label = entryLabel(entry, i);

    const hasSeal = VALID_TO in meta || SUPERSEDED_AT in meta;
    if (!hasSeal) {
      summary.nonSuperseded += 1;
    } else {
      summary.superseded += 1;
      const missing = FOUR_KEYS.filter((key) => !(key in meta));
      if (missing.length > 0) {
        summary.fourKeyOk = false;
        summary.violations.push({ file: filePath, entry: label, missing: missing.join(",") });
      }
    }

    const validTo = meta[VALID_TO];
    if (typeof validTo === "string" && i + 1 < versions.length) {
      const successorFrom = entryMetadata(versions[i + 1])[VALID_FROM];
      if (successorFrom !== validTo) {
        summary.alignmentOk = false;
        summary.violations.push({
          file: filePath,
          entry: label,
          misalign: `${VALID_TO}=${validTo} != successor.${VALID_FROM}=${String(successorFrom)}`,
        });
      }
    }
  });
}

function main(): void {
  const { workspace } = parseArgs(process.argv);

  const summary: Summary = {
    files: 0,
    entries: 0,
    superseded: 0,
    fourKeyOk: true,
    alignmentOk: true,
    nonSuperseded: 0,
    violations: [],
  };

  const chainFiles = listChainFiles(workspace);
  summary.files = chainFiles.length;

  for (const filePath of chainFiles) {
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, "utf-8");
    } catch (err) {
      summary.violations.push({ file: filePath, entry: "-", misalign: `unreadable: ${(err as Error).message}` });
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      summary.violations.push({ file: filePath, entry: "-", misalign: `invalid JSON: ${(err as Error).message}` });
      continue;
    }
    const versions = (parsed as { versions?: unknown } | null)?.versions;
    if (!Array.isArray(versions)) {
      summary.violations.push({ file: filePath, entry: "-", misalign: "missing or non-array versions[]" });
      continue;
    }
    checkChain(filePath, versions, summary);
  }

  console.log(JSON.stringify(summary));
  process.exit(summary.violations.length > 0 ? 1 : 0);
}

main();
