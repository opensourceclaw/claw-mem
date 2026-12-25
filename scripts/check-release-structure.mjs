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
// Style arm (v8.0.1 C-2): only new release notes are subject to the style
// checks. Existing notes published before this arm was introduced are
// grandfathered (no retroactive failures); TEMPLATE.md is author guidance.
const STYLE_EXEMPT_FILES = new Set([
  "TEMPLATE.md",
  "v7.11.0.md",
  "v7.12.0.md",
  "v7.12.1.md",
  "v8.0.0-beta.1.md",
  "v8.0.0-beta.2.md",
  "v8.0.0-beta.3.md",
  "v8.0.0-rc.1.md",
  "v8.0.0-rc.2.md",
  "v8.0.0-rc.3.md",
  "v8.0.1.md",
]);
const STYLE_PLACEHOLDER_RE = /\.\.\.|REPLACE-/;
const STYLE_BOLD_MIN_RATIO = 0.7;
const STYLE_BOLD_MIN_BULLETS = 5;
const STYLE_WRAP_MAX_LINE = 85;
const STYLE_WRAP_MIN_RUN = 6;
const STYLE_WRAP_NON_PUNCT_RATIO = 0.8;
const SENTENCE_END_RE = /[.。!?！？;；:：,，]$/;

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

// Style arm (v8.0.1 C-2): placeholder paths in Changes headings, low
// bold-lead ratio on top-level bullets (>=5 bullets), and a non-blocking
// hard-wrap heuristic. Legacy notes are grandfathered (see STYLE_EXEMPT_FILES).
const warnings = [];
if (!STYLE_EXEMPT_FILES.has(path.basename(file))) {
  let currentH2 = null;
  let inStyleFence = false;
  let fenceMarkStyle = null;
  let bulletTotal = 0;
  let bulletBold = 0;
  let shortRun = [];
  const flushShortRun = () => {
    if (shortRun.length >= STYLE_WRAP_MIN_RUN) {
      const nonPunct = shortRun.filter((l) => !SENTENCE_END_RE.test(l.trimEnd())).length;
      if (nonPunct / shortRun.length >= STYLE_WRAP_NON_PUNCT_RATIO) {
        warnings.push(
          `possible hard-wrapped prose (>=${STYLE_WRAP_MIN_RUN} consecutive lines <=${STYLE_WRAP_MAX_LINE} chars, >=${Math.round(STYLE_WRAP_NON_PUNCT_RATIO * 100)}% without sentence punctuation)`,
        );
      }
    }
    shortRun = [];
  };

  for (const line of lines) {
    const fence = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (!inStyleFence) {
        inStyleFence = true;
        fenceMarkStyle = fence[1][0];
      } else if (line.trimStart().startsWith(fenceMarkStyle)) {
        inStyleFence = false;
        fenceMarkStyle = null;
      }
      flushShortRun();
      continue;
    }
    if (inStyleFence) continue;

    const h2Match = line.match(/^##\s+(.+?)\s*$/);
    if (h2Match) {
      currentH2 = h2Match[1];
    } else if (currentH2 !== null && headingMatches(currentH2, "Changes")) {
      const h3Match = line.match(/^###\s+(.+?)\s*$/);
      if (h3Match) {
        for (const group of h3Match[1].match(/\(([^)]*)\)/g) ?? []) {
          if (STYLE_PLACEHOLDER_RE.test(group)) {
            errors.push(
              `style placeholder: Changes heading contains an unreplaced path placeholder (${h3Match[0]}); expand to real paths from the diff`,
            );
          }
        }
      }
    }

    if (currentH2 !== null && CORE.some((name) => headingMatches(currentH2, name))) {
      if (/^- /.test(line)) {
        bulletTotal += 1;
        if (/^- \*\*/.test(line)) bulletBold += 1;
      }
    }

    if (line.trim() === "" || line.length > STYLE_WRAP_MAX_LINE) {
      flushShortRun();
    } else {
      shortRun.push(line);
    }
  }
  flushShortRun();

  if (bulletTotal >= STYLE_BOLD_MIN_BULLETS && bulletBold / bulletTotal < STYLE_BOLD_MIN_RATIO) {
    const pct = ((bulletBold / bulletTotal) * 100).toFixed(1);
    errors.push(
      `style bold-lead: top-level bullet bold-lead ratio ${pct}% (${bulletBold}/${bulletTotal}) is below ${Math.round(STYLE_BOLD_MIN_RATIO * 100)}%`,
    );
  }
}

for (const warning of warnings) {
  console.error(`style warning: ${warning}`);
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
