#!/usr/bin/env node
// v8.0.0-beta.3 — acceptance probe: version site consistency check.
// Read-only: checks that every release-carrying site in the repo (cwd = repo
// root) reports the expected version. Site list is the beta.2 acceptance
// checklist verbatim:
//   package.json · package-lock.json (root + packages[""]) ·
//   openclaw.plugin.json · src/version.ts (VERSION = "…") ·
//   dist/src/version.js (only when present, build artifact)
//
// usage:
//   npx tsx scripts/verify-version-sites.ts --expected <version>
//   node scripts/verify-version-sites.ts --expected <version>
//
// exit: 0 all sites agree · 1 mismatches found · 2 usage error

import * as fs from "fs";
import * as path from "path";

interface Mismatch {
  site: string;
  measured: string;
  expected: string;
}

interface Summary {
  expected: string;
  sites: Record<string, string>;
  mismatches: Mismatch[];
}

function printUsageAndExit(code: number): never {
  console.error("usage: verify-version-sites.ts --expected <version>");
  process.exit(code);
}

function parseArgs(argv: string[]): { expected: string } {
  let expected: string | undefined;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--expected") {
      expected = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      printUsageAndExit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (!expected) printUsageAndExit(2);
  return { expected };
}

function readText(repoRoot: string, relative: string): string | undefined {
  try {
    return fs.readFileSync(path.join(repoRoot, relative), "utf-8");
  } catch {
    return undefined;
  }
}

function readJson(repoRoot: string, relative: string): Record<string, unknown> | undefined {
  const raw = readText(repoRoot, relative);
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function versionFromJson(repoRoot: string, relative: string, summary: Summary): string | undefined {
  const doc = readJson(repoRoot, relative);
  const version = doc?.version;
  if (typeof version !== "string") {
    summary.sites[relative] = "(absent)";
    summary.mismatches.push({ site: relative, measured: "(absent)", expected: summary.expected });
    return undefined;
  }
  recordSite(summary, relative, version);
  return version;
}

function versionFromSourceFile(repoRoot: string, relative: string, summary: Summary): void {
  if (!fs.existsSync(path.join(repoRoot, relative))) return;
  const raw = readText(repoRoot, relative) ?? "";
  const match = raw.match(/VERSION\s*=\s*"([^"]+)"/);
  const measured = match ? match[1] : "(no match)";
  recordSite(summary, relative, measured);
}

function recordSite(summary: Summary, site: string, measured: string): void {
  summary.sites[site] = measured;
  if (measured !== summary.expected) {
    summary.mismatches.push({ site, measured, expected: summary.expected });
  }
}

function main(): void {
  const { expected } = parseArgs(process.argv);
  const repoRoot = process.cwd();

  const summary: Summary = { expected, sites: {}, mismatches: [] };

  versionFromJson(repoRoot, "package.json", summary);

  // package-lock.json carries the version at both the root and packages[""].
  // The site reports the root value; a divergent packages[""] gets its own
  // named mismatch so the delta is pinpointable.
  const lock = readJson(repoRoot, "package-lock.json");
  const lockRoot = lock?.version;
  if (typeof lockRoot !== "string") {
    summary.sites["package-lock.json"] = "(absent)";
    summary.mismatches.push({ site: "package-lock.json", measured: "(absent)", expected });
  } else {
    recordSite(summary, "package-lock.json", lockRoot);
    const lockPkg = (lock?.packages as Record<string, unknown> | undefined)?.[""];
    const lockPkgVersion = (lockPkg as { version?: unknown } | undefined)?.version;
    if (typeof lockPkgVersion !== "string") {
      summary.mismatches.push({ site: "package-lock.json:packages[\"\"]", measured: "(absent)", expected });
    } else if (lockPkgVersion !== expected) {
      summary.mismatches.push({ site: "package-lock.json:packages[\"\"]", measured: lockPkgVersion, expected });
    }
  }

  versionFromJson(repoRoot, "openclaw.plugin.json", summary);

  versionFromSourceFile(repoRoot, "src/version.ts", summary);
  versionFromSourceFile(repoRoot, "dist/src/version.js", summary);

  console.log(JSON.stringify(summary));
  process.exit(summary.mismatches.length > 0 ? 1 : 0);
}

main();
