<!--
  claw-mem release-notes skeleton (family rule: hand-written English,
  UNIFIED-RELEASE-PROCESS). Enforced at release time by
  scripts/check-release-structure.mjs via scripts/release-idempotency.sh.

  Hard rules (fail the CI job):
    - first non-blank line: `# claw-mem <tag> — <theme>`  (tag must appear)
    - `## Highlights` is the first H2; `## Upgrade Notes` is the last H2
    - the four core H2s appear in order: Highlights → Changes → Tests →
      Upgrade Notes
    - Changes subsection heading paths MUST be expanded to the actual files
      changed for that topic (from the release diff). Placeholders such as
      `...` or `REPLACE-` are fatal at release time.
    - English only (checked separately by check-release-cjk.mjs)

  Style rules (checked by scripts/check-release-structure.mjs; the visual
  baseline is release-notes/v8.0.0.md — read it before writing new notes):
    - bullet lead: `- **<outcome phrase>** — <detail>`; bold-lead ratio >= 70%
      across bullets under Highlights / Changes / Tests / Upgrade Notes
      (fewer than 5 bullets is skipped by the gate)
    - long-line prose: do not hand-wrap paragraphs at ~80 columns; the house
      style keeps each bullet/paragraph on one line (long lines are expected)
    - disclosure section name: `### Known limitations (declared, not hidden)`
      at the end of Changes
    - Changes heading pattern: `### <Topic> (real/path-a.ts, real/path-b.ts)`,
      one topic per section
    - extra H2 sections are allowed between Highlights and Upgrade Notes —
      prefer folding them under Changes or Upgrade Notes when they fit
    - Tests section cites the measured commit sha
-->

# claw-mem v0.0.0 — Theme, a few words

> **Scope**: what this release ships, what it does not establish, and any
> "no src/ logic changes" claim, stated once here.

## Highlights

- Outcome-level bullets (3–6): what is now true after this release.

## Changes

### Topic one (REPLACE-WITH-REAL-PATHS)

What changed and the evidence for it.

### Topic two (REPLACE-WITH-REAL-PATHS-TOO)

What changed and the evidence for it.

## Tests

Measured at commit `<sha>`:

- Full suite / typecheck / gate results, with counts.

## Upgrade Notes

- Install/upgrade guidance, what is still open by design, what must not move
  (dist-tags, API freeze, etc.).
