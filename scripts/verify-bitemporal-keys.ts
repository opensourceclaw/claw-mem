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
// Superseded semantics align with the writer shape (v8.0.0-beta.2), judged by
// two ordered rules:
//   1. An entry carrying any seal key (`_clawmem_valid_to` /
//      `_clawmem_superseded_at`) is superseded: all four keys must be present,
//      and its `valid_to` must equal the successor's `valid_from` (fail-loud).
//   2. An entry WITHOUT seal keys that still has a successor stamped by the
//      β2 writer (successor carries `recorded_at` or `valid_from`) must have
//      been sealed at supersede time — a missing seal is the pre-8d8f9ffc V-2
//      defect class and is reported as `unsealedSuperseded`. The card chain's
//      entry 1 (creation-time archive, never sealed by the writer) is the only
//      lawful never-sealed non-tail entry and is exempt.
// Everything else (chain tails, legacy zero-key chains) counts as
// nonSuperseded and is legal.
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

type ChainKind = "preference" | "card";
type ViolationKind = "missing" | "misalign" | "unsealedSuperseded";

interface Violation {
  kind?: ViolationKind;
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
  unsealedSuperseded: number;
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

function listChainFiles(workspace: string): { file: string; kind: ChainKind }[] {
  const files: { file: string; kind: ChainKind }[] = [];
  const memoryDir = path.join(workspace, "memory");
  for (const dirName of CHAIN_DIR_NAMES) {
    const dir = path.join(memoryDir, dirName);
    if (!fs.existsSync(dir)) continue;
    const kind: ChainKind = dirName === "error-pattern-cards" ? "card" : "preference";
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const full = path.join(dir, name);
      if (!fs.statSync(full).isFile()) continue;
      files.push({ file: full, kind });
    }
  }
  return files.sort((a, b) => (a.file < b.file ? -1 : 1));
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

function checkChain(filePath: string, chainKind: ChainKind, versions: unknown[], summary: Summary): void {
  versions.forEach((entry, i) => {
    summary.entries += 1;
    const meta = entryMetadata(entry);
    const label = entryLabel(entry, i);

    const hasSeal = VALID_TO in meta || SUPERSEDED_AT in meta;
    if (!hasSeal) {
      // No seal keys: legal for chain tails, legacy zero-key chains, and the
      // card chain's creation-time entry 1 — but a β2-stamped successor proves
      // a supersede happened, so an unsealed entry there is the V-2 defect.
      const hasSuccessor = i + 1 < versions.length;
      const successorMeta = hasSuccessor ? entryMetadata(versions[i + 1]) : {};
      const successorStamped = RECORDED_AT in successorMeta || VALID_FROM in successorMeta;
      const cardFirstEntry = chainKind === "card" && i === 0;
      if (hasSuccessor && successorStamped && !cardFirstEntry) {
        summary.unsealedSuperseded += 1;
        summary.violations.push({ file: filePath, entry: label, kind: "unsealedSuperseded" });
      } else {
        summary.nonSuperseded += 1;
      }
    } else {
      summary.superseded += 1;
      const missing = FOUR_KEYS.filter((key) => !(key in meta));
      if (missing.length > 0) {
        summary.fourKeyOk = false;
        summary.violations.push({ file: filePath, entry: label, kind: "missing", missing: missing.join(",") });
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
          kind: "misalign",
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
    unsealedSuperseded: 0,
    violations: [],
  };

  const chainFiles = listChainFiles(workspace);
  summary.files = chainFiles.length;

  for (const { file: filePath, kind: chainKind } of chainFiles) {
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
    checkChain(filePath, chainKind, versions, summary);
  }

  console.log(JSON.stringify(summary));
  process.exit(summary.violations.length > 0 ? 1 : 0);
}

main();
