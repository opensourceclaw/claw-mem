#!/usr/bin/env node
// Structure gate — release notes must follow the family skeleton.
// Family rule: devclaw/docs/protocol/UNIFIED-RELEASE-PROCESS.md. History:
// notes are hand-written per release; rc.1/rc.2 shared one skeleton and
// rc.3 drifted (extra H2 sections, different Changes heading), and nothing
// in CI noticed because there was no structural check — only the CJK gate.
// This script is the structural counterpart, run as a preflight BEFORE
// `gh release create` (fail while no release exists yet, same rationale as
// the OBS-2 CJK preflight).
//
// Rules (fail-closed):
//   1. first non-blank line is an H1 starting with "# claw-mem "
//   2. if the file basename is <tag>.md for a version-like tag, the H1 must
//      contain that tag
//   3. `## Highlights` is the first H2 and `## Upgrade Notes` the last
//   4. Highlights → Changes → Tests → Upgrade Notes appear in that order
//      (headings may carry a parenthetical suffix, e.g. "Changes (a → b)")
//   Extra H2 sections between the core ones are allowed; heading text inside
//   fenced code blocks never counts.
//
// usage: check-release-structure.mjs --file <notes-file>

import * as fs from "node:fs";
import * as path from "node:path";

const USAGE = "usage: check-release-structure.mjs --file <notes-file>";
const CORE = ["Highlights", "Changes", "Tests", "Upgrade Notes"];
const TEMPLATE = path.join("release-notes", "TEMPLATE.md");

const [flag, file] = process.argv.slice(2);
if (flag !== "--file" || !file) {
  console.error(USAGE);
  process.exit(2);
}

let notes;
try {
  notes = fs.readFileSync(file, "utf-8");
} catch (err) {
  console.error(`FATAL: cannot read notes file ${file}: ${err.message}`);
  process.exit(1);
}

// Heading extraction must ignore fenced blocks (``` or ~~~) so example
// markdown inside the notes never counts as structure.
const lines = notes.split(/\r?\n/);
const h2 = [];
let h1 = null;
let inFence = false;
let fenceMark = null;
let inComment = false;
let seenComment = false;
for (const line of lines) {
  // Leading HTML comment blocks (author guidance in TEMPLATE.md) are not
  // structure: skip them before the first heading is seen.
  if (h1 === null) {
    if (!seenComment) {
      if (/^\s{0,3}<!--/.test(line)) {
        seenComment = true;
        if (/--(!?)>/.test(line)) {
          seenComment = false;
          inComment = false;
        } else inComment = true;
        continue;
      }
    } else if (inComment) {
      if (/--(!?)>/.test(line)) {
        inComment = false;
        seenComment = false;
      }
      continue;
    }
  }
  const fence = line.match(/^\s{0,3}(`{3,}|~{3,})/);
  if (fence) {
    if (!inFence) {
      inFence = true;
      fenceMark = fence[1][0];
    } else if (line.trimStart().startsWith(fenceMark)) {
      inFence = false;
      fenceMark = null;
    }
    continue;
  }
  if (inFence) continue;
  if (h1 === null && line.trim() !== "") h1 = line;
  const m = !inFence && h1 !== null && line.match(/^##\s+(.+?)\s*$/);
  if (m) h2.push(m[1]);
}

const errors = [];
const headingMatches = (text, name) =>
  text === name || text.startsWith(name + " ") || text.startsWith(name + "(");

if (h1 === null || !h1.startsWith("# claw-mem ")) {
  errors.push(
    `first non-blank line must be an H1 starting with "# claw-mem " (got: ${JSON.stringify(h1 ?? "")})`,
  );
} else {
  const base = path.basename(file).replace(/\.md$/, "");
  if (/^v\d+\.\d+\.\d+/.test(base) && !h1.includes(base)) {
    errors.push(`H1 title must contain the tag "${base}"`);
  }
}

if (h2.length === 0) {
  errors.push("no H2 sections found");
} else {
  if (!headingMatches(h2[0], "Highlights"))
    errors.push(`first H2 must be "## Highlights" (got: "## ${h2[0]}")`);
  if (!headingMatches(h2[h2.length - 1], "Upgrade Notes"))
    errors.push(
      `last H2 must be "## Upgrade Notes" (got: "## ${h2[h2.length - 1]}")`,
    );
  let cursor = 0;
  for (const name of CORE) {
    const at = h2.findIndex((t) => headingMatches(t, name));
    if (at === -1) errors.push(`missing required H2 "## ${name}"`);
    else if (at < cursor) errors.push(`H2 "## ${name}" appears out of order`);
    else cursor = at;
  }
}

if (errors.length > 0) {
  console.error(`FATAL: release-notes structure gate failed for ${file}`);
  for (const e of errors) console.error(`  - ${e}`);
  console.error(
    `  family rule: notes follow the skeleton in ${TEMPLATE} (UNIFIED-RELEASE-PROCESS).`,
  );
  console.error(`  fix: restructure ${file}, then re-run this check.`);
  process.exit(1);
}

console.log(
  `structure gate ok: ${file} (H1 + core H2 order: ${CORE.join(" → ")})`,
);
