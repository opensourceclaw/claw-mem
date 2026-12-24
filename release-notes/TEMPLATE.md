<!--
  claw-mem release-notes skeleton (family rule: hand-written English,
  UNIFIED-RELEASE-PROCESS). Enforced at release time by
  scripts/check-release-structure.mjs via scripts/release-idempotency.sh.

  Hard rules (fail the CI job):
    - first non-blank line: `# claw-mem <tag> — <theme>`  (tag must appear)
    - `## Highlights` is the first H2; `## Upgrade Notes` is the last H2
    - the four core H2s appear in order: Highlights → Changes → Tests →
      Upgrade Notes
    - English only (checked separately by check-release-cjk.mjs)

  Soft conventions:
    - `### <Topic> (path/to/files)` under Changes, one topic per section
    - extra H2 sections (e.g. "Known limitations", dependency disclosures)
      are allowed between Highlights and Upgrade Notes — prefer folding them
      under Changes or Upgrade Notes when they fit
    - Tests section cites the measured commit sha
-->

# claw-mem v0.0.0 — Theme, a few words

> **Scope**: what this release ships, what it does not establish, and any
> "no src/ logic changes" claim, stated once here.

## Highlights

- Outcome-level bullets (3–6): what is now true after this release.

## Changes

### Topic one (`src/...`, `tests/...`)

What changed and the evidence for it.

### Topic two (`docs/...`)

What changed and the evidence for it.

## Tests

Measured at commit `<sha>`:

- Full suite / typecheck / gate results, with counts.

## Upgrade Notes

- Install/upgrade guidance, what is still open by design, what must not move
  (dist-tags, API freeze, etc.).
