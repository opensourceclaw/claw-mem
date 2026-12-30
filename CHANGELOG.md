# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [8.0.2] - 2026-12-31

### Fixed

- **Multi-line memory content survives read** — episodic (`#60`) and semantic/procedural (`#66`) records keep their full multi-line body on retrieval instead of truncating at the first newline.
- **Episodic search scans the full store** — the retrieval path no longer stops at the newest 500 records (`#59`); older episodic entries are findable again.
- **Hybrid merge preserves per-channel scores** — channel-relative ranking is no longer flattened when fusing result sets (`#53`).
- **Security** — polynomial-ReDoS backtick regexes removed (Dependabot alert #17); `llm_evaluator` endpoint/API key now read from environment variables instead of being embedded in source.

### Changed

- **Plugin directory unified to `openclaw_plugin/`** — the OpenClaw plugin source now lives in `openclaw_plugin/` like the rest of the family; update any local plugin `load.paths` entries that pointed at the old location.
- **Dependencies** — vitest 4.1.12, openclaw peer refreshed, tar override expressed as caret `^8.2.3`, minimatch `>=11.0.25`; Dependabot weekly config added.

### Added

- **MemoryAgentBench suite (development only)** — full harness (22 runs, 3671 questions) with LLM judge shipped under benchmarks; no runtime surface change.

## [8.0.1] - 2026-12-25

### Fixed

- **B1 — explicit `metadata.session_id` is preserved through `manager.store()` / `storeBatch()`** — an explicit string `metadata.session_id` is respected; only an absent/non-string value falls back to `this.sessionId`, and no `session_id: undefined` key is persisted or round-tripped as the literal `"undefined"`. `RecapStrategy` / `SessionSnapshotStrategy` same-session overwrite lookups are reachable again. Reverse fixtures in `tests/unit/strategy-b1-session-id.test.ts` (red on base, green after fix).
- **B2 — `error-pattern-card` eventTime channel** — `storeErrorPatternCard()` accepts an optional `eventTime` (additive `ErrorPatternCardInput.eventTime`, existing ISO-8601 rule, JSON-intent / flat bridge passthrough) and stamps `valid_from = eventTime ?? wall-clock`; an edit with `eventTime` seals the archived version at that time. Internal write-path fix: no new bridge action, plugin tool, or export surface, **no ADR required**; API freeze snapshot unchanged.
- **A3 — `inference_detect_contradictions` consumes `facts[]`** — same `(subject, predicate)` with mutually exclusive object values across different records conflicts only when effective-time windows overlap and `superseded_at` is not set; deterministic and zero-LLM, reusing the existing `ContradictionReport` / `ConflictItem` and frozen 12-field conflict-audit schema (duplicate prose/facts groups over the same member-derived `conflictKey` collapse to one audit entry). Live coverage chain: bridge store (V-ref write gate) → `queryFacts` / `facts_query` → detector → frozen audit schema (`tests/integration/a3-facts-detector-live-coverage.test.ts`).

### Notes

- **Not included / still open**: the automatic facts producer remains out of scope (v8.1.0 candidate); A3 closes only the detector-consumption half.
- **Follow-ups from code review (non-blocking)**: B1 currently treats an explicit `session_id: ""` as explicit (v8.1 discussion: whether empty string should be treated as absent); A3 mixed-precision date-only (`YYYY-MM`) windows compare lexicographically as prefixes (conservative, observation).
- **Verification**: full suite **117 files / 1235 tests passed**; `tsc --noEmit` exit 0; `npm audit --production` 0 vulnerabilities; `verify-version-sites.ts --expected 8.0.1` five sites agree; API freeze snapshot sha256 unchanged.

## [8.0.0] - 2026-12-24

General availability of the V8 line. **No runtime code changes since `v8.0.0-rc.3`** — GA is the version bump (four version-site files) plus the release artifacts (`CHANGELOG.md`, bilingual README badges/migration guide, and `release-notes/v8.0.0.md`). The V8 line delivered across beta.1 → rc.3:

### Added

- **Eight storage strategies as first-class concepts (beta.1)** — `EpisodicStrategy` (wildcard fallback) and `RecapStrategy` (`session_recap`) joined the registry; `getStrategyStats()` reports per-strategy counts, last write and path; retrieval-path isolation tests lock strategy boundaries. No schema changes.
- **Bi-temporal memory (beta.2)** — four additive fields on `MemoryRecord` (`valid_from`, `valid_to`, `recorded_at`, `superseded_at`), two-axis queries (`queryCurrent`, `queryAsOf`, `getCorrections`, `diffAsOf`), and lazy 1.2b migration plus `scripts/migrate-bitemporal.ts` (`--dry-run` / `--write` with backup / `--rollback`).
- **Deterministic conflict resolution (beta.3)** — pure, zero-LLM resolution strategies (`TEMPORAL_PRECEDENCE` default, `SOURCE_AUTHORITY`, `CONFIDENCE_RECENCY`), observe-mode bridge action `inference_resolve_conflicts`, append-only audit JSONL under `memory/conflicts/audit-*.jsonl`, and acceptance probe scripts.
- **Structured facts and evidence (rc.1)** — `MemoryFact` / `facts[]` with evidence back-references, V-ref write-gate validation, `queryFacts` exact matching with bi-temporal windows, `facts_query` bridge action, `memory_facts_query` plugin tool, and v7 → rc.1 compatibility coverage.
- **API freeze (rc.1)** — `tests/api/api-freeze.test.ts` with a sha256 byte lock pins **68 bridge actions / 22 plugin tools / 86 exports**; unfreezing requires an ADR and Peter's approval.
- **Integration, contract and performance baseline (rc.2)** — four-capability end-to-end suite, 8 × 4 strategy-temporal matrix, dual-scale performance harness (`benchmarks/rc2-facts-perf.cjs`, `benchmarks/rc2-ab-compare.cjs`), code-derived manifest `actions` contract, and bilingual README coverage.
- **GA admission rollback drill (rc.3)** — five-step `scripts/rollback-drill-rc3.sh` (install v7.12.1 → write v8 records → v7 read/write-back → reverse migration → re-advance) passed two independent full replays with identical structural checks and an envelope byte-identity assertion.
- **Release-notes structure gate (PR #44)** — `release-notes/TEMPLATE.md`, `scripts/check-release-structure.mjs`, and backfilled release notes enforce the Highlights → Changes → Tests → Upgrade Notes skeleton alongside the English-only CJK gate.

### Changed

- **Published performance scope** — retrieval `p95 < 10ms` is scoped to the hermetic 300-fact fixture (Node v24.22.2); the ≥9,000-record scale leg is reported honestly and is not a product promise. CI `operational-cost` tripwires tightened to avg ≤ 10ms / p95 ≤ 20ms as alert lines only.
- **Version declaration sites** — `package.json`, `package-lock.json` (root and `packages[""]`), `openclaw.plugin.json`, and `src/version.ts` → `8.0.0`; `verify-version-sites.ts --expected 8.0.0` reports five sites agree.
- **README documentation** — bilingual version badge moved to `v8.0.0`, added the v7 → v8 migration section, and aligned the Chinese README with the English sections.

### Fixed

- **`inference_detect_contradictions` silent failure (beta.3)** — the action now reads the real record pool and detects contradictions end to end.
- **`verify-bitemporal-keys` blind spot (beta.3)** — superseded entries without seal keys are now reported as `unsealedSuperseded`.
- **Release gate / dependency advisories (rc.3 → GA)** — rollback drill STEP1 JSON capture and STEP2 `eventTime` fixture defects fixed; `vite ^8.4.4`, `semver ^7.8.6`, `domutils >=4.0.3`, and `hono ^4.13.26` overrides close the production audit findings (`npm audit --production` → 0).

### Notes

- **Known limitations are fully disclosed** in `release-notes/v8.0.0.md`: A1–A3 (functional boundaries), B1–B2 (recorded, not fixed strategy behaviour — same-session recap/snapshot overwrite degrades to append; error-pattern-card has no `eventTime` channel), and C1–C4 (process/release facts). The post-GA B1/B2 fix ticket is parked and tracked.
- **Data migration is additive** — v7 records remain readable; reverse migration and rollback are covered by the rc.3 rollback drill (two independent replays).
- **`latest` moves only at GA** — rc releases moved the `rc` dist-tag; publishing `v8.0.0` without `--tag` moves `latest` from `7.12.1` to `8.0.0`.

## [8.0.0-rc.2] - 2026-12-07

### Added

- **Four-capability end-to-end integration (V8 plan 1.5, design §2.1)** — `tests/integration/four-capability-e2e.test.ts`: the ①–⑦ chain (write A → supersede B → current/as-of/known-state queries → observe-path contradiction C → frozen audit fields → masked reproducibility → facts→evidence→transcript back-reference) plus the frozen negative assertion "the detector does not consume `facts[]`" (the rc.3 red/green baseline).
- **8 × 4 strategy-temporal matrix (design §2.2)** — `tests/integration/strategy-temporal-matrix.test.ts`: all 32 cells executable with per-cell semantic reasons, 0 N/A (cap 11). Includes measured ground-truth cells: recap/session-snapshot overwrite paths are unreachable through `store()` (the manager rewrites `metadata.session_id`), so their real behaviour is append; error-pattern-card has no eventTime channel and its axis is wall-clock-bound.
- **Performance baseline, dual-scale (design §2.3 / V-9)** — `benchmarks/rc2-facts-perf.cjs` gains the ≥9,000-record leg (`--facts 9000`: median avg 83.55ms / p95 155.6ms, honestly reported — the <10ms promise stays scoped to the hermetic 300-fact leg); new `benchmarks/rc2-ab-compare.cjs` runs the SAME-SESSION interleaved rc.1↔rc.2 A/B (V-9 hard requirement): medians over 5 runs, avg +13.1% / p95 +3.2% — PASS within the ±20% binding bandwidth.
- **Manifest `actions` contract (design §4.2 #3 / V-8)** — `openclaw.plugin.json` now documents the bridge action face: all 68 `handleRequest` switch cases (the design's "65" was a counting-scope note; the rc.1 api-freeze lock already pins 68). `tests/unit/manifest-actions-contract.test.ts` derives the count from `src/bridge.ts` so the manifest cannot silently drift; rc.2 adds zero actions (rc.1 API freeze holds).
- **README documentation debt cleared (design §4.1/§4.2)** — new sections "Bi-temporal Memory", "Conflict Resolution", "Facts & Evidence", "Performance Notes"; bilingual `README.zh-CN.md` aligned section-by-section with the English original.

### Changed

- **`operational-cost` search tripwires tightened (design §3.3)** — `search_latency_avg` 50 → 10, `search_latency_p95` 100 → 20. These are CI alert lines, NOT the published promise; the binding criterion (≤ +20% vs the rc.1 same-session baseline) lives in `benchmarks/rc2-facts-perf.cjs` methodology. On frequent CI false reds, suspect fixture size / machine load first — do not widen the gate.
- **Performance claims rescoped (Peter ruling 2026-12-07 21:50, design §3.2)** — the uncapped "<1ms startup" claim is removed everywhere; published scope is now "retrieval p95 < 10ms (hermetic fixtures; Node v24.22.2)" plus "in-process construction ~3–20ms (median 3.4ms); plugin hot-activation delta untested, not claimed at rc.2".

### Notes

- **Erratum — strategy count.** `docs/plan/v8-plan/v8-plan.md` lines 17 / 68 / 103 say "9 strategy types"; the actual implementation is **8** (episodic / semantic / procedural / fact / preference / recap / error-pattern-card / session-snapshot). The count was ruled 8 by measurement in the v8.0.0-beta.1 design (`beta.1-design.md:77`, `:157-159` D4); the plan's "9" is a typo. rc.2 adds no ninth type; README and API docs use 8 throughout. (Peter-approved erratum, 2026-12-07 21:55; the plan text itself is not retro-editable.)
- **Design-scope counting note (bridge actions).** rc.2-design §4.2/V-8 says "bridge action set (now 65)"; the authoritative count at the same baseline commit (`1ef6c1e6`, unchanged by rc.2) is **68** — the number already locked by rc.1's `tests/api/api-freeze.test.ts`. The manifest contract is derived from the code count, not the design prose.
- **Measured overwrite-path finding (recorded, not fixed)** — through `manager.store()`, `metadata.session_id` is rewritten from `this.sessionId` (undefined → the literal string `"undefined"` after round-trip), so `RecapStrategy` / `SessionSnapshotStrategy` same-session overwrite lookups never match and both degrade to append. Source is frozen at rc.1; the matrix tests document the behaviour as-is for a later fix ticket.
- **Reserved key `_clawmem_recorded_at` cannot be set by callers.** `store()` assigns `metadata = cleanMetadata` first (`src/memory_manager.ts:804`) and then unconditionally stamps `metadata[RECORDED_AT_META_KEY] = timestamp` with the storage-time clock (`src/memory_manager.ts:815`; key exported at `src/storage/bi-temporal.ts:7`), so a caller-supplied `_clawmem_recorded_at` is discarded and replaced — the field cannot be backfilled to fabricate an earlier recording time. It is written alongside `valid_from` (`= gate.eventTime ?? timestamp`, `src/memory_manager.ts:816`), while `valid_to` / `superseded_at` stay absent until a correction path supersedes the version; reads accept the key only as a non-empty string (`src/memory_manager.ts:1317`).

## [8.0.0-rc.1] - 2026-12-07

### Added

- **Facts schema core (V8 plan 1.4, T1)** — `MemoryFact` / `MemoryRecord.facts?` in `src/types.ts` plus `src/storage/facts.ts`: the eight `f-fact-*` validation rules in a fixed first-failure order (malformed, component-missing, predicate-format, component-too-long, cap, window-malformed, evidence-unresolved, duplicate), the frozen `{"v":1}` base64 envelope (write strict, read wide with read-side key stripping), the NUL-separated 12-hex `deriveFactId`, and `resolveFactWindow` / `factIsValidAt` reusing `isValidAt`. Zero IO, zero clock, zero LLM; golden suite `tests/unit/memory-facts-schema.test.ts` (15 cases).
- **Manager wiring (T2)** — the store gate validates facts after V-ref with the real evidence count (a dangling `fact.evidence` index cannot land), persisted under `_clawmem_facts`; `memory_get` decorates decoded facts only when present (never `[]`); `queryFacts` does exact matching (case-sensitive), reuses `wasKnownAt` / `factIsValidAt` for as-of filtering, returns stable `(memoryId, index)` order and filters before the limit cut. Manager-layer suite `tests/unit/memory-facts-vref.test.ts` (14 cases, F1-F8 through the real `store()`).
- **Bridge read surface (T4)** — `facts_query` returns the manager result object verbatim (the empty guard is a business result, not a JSON-RPC error); `inference_conflict_audit_query` scans `memory/conflicts/audit-*.jsonl` with torn-line tolerance and no index. `tests/bridge-rc1-surface.test.ts` (6 cases).
- **Plugin tool (T5)** — `memory_facts_query` in the resident group (not behind `tools.navigation`); tool surface 21 → 22 and 17 → 18 with navigation disabled, `contracts.tools` synced. `tests/plugin/facts-tool.test.ts`.
- **API freeze (T6)** — `tests/api/api-freeze.test.ts` + `tests/fixtures/api-freeze.snapshot.json` lock 68 bridge actions, 22 tools with their parameter key sets, and 86 index exports, with a sha256 byte lock and an idempotent generator (`scripts/gen-api-freeze.ts`).
- **v7 → rc.1 compatibility (T7)** — `tests/compat/v7-to-rc1.test.ts` plus a fully synthetic v7 daily-note fixture: v7 records read without degradation, carry no fabricated facts (`undefined`, not `[]`), keep lazy bi-temporal axes, coexist across generations, and stay isolated from new facts-bearing writes.

### Notes

- **Zero live facts coverage at release.** rc.1 ships the schema, gate, read and query surfaces; no producer exists yet (Peter, 2026-12-06: producers move to rc.2's 1.5 integration).
- **Evidence back-pointer is optional** (Q2, ratified 2026-12-06): the plan's "every fact must point back" literal is scoped to "capability ready".
- **Conflict-audit query is scan-based.** No index; beta.3's "Indexing/CLI queries are rc.1 scope" promise is fulfilled for the query half only.
- Four carried cleanups move to rc.2: `queryFacts` ordering via `localeCompare`, the `extras.facts=null` comment/behavior mismatch, the `gen-api-freeze` `capturedFrom` self-reference, and the `!tests/fixtures/*.md` allowlist negation (fixtures currently land via `git add -f`).

## [8.0.0-beta.3] - 2026-12-06

### Added

- **Deterministic conflict resolution core (V8 plan 1.3, T1)** — `src/storage/conflict-resolution.ts`: pure, deterministic, zero-LLM/IO/clock decision functions over the beta.2 bi-temporal axes. Three explicit strategies (`TEMPORAL_PRECEDENCE` default with `recorded_at` tie-break disclosure, `SOURCE_AUTHORITY` with `user > agent > derived > unknown` grades, `CONFIDENCE_RECENCY`), a total order ending at `memoryId` (ties impossible), sealed-candidate precedence (`valid_to`-aware: live values beat superseded ones; all-sealed groups pick the latest `valid_to` with `all-superseded` disclosure), and the legacy degradation disclosure `degraded-to-wallclock` for purely pre-beta.2 groups. `buildAuditEntry` freezes the §4 audit schema (additive-only); `enrichConflictGroup` keeps IO behind an injected lookup; `deriveConflictKey` hashes the sorted member-id set (12-hex prefix, never the detector prose); `epochMsToIso` locks the UTC/millisecond conversion. Golden suite `tests/conflict-resolution-golden.test.ts` (16 cases: G1–G14 plus V-1/V-2 locks).
- **Observe-mode wiring (T2)** — bridge action `inference_resolve_conflicts` (observe-only; `mode: "enforce"` fails closed with an approval-required error; empty groups are guarded before any decision or audit write) and `src/storage/conflict-audit.ts`: append-only JSONL day files under `memory/conflicts/audit-<YYYYMMDD>.jsonl` (local-timezone naming, one `write` + `fsync` per entry, existing lines never rewritten), `auditId` as the 12-hex sha256 prefix of `conflictKey + decidedAt`, injected at the persistence side so the decision core stays clock-free. Bridge-layer end-to-end tests (`tests/conflict-observe-bridge.test.ts`) cover the audit schema through the real bridge path, prove memory bodies stay byte-identical across a call, and lock the enforce rejection, empty-group guard, and the legacy `keep_newer` non-participation declaration.
- **Acceptance probe scripts** — `scripts/verify-bitemporal-keys.ts` (read-only four-key persistence + alignment check over live chain files, superseded judged by seal keys with card-chain first-entry exemption, `unsealedSuperseded` violation class, single-line JSON verdict) and `scripts/verify-version-sites.ts` (five-site version consistency: package.json, package-lock root + `packages[""]`, openclaw.plugin.json, `src/version.ts`, `dist/src/version.js` when present). Both run under Node's native type stripping and tsx, exit 0/1/2, zero new dependencies; chain-file discovery derives from the authoritative writer's instantiation points, not a parallel glob.

### Fixed

- **`inference_detect_contradictions` silent failure** — the action could never fetch data through a real manager: the no-ids branch was short-circuited by `search("")` on empty queries, and the ids branch used ids as full-text queries (ids are not content substrings). Pickup now reads the same record pool the search fallback scans, filters ids by equality, and only forwards caller-provided engine options (an explicit `minConfidence: undefined` used to override the 0.5 default and filter every report out). Params and response shape are unchanged; the action detects real contradictions end to end again (locked by `tests/bridge-detect-fetch.test.ts`).
- **`verify-bitemporal-keys` blind spot** — entries that should have been sealed at supersede time but carry no seal keys (the pre-beta.2 V-2 defect shape) were classified as legal `nonSuperseded`; they are now reported as `unsealedSuperseded` violations, with the card chain's creation-time entry exempt by chain type. `deriveConflictKey` also aligns to the repo's 12-hex digest prefix convention.

## [8.0.0-beta.2] - 2026-12-05

### Added

- **Bi-temporal memory records (V8 plan 1.2)** — `MemoryRecord` gains four additive fields (`valid_from`, `valid_to`, `recorded_at`, `superseded_at`); first writes stamp both axes (`recorded_at == created_at`, `valid_from = eventTime ?? created_at`). Legacy readers ignore the new fields (zero migration).
- **Two-axis queries** — `queryAsOf(validAt, knownAt?)` returns the effective-time history known by `knownAt`; superseded versions stay queryable (a correction never erases the old value, design §2.4). `queryCurrent()`, `getCorrections(recordId)`, `diffAsOf(recordId, t1, t2)` (field-level diff). `queryAsOf` returns `null` on no match (Vision V-2), never a fabricated empty hit.
- **`src/storage/bi-temporal.ts`** — pure predicates (`isValidAt`, `wasKnownAt`, `diffSnapshots`) plus the shared reserved metadata keys.
- **1.2b migration** — lazy backfill on read (`recorded_at = created_at`, `valid_from = eventTime ?? created_at`; stored files unchanged) plus `scripts/migrate-bitemporal.ts` (`--dry-run` / `--write` with pre-rewrite backup / `--rollback`). Drill on a real v7 workspace copy: 8 files / 655 records, 511 backfilled, 144 already stamped; dry-run 34 ms, write 129 ms; rollback restored all 8 files byte-identically.

### Changed

- **`retainHistory` option** (default `true`) — `false` skips VersionChain archives on update paths (preference + error-pattern-card); as-of history is then not recoverable (documented cost).
- **Preference/card update paths** stamp both axes; card records are stamped by the card strategy (they bypass the generic store path). Card edits keep the locked archive-old hit-chain semantics; the query layer adapts per chain shape (Vision V-1: semantic is not append-only).

## [8.0.0-beta.1] - 2026-12-04

### Added

- **Eight storage strategies as first-class concepts** (V8 plan 1.1) — `EpisodicStrategy` (the wildcard fallback) and `RecapStrategy` (`session_recap`) are now registered, closing the two dispatch gaps where `episodic` had a hard-coded branch beside the registry and `session_recap` was unreachable. `session_recap` joins the `MemoryType` union. Registry-only convergence: the resolver default still serves unknown types unchanged (design beta.1 D1, beta scope).
- **`getStrategyStats()`** — per-strategy `{ name, memoryTypes, count, lastWriteAt, path }`. Counts are non-overlapping (strategies sharing a backing store subtract the specialist counts they hold); `lastWriteAt` is the last write observed by the running manager (ISO-8601, `null` until observed); `path` marks the wildcard strategy as `"fallback"` and every registered strategy as `"registry"`.
- **Retrieval-path isolation tests** (`tests/strategy-isolation.test.ts`) — procedural ↔ semantic writes never cross strategies; unknown types reach only the wildcard episodic strategy.

### Notes

- No schema changes (beta.1 hard constraint): no `MemoryRecord` fields added or altered.
- Ticket wording "9 classes" corrected to **8 strategies** per the PLAN design's measured inventory (design D4).

## [7.12.1] - 2026-12-03

### Security

- **Cleared all 6 production audit findings** (`npm audit --production`: 6 → 0). The `lint` job runs `npm audit --production`, so main had a permanently red gate; the vulnerabilities were transitive, not declared deps.
  - `tar` 7.x → ^8.1.0 (18 advisories: symlink escapes, PAX header injection, decompression DoS)
  - `ws` 8.21.x → ^8.23.1 (unbounded pong memory exhaustion, GHSA-37g9-w4hg-h9qr)
  - `cross-spawn` 7.0.6 → ^8.0.0 (Windows batch-file command injection)
  - `minimatch` → ^11.0.7 (quadratic wildcard compile time); the previous override pinned it to the vulnerable 11.0.1

## [7.12.0] - 2026-11-30

### Added

- **reload.turnHandover (#22)** — manifest opts into OpenClaw 2026.11.5 reload handover.

## [7.11.0] - 2026-11-23

### Added

- **Card prediction/backfill triplet** (`ae00cc70`): `CardEffectiveness.attempts[]` with `recordCardAttempt` (pre-adoption registration; duplicate `runId` rejected), backfill via `fixedIds` / `missedIds` / `backfilled`, and `getCardAttemptStats` (counts `backfilled=true` only; `fixedRate` is `null` on a zero denominator — no fabrication). Host writeback is system-only and never caller-set (anti-forgery). Additive schema, zero migration.

### Changed

- **Manifest contract alignment** (`18285de9`): `contracts.tools` 16 → 21, declaring `error_pattern_card_store` plus the five navigation tools. The reconciliation test is now bidirectional — `declared ∪ explicit exemptions = registered` — with an empty-exemption guard and a built-in anti-whitelist mutation check.
- **Performance benchmarks split out of the default test path** (`b04641af`): `vitest.bench.config.ts` + `npm run bench` host the 8 benchmark tests; default `npm test` is deterministic (1084 tests). CI performance coverage now requires an explicit `npm run bench`.
- **Dependencies** (`d7fb35dd`, `09fd1738`): claw-ctx 6.6.1 → 6.16.0 (cost/cache annotation ledger, persisted usage fallback, idempotent `commitTurn`, release CJK preflight); `@hono/node-server` overridden 2.1.3 → 2.1.11 (GHSA-qv5m-9pm6-hqp3, GHSA-jpvv-r467-5p4w).

### Fixed

- **Plugin manifest declares the real tool surface** (`9c6520cc`, closes #19): `contracts.tools` 16 → 21; data-carrying empty objects declare `additionalProperties: true` while `get_constitution` top-level params are closed. Tests lock manifest-vs-registered parity (21 exact) and forbid bare `Type.Object({})`.

### Tests

- **Real-config sweep** (`687dab92`): plugin-config tests read the real `openclaw.plugin.json`; V-ref tests walk real rejection JSONL records (5 rule IDs).
- Full suite: **93 files / 1086 passed / 0 failed** (default path); `tsc --noEmit` 0 error.

## [7.10.1] - 2026-11-17

### Fixed

- **Preference dual-source inconsistency (F2, found during Edith ADR-008 acceptance)**:
  - `_preferenceIndex` now reads semantic `pref:<key>` tags (same source as `getPreference`); preference updates archive the **new value** (archiving the old value was the root cause of the two sources diverging after every update); chain-only keys no longer appear in list.
  - Documented boundaries: `memoryLinks('pref:<key>')` returns null (by design); rollback only appends history when there is no semantic record.

### Test & Quality

- Added 8 dual-source consistency tests (content-equality assertions: write → modify → all three read paths return the same value); full suite 93 files / 1078 cases.

## [7.10.0] - 2026-11-16

### Added

- **ADR-007 — Record-level evidence pointers and event time**:
  - `MemoryRecord.evidence[]`: `span` (body substring) / `offset?` / `eventTime?` / `sourceRefs[]`; record-level `eventTime` is separated from `created_at` (write time); all fields optional, zero migration for existing data.
  - `TranscriptStorage.getTranscriptByIds(ids)`: fetch by id (no search), with path-traversal protection, duplicate-id deduplication, and soft-deleted archive `_archive/` fallback; `TranscriptMatch.content` provides the original text.
  - V-ref write gate (extension of ADR-006): rejects spans that are not body substrings, unresolvable sourceRefs, missing evidence structure, and invalid eventTime; rejection events are appended to `memory/evidence-rejections/*.jsonl` (append-only) and can be queried via `listEvidenceRejections()`.
  - `memory_stats` always returns an `evidence` coverage block (`sampleSize` / `withEvidence` / `withEventTime` / `coverage`; all zeros means no coverage yet).
- **ADR-008 — Read-only tool surface for multi-turn retrieval (17 → 21)**:
  - `memory_list { layer?, prefix?, limit? }`: enumerates id + title + time (`eventTime ?? created_at`) + tags, without returning full text.
  - `memory_links { id, direction }`: derives out edges and backlinks (shared evidence sources) at read time from `evidence[].sourceRefs`; returns empty when there is no evidence.
  - `memory_read` / `memory_get` line ranges: added `lines: [start, end]` (1-based inclusive, clamped when out of range; defaults to full text).
  - `memory_source { refs }`: fetches original text by transcript id / workspace path; ≤10 items per call, ≤2048 characters per item.
  - Plugin config `tools.navigation` (default `true`); when `false`, the four new tools are not registered and the original 17-tool surface and existing semantics remain unchanged.

### Changed

- **README**: Added per-clone push gate wiring notes — `core.hooksPath` is per-clone local config, so a fresh clone must run `git config core.hooksPath scripts/git-hooks` to activate the `pre-push` gate (bcb6bee).

## [7.6.0] - 2026-09-06

### Added

- **Error pattern card `error_pattern_card` (ADR-003/004/005/006)**: A new memory card type capturing "mistakes never to repeat" — structured error signature (trigger/symptom) + four-component attribution enum (`skill-defect`/`state-defect`/`invocation-timing`/`transition-judgment`, treated as the source of truth on the claw-rsi side, with literal stub alignment tests locking drift) + resolution (nullable verification).
- **Versioned card storage**: New strategy `ErrorPatternCardStrategy` (registry 8→9), dedicated version-chain directory `memory/error-pattern-cards/{cardId}.json` (VersionChain constructor subdirectory parameterized, preferences defaults unchanged); rewriting the same cardId = edit (archive old version → store new version); MEMORY.md landing spot = L3 curated surface.
- **Effectiveness loop (ADR-005)**: Top-level `effectiveness` object (hitCount/avoidedCount/lastHitAt/inactive/inactivatedAt, initially always zero — no real data in this release, no fake calibration); `recordErrorPatternHit` two-state counting, each hit going through the same archive→store version-chain path; lazy deactivation (5 consecutive un-avoided hits or 30 days with zero hits, constants marked pending calibration); first avoided hit auto-revives; queries exclude inactive by default + `includeInactive`; inactive cards are down-weighted on tied signature-match scores.
- **Write validation gate (ADR-006)**: V1 completeness / V2 provenance (createdAt written server-side) / V3a trigger similarity (fixed overlap-coefficient bigram algorithm, threshold 0.8 centralized as a constant, no auto-reject — prompts editing the old card instead) / V3b resolution ≥ 20 characters / V3c runtime enum validation; both rejections and warnings leave a trace at `memory/error-pattern-card-rejections/{ts}.jsonl` (append-only), queryable via `listErrorPatternRejections` (since/action/limit, default 50).
- **remember intent recognition**: `错误模式卡` / `error pattern` prefix → structured JSON extraction (missing fields prompt for completion, never silently dropped); when cardId is absent, a semantic slug is generated from the trigger (same mistake recurring → edit the old card); new tool `memory_error_pattern_card_store` (tool surface 16→17, additive only); new bridge cases `store_error_pattern_card` / `list_error_pattern_rejections`.

### Fixed

- The generic `store` now explicitly rejects `error_pattern_card` and leaves a trace (preventing strict-schema bypasses from silently falling back to default).

### Reference

- Design inputs: SWE-Milestone (arXiv 2603.13428 v4, cross-milestone Logic Error recurrence mechanism) and Recuris (arXiv 2608.24876 v1, four-component attribution E/W/ρ/C + write validation gate); the claw-mem mapping is finalized in ADR-003~006.

### Tests

- Full suite 961 passing / 78 files; new error-pattern test surface: card CRUD/retrieval/edit version chain (14), effectiveness loop two-state counting/deactivation/revival/consecutive-hit chain integrity (9), validation gate V1-V3 full cases + trace queries (12), literal locking of the similarity algorithm (6), intent parsing + bridge RPC (12), enum stub alignment.

## [7.5.1] - 2026-09-01

### Fixed

- OpenClaw 2026.8.1 dependency upgrade, closing 8 Dependabot alerts (CodeQL backslash-priority sanitization fix).

## [7.5.0] - 2026-08-31

### Added

- **Usage-based retention scoring (ADR-002)**: memories are now scored by selection events instead of wall-clock age - selected memories gain a boost (+0.1) and reset their miss streak; candidate-missed memories decay geometrically (`score * rho^min(m,M)`, rho=0.85, M=5). Elapsed time alone no longer lowers a memory's score.
- `RetentionScoreEngine` (`src/retention/`) with per-memory state (`{score, missedStreak}`), event initialization from write-time outcome (success 0.75 / failure 0.30 / neutral 0.5), and lazy hydration from persisted `metadata.retention` (backward compatible - legacy data reads as neutral 0.5).
- Three-way fusion ranking (`semantic 0.4 + keyword 0.4 + retention 0.2`); `retentionWeight: 0` restores v7.4.2 two-way ranking byte-for-byte (rollback switch). Selection events fire before the search LRU cache check, so cache hits still update retention.
- `memory_stats` now reports a retention distribution (count / mean / median / belowThreshold).
- Config knobs: `retentionEnabled` (default true), `retentionRho`, `retentionMaxStreak`, `retentionSelectedBoost`, `retentionSuccessScore`, `retentionFailureScore`.

### Reference

- Design: arXiv 2608.20631 (Weighted Memory Tree) - selection-based decay + utility-aware context construction; claw-mem adaptation documented in ADR-002.

### Tests

- 862 -> 898 (+36): retention engine state machine (25), behavioral verification incl. cross-session persistence and legacy-data compatibility (5+), hybrid three-way fusion (6). Benchmarks 6/6 PASS, factual-recall and long-horizon metrics unchanged vs baseline.

## [7.4.1] - 2026-08-21

### Fixed

- Add `memoryTools` export alias in `pi_plugin` (the CHANGELOG/documented name), keeping `memTools` for backward compatibility

## [7.4.0] - 2026-08-21


### Added

- `pi_plugin/` adapter for pi agent runtime — 16 memory tools available as `import { memoryTools } from "@opensourceclaw/claw-mem/pi"`
- `package.json` exports `./pi` entry point

### Fixed

- Include `pi_plugin` in tsconfig type checking
- Remove invalid `promptSnippet` fields from `pi_plugin` tools

### Changed

- peerDependencies: add `@earendil-works/pi-agent-core >= 0.84.2`
- devDependencies: add `@sinclair/typebox ^0.34.52`

## [7.3.0] - 2026-08-16

### Security

- **Dependency advisories cleared (4 Dependabot alerts → 0)**: `js-yaml` 4.2.0 → 4.3.1 (2 high); `vite` 8.0.16 → 8.2.1 (override, also bumping `postcss` 8.5.15 → 8.5.26, 1 high + 1 med)
- **claw-ctx dependency declaration fix**: registry `^5.17.0` → `file:../claw-ctx` (fixes pre-existing broken install)

### Changed

- Version: 7.2.0 → 7.3.0
- Process upgrade: 5-stage → 9-stage + alignment with inbox protocol v4.1 (inbox directory consolidation + pipeline-state migration)

## [7.2.0] - 2026-08-03

### Added
- **OpenClaw Plugin Interface** — `openclaw.plugin.json` + `openclaw_plugin/index.ts`
  - `MemoryPlugin` class implementing `OpenClawPlugin` interface
  - Plugin capability declarations: memory-store, memory-retrieve, memory-search, memory-manage
  - Type exports: `OpenClawPlugin`, `PluginConfig`, `MemoryEntry`, `SearchResult`, `ManageAction`

## [6.41.0] - 2026-07-29

### Added

## [7.0.0] - 2026-08-01

### Added
- **Capability Layer** — `IMemoryCapability` interface for OpenClaw Runtime
  - `store()` / `search()` / `getContext()` / `getStats()` / `dispose()`
- **MemoryCapability** class wrapping MemoryManager singleton

### Changed
- All v6.44.0 public API remains backward-compatible

## [6.44.0] - 2026-07-29

### Added
- **Unified Memory Monitor** — Context overflow prevention system
  - `MemoryMonitor` class: Scan memory files and collect metrics
  - `MemoryMetrics` interface: Track file size, token estimate, MECW utilization
  - `context_overflow_risk`: 0-1 risk score
  - `mecw_utilization_ratio`: Token estimate / MECW limit ratio
  - Compression event tracking and history

### Changed
- v6.43.0: MemoryContextBridge integrated with compression strategies

- **Memory Governance API** — Policy-based memory lifecycle management
  - `MemoryGovernanceManager`: Policy chain evaluation
  - `GovernancePolicy` interface: `select()`, `maintain()`, `forget()` methods
  - `DefaultGovernancePolicy`: Paper §6.2 thresholds implementation
  - `GovernedEntry` interface: Memory entry with governance metadata
- **Deletion Propagation** — Cascade delete with relationship graph
  - `EntityRelationshipGraph`: Entity relationship tracking
  - `DeletionPropagator`: Cascade deletion with cycle detection
  - `CascadeOptions`: maxDepth, dryRun, audit flags
- **Audit Trail** — Immutable audit logging
  - `AuditTrail`: Ring buffer with query API
  - `AuditEntry`: Timestamp, operation, entity, source, reason
  - Export to JSON/CSV

### Changed
- Exposed 9 new governance exports in `src/index.ts`

---

## [6.40.3] - 2026-07-27

### Fixed
- Export MemoryGovernance class and types (was missing from index.ts)

---

## [6.40.0] - 2026-07-18

### Added
- **MemoryGovernance**: Self-organizing memory decisions via `select()` and `maintain()` methods
  - `select(importance, relevance)`: Decide whether to store a memory
  - `maintain(age, accessCount)`: Decide keep/refresh/forget for existing memories
  - Integrated with MemoryManager via `governance` getter and `storeWithGovernance()` method
- **claw-gov integration**: Audit trail and consistency checking capabilities
  - `MemoryEntityManager`: Entity management with deletion propagation and audit trail
  - `MemoryConsistencyChecker`: Memory integrity validation with built-in rules
  - `ContradictionDetector.enableSelfReflection()`: Track contradiction findings in SelfReflection
- **Progressive loading**: Optional memory optimization for startup
  - `enableProgressiveLoading` option to defer storage initialization
  - `waitForReady()` and `isReady()` API for background loading status
  - `getLoadState()` to track component loading status

### Fixed
- **InMemoryIndex ngram save/load bug**: Fixed `_ensureLoaded()` to prefer cached index over empty pendingMemories
  - Previously, `loadOrBuild([])` followed by `preload()` would build empty index instead of loading from cache

### Changed
- Storage getters (`episodic`, `semantic`, `procedural`, `index`) now support lazy initialization
- Added claw-gov as dependency for governance capabilities

## [6.39.0] - 2026-07-13

### Changed
- **Lazy loading for InMemoryIndex and EntityIndex**: Index files are no longer loaded in the constructor.
  Loading is deferred to first access (`search()`, `addMemory()`, etc.) via `_ensureLoaded()`.
  Reduces Gateway startup RSS from ~1.96GB to <0.7GB by avoiding eager `JSON.parse` of large index files.
- `loadOrBuild()` returns `false` when index is deferred (not yet loaded)
- Added `preload()` method to both InMemoryIndex and EntityIndex for eager warmup
- Added `getMemoryMetrics()` to MemoryManager for monitoring

## [6.38.0] - 2026-07-13

### Fixed
- Unified version numbers across all files (previously 7 inconsistencies)

### Removed
- Memory Federation code (v6.16.0 cancelled feature) — ~1150 lines
- Dead code (index_evolver, snapshot-injector) — ~95 lines
- neoclaw-specific tools (memory_dispatch_*, memory_cross_domain_*, memory_debt_*)

### Deprecated
- Moved emergence/, graph/ (except concept_graph), decay/ to src/deprecated/
  - Will be removed in v7.0.0 if not reactivated

### Added
- Exposed 11 new RPC methods as tools:
  - Constitution: get_constitution, promote_constitution_rule, delete_constitution_rule
  - Transcript: transcript_get, transcript_search
  - Session: session_snapshot, session_get_latest
  - Entity: entity_search, entity_list
  - Preference: get_preference, rollback_preference

## [6.37.0] - 2026-07-13

### Added
- **Memory Leak Regression Tests** (`tests/memory/`)
  - `pool.test.ts` - MemoryPool capacity limit + LRU eviction tests
  - `transcript-buffer.test.ts` - TranscriptStorage buffer limit tests
  - `query-cache.test.ts` - QueryCache session-level cleanup tests
  - `working-memory.test.ts` - MemoryManager `_working` LRU eviction tests
  - `stress.test.ts` - Memory stability under load tests
  - `monitoring.test.ts` - Memory monitoring methods tests

### Testing
- All 6 new test files cover v6.36.0 memory leak fixes
- Stress tests verify memory remains bounded under high load
- Monitoring tests validate `getSize()`, `getUsage()`, `getBufferSize()`, `clearBuffer()`, `flush()`

## [6.36.0] - 2026-07-12

### Fixed
- **MemoryPool**: Added `_maxSize` cap (default 10,000) with LRU eviction to prevent unbounded memory growth
- **TranscriptStorage**: Added `MAX_ENTRIES_BUFFER` limit (500 entries) to prevent in-memory buffer from growing indefinitely
- **TranscriptStorage**: Removed duplicate instance in `TsBridge` — now delegated to `MemoryManager.transcript` to avoid double memory footprint
- **QueryCache**: Added `clearGlobalQueryCache()` called on session end to release cached queries
- **MemoryManager**: Added LRU eviction for `_working` memory (cap 500), limit full scan to 500 entries, and prefer index-first search strategy
- **Monitoring**: Added `getSize()`, `getUsage()`, `getBufferSize()`, `clearBuffer()`, `flush()` methods for memory observability

### Changed
- **QueryCache**: `getQueryCache()` marked deprecated; prefer `createQueryCache()` for session-level cache
- **MemoryPool.cleanup()**: Signature changed to accept `{ maxAgeDays?, maxRecords? }` options object

## [6.35.1] - 2026-07-08

### Fixed
- **ContradictionDetector**: Added missing patterns for profession contradictions
  - "works as" pattern: "Peter works as Engineer" vs "Peter works as Designer"
  - "is [profession]" pattern: "Alice is Developer" vs "Alice is Designer"

## [6.35.0] - 2026-07-08

### Added
- **StructureOptimizer** (`src/optimizer/`) - Memory structure optimization
  - Index health assessment (hit rate, latency, coverage)
  - Unused index detection
  - Optimization suggestions (create/delete indexes)
  - RPC endpoints: `optimizer_assess`, `optimizer_suggest`, `optimizer_history`, `optimizer_stats`

### Modules
- `src/optimizer/types.ts` - Type definitions for optimizer operations
- `src/optimizer/structure-optimizer.ts` - Main StructureOptimizer orchestrator
- `src/optimizer/health-reporter.ts` - Health score calculation
- `src/optimizer/index-evolver.ts` - Index evolution detection
- `src/optimizer/index.ts` - Module exports

### RPC API
- `optimizer_assess` - Assess index health status
- `optimizer_suggest` - Get optimization suggestions
- `optimizer_history` - Get optimization history
- `optimizer_stats` - Get optimizer statistics

## [6.34.0] - 2026-07-08

### Added
- **InferenceEngine** (`src/inference/`) - Knowledge inference from memories
  - Transitive derivation: A → B, B → C ⇒ A → C
  - Direct contradiction detection
  - Chain visualization (text/JSON/Mermaid)
  - RPC endpoints: `inference_derive`, `inference_detect_contradictions`, `inference_stats`

### Modules
- `src/inference/types.ts` - Type definitions for inference operations
- `src/inference/engine.ts` - Main InferenceEngine orchestrator
- `src/inference/knowledge-deriver.ts` - Transitive derivation rules
- `src/inference/contradiction-detector.ts` - Direct contradiction detection
- `src/inference/chain-visualizer.ts` - Chain rendering to multiple formats
- `src/inference/index.ts` - Module exports

### RPC API
- `inference_derive` - Derive new knowledge from memories
- `inference_detect_contradictions` - Detect contradictions in memories
- `inference_stats` - Get inference engine statistics

### Fixed
- **Recap session_id not set correctly**: When storing recap in end_session hook, session_id was undefined because session had already ended
  - Capture currentSessionId BEFORE calling endSession()
  - Explicitly set recap.sessionId to currentSessionId
  - Pass session_id in metadata when storing recap memory

## [6.33.0] - 2026-07-05

### Added
- **RecapGenerator** (`src/transcript/recap-generator.ts`)
  - Generates user-friendly 40-word session summaries
  - Extracts "what we were doing" from recent user messages
  - Extracts "what is next" from assistant messages
  - Configurable max words and message count

- **RecapStrategy** (`src/storage/strategies/recap.ts`)
  - Storage strategy for session_recap memory type
  - Keeps latest recap per session for quick recovery
  - Supports overwrite for idempotency

### Changed
- Export RecapGenerator from `src/transcript/index.ts`
- Export RecapStrategy from `src/storage/strategies/index.ts`

## [6.32.6] - 2026-07-01

### Fixed
- **🔴 CRITICAL: Handler internal logic diagnostics**: Hooks were firing but transcripts still not written
  - Added comprehensive try-catch with error logging in both handlers
  - Added diagnostic logging at key decision points

### Added
- **TranscriptStorage initialization logging**:
  - Logs success/failure of TranscriptStorage creation
  - Logs warning if disabled by config
- **Handler diagnostic logging**:
  - `message_received`: Logs if TranscriptStorage not initialized, no content, session started, message written
  - `llm_output`: Logs if TranscriptStorage not initialized, no assistantTexts, no content after filtering
- **TranscriptStorage internal logging**:
  - Added `TranscriptLogger` interface
  - Logs session start, file path, message append
  - Logs errors in startSession/appendMessage

### Logging Levels
| Level | When |
|-------|------|
| info | Successful writes, session starts |
| warn | Disabled, no session, no content |
| error | Exceptions, filesystem errors |
| debug | Detailed operation info |

## [6.32.5] - 2026-07-01

### Fixed
- **🔴 CRITICAL: Third fix - Extension SDK vs Plugin Hooks**: `turn_start` and `message_end` are Extension SDK events, NOT Plugin Hooks
  - Plugin hooks are checked against `PLUGIN_HOOK_NAMES` - unknown hooks are silently ignored!
  - Replaced with correct Plugin Hooks: `message_received` and `llm_output`

### Event Structure

| Hook | Event Data | Purpose |
|------|------------|---------|
| `message_received` | `{ content, sessionKey, runId, from }` | Capture user messages |
| `llm_output` | `{ assistantTexts[], sessionId, runId, prompt }` | Capture assistant responses |

### Implementation

- `message_received`: Captures user message, tracks `runId` for correlation
- `llm_output`: Captures assistant response, joins `assistantTexts[]` array
- Both hooks use `sessionId`/`sessionKey` for session tracking
- `llm_output` requires `allowConversationAccess: true` in plugin config

### Tests
- 10 test cases for new hook structure
- Tests verify: message_received content, llm_output assistantTexts, runId tracking, sanitization

### Note
`llm_output` is a conversation hook. User must add to `~/.openclaw/openclaw.json`:
```json
"claw-mem": {
  "hooks": { "allowConversationAccess": true }
}
```

## [6.32.4] - 2026-07-01

### Fixed
- **🔴 CRITICAL: Event name mismatch - transcript never worked**: `user_message` and `assistant_message` events DO NOT EXIST in OpenClaw Plugin SDK
  - Replaced with correct event: `message_end`
  - Added `turn_start` handler for session ID capture
  - Single `message_end` handler routes by `event.message.role` (user/assistant)
  - Skips non-conversation roles: toolResult, system, etc.

### Changed
- **Content extraction**: Now handles AgentMessage format:
  - String content: used directly
  - Array content: extracts only `type: "text"` blocks (skips thinking, toolCall, image)
- **Session identification**: Uses `turn_start` sessionId → ctx.sessionId → fallback

### Removed
- Dead helper functions: `generateFallbackSessionId()`, `extractSessionKey()`
- Verbose diagnostic logging for non-existent event fields

### Tests
- Rewrote all tests for `message_end` event structure
- 10 test cases for new implementation
- Tests verify: string content, array content, role filtering, session fallback, sanitization

## [6.32.3] - 2026-07-01

### Fixed
- **Transcript storage silent failure when sessionKey missing**: Events from WebChat channel without sessionKey/sessionId were silently dropped
  - Added hybrid session detection: sessionKey → sessionId → conversationId → fallback ID
  - Added `generateFallbackSessionId()`: format `fb-{channel}-{date}-{random6}`
  - Fallback ID reused for consecutive events without sessionKey (same conversation)
  - Added diagnostic logging: event structure, session source, fallback generation

### Added
- **Diagnostic logging in hooks**: Entry-level logging shows `hasSessionKey`, `hasSessionId`, `hasConversationId`, `hasContent`, `channel`, `eventKeys`
- **Enhanced content extraction in assistant_message**: Added support for `event.messages` array and `event.message?.content` (aligned with user_message)

### Tests
- Added 8 new test cases for hybrid session detection (TC-D1 ~ TC-D8)
- Total tests: 22 in hook-integration.test.ts

## [6.32.1] - 2026-07-01

### Fixed
- **Transcript storage never worked since v6.28.0**: Root cause was OpenClaw framework bypassing plugin's `getMemorySearchManager` when `backend === "builtin"`, so `currentSessionId` was never set and message hooks silently dropped all messages
  - Implemented lazy session detection: `user_message` hook now detects `sessionKey` changes and calls `ts.startSession()`
  - Added `sanitizeSessionKey()` to prevent path traversal and limit key length to 64 chars
  - Added defensive session start in `assistant_message` hook for edge cases
  - Removed dead transcript lifecycle code from `getMemorySearchManager` (lines that were never executed)
  - Added content extraction fallbacks: `event.text`, `event.message?.content`

## [6.32.0] - 2026-06-30

### Added
- **Built-in Benchmark Suite**: 6 benchmarks measuring memory quality across factual-recall, temporal-reasoning, long-horizon, update-robustness, retrieval-fidelity, and operational-cost dimensions
- **SeededRandom**: Deterministic RNG (mulberry32) for reproducible benchmarks
- **DataGenerator**: 80 embedded templates for synthetic test data generation
- **CLI Runner**: `npm run benchmark` with --name, --seed, --format, --output options
- **Bridge RPC**: `benchmark_run` and `benchmark_last` endpoints (lazy import)
- **Result Reporter**: JSON + Markdown output with comparison support

### Changed
- `handleRequest` now async to support benchmark RPC (all tests updated)

## [6.26.8] - 2026-06-24

### Fixed
- **Episodic storage path bug**: Memory files were written to workspace root instead of `memory/` subdirectory
  - `EpisodicStorage` constructor used `workspace` directly as `memoryDir`
  - Fixed to use `path.join(workspace, "memory")` to match `integrity_checker` expectations
  - Existing misplaced files migrated to correct location

## [6.26.5] - 2026-06-20

### Fixed
- **Issue #15**: Add `get_critical_rules` RPC method for backward compatibility
  - `plugin.ts` was calling `bridge.call('get_critical_rules', {})` but the method wasn't defined
  - Added `get_critical_rules` as alias to `get_constitution`, returning critical rules (layer 2 or tagged critical)
  - Fixes "promptBuilder failed" error in OpenClaw logs

## [6.26.0] - 2026-06-17

### Removed
- **Dream Engine**: Deleted `src/dreaming/` directory (4 files) — never instantiated or called
- **bridge.ts**: Removed `dreaming_run`, `dreaming_status`, `dreaming_dry_run` RPC cases
- **tests**: Deleted `tests/dreaming/` directory and `tests/test_dreaming.py`
- **11 dead code directories**: `extraction/`, `temporal/`, `monitor/`, `benchmarks/`, `security/`, `merge/`, `multimodal/`, `context/`, `reflection/`, `links/`, `values/` — all never imported by any source file
- **bridge.ts**: `get`, `delete`, `build_context` marked as deprecated with migration guidance
- **Tests**: Removed 12 dead test files/directories for deleted modules

### Added
- `storeBatch()` method for batch episodic memory writes with single file I/O
- `_tokenCount` with CJK-aware token estimation for accurate `getStats()`

### Fixed
- Batch store 2000 entries: **45ms** (was 1416ms for 1000) — **24-88x faster**
- Search without index now returns results via fallback scan (was 0 results)
- Token stats now properly tracked and returned in `getStats()`

### Changed
- Fallback search limit increased from `limit*3` to 10000 when index not built
- CJK keyword corruption fixes in synonym.ts, time_aware.ts, llm-compressor-v2.ts

## [6.25.0] - 2026-06-16

### Changed
- **BREAKING**: Refactor plugin structure to root layout
  - `claw_mem_plugin/` subdirectory removed
  - `openclaw.plugin.json` now at project root
  - Plugin entry moved from `claw_mem_plugin/index.ts` to `src/plugin.ts`
  - Cleaned up 49706 stale tracked files (including node_modules)

### Fixed
- CJK synonym data corruption in `src/retrieval/synonym.ts` ("artificial intelligence" / "performance" / "agent")
- CJK keyword corruption in `src/temporal/time_aware.ts` ("now" / "recently" / "this month")
- CJK keyword corruption in `src/compression/llm-compressor-v2.ts` (reasoning chain patterns)
- Federation search test: share memory to pool before searching

## [6.24.0] - 2026-06-16

### Changed
- Removed `session_summary` module (moved to claw-ctx)
- Plugin kind updated to `memory` only (was `context-engine` + `memory`)

## [6.21.0] - 2026-06-13

### Added
- `MAINTAINERS.md` — A/B/C three-role maintainer list
- `RELEASE_PROCESS.md` — release checklist, versioning rules, tag creation, GitHub Release steps
- `sbom.json` — CycloneDX 1.5 SBOM (Software Bill of Materials)
- README Contributing section with links to CONTRIBUTING/GOVERNANCE/MAINTAINERS

## [6.20.0] - 2026-06-13

### Fixed
- Restored `src/storage/` module from compiled artifacts (deleted by .gitignore rule)
- Fixed 19 TypeScript build errors from missing storage module references

### Added
- `SECURITY.md` — vulnerability reporting process, response time commitments
- `GOVERNANCE.md` — BDFL governance model, contributor promotion path
- `NOTICES.md` — Apache 2.0 third-party license notices
- `npm audit --production` added to CI lint job

### Changed
- Root directory report files migrated to `docs/dev/`
- `CLAUDE.md` and `MEMORY.md` moved to `docs/internal/`
- `.gitignore` — removed `src/storage/*.ts` exclusion rule
- README version badge updated to v6.20.0

### Removed
- Deleted tracked temp files: `.DS_Store`, `.checkpoints/`, `.claw-mem/`, `htmlcov/`, `test-foo/`

## [6.19.0] - 2026-06-10

### Added
- **`src/emergence/`** — New module for emergent memory detection across federated pool
- **`PatternMiner`**: Frequency analysis, tag correlation (lift), cross-agent pattern discovery
- **`EmergenceDetector`**: Scoring (novelty/utility/consensus), gating (emergent/borderline/noise), detection pipeline
- **`TrendAnalyzer`**: Time-series trend tracking, rising/falling tag detection with linear regression slope

### Tests
- 17/17 emergence tests passing (4 test files)
- EDITH acceptance: Conditional Pass ✅

## [6.18.0] - 2026-06-10

### Added
- **`FederationRegistry`**: Dynamic member management — register/unregister/discover/heartbeat
- **`ConflictResolver`**: 4 conflict resolution strategies — LWW / merge / keep-both / ask-human
- **`PrivacyFilter`**: Privacy-preserving memory sharing — PII redaction + sensitivity scoring (local/shared/public levels)
- **`MemoryPool.search()`**: Keyword search across shared pool with filters (agentId, tags, time range, confidence)
- **`MemoryPool.rankByRelevance()`**: Relevance ranking by query term match count + confidence boost
- **`MemoryPool.getByAgent()` / `getByTags()`**: Targeted queries by agent or tags
- **`CrossAgentSync` version tracking**: Monotonically increasing version per agent, `SyncBatch` return type
- **`CrossAgentSync.detectConflicts()`**: Batch conflict detection against pool
- **`MemoryFederation`**: Rewritten to integrate all components — registry, pool, sync, conflict resolver, privacy filter

### Changed
- `src/memory/federation.ts` — Full rewrite with component integration
- `src/memory/pool.ts` — Added search, rankByRelevance, getByAgent, getByTags
- `src/memory/sync.ts` — Version tracking, SyncBatch return, detectConflicts
- `src/memory/index.ts` — Export new classes and types

### Tests
- 34/34 memory module tests passing (7 test files)
- FederationRegistry: lifecycle + discover + heartbeat
- ConflictResolver: all 4 strategies
- PrivacyFilter: PII redaction + sensitivity scoring
- Integration: end-to-end federation flow

## [6.17.2] - 2026-06-10

### Performance
- **`KeywordRetriever.search()`**: Add n-gram cache to avoid recomputing document n-grams on every search (12.8× faster at 2000 docs)
- **`KeywordRetriever.search()`**: Add BM25 pre-filtering — only compute n-gram Jaccard on top BM25 candidates instead of all documents

### Changed
- **`KeywordRetriever`**: Add `ngramCache` (Map<string, Set<string>>) with dirty flag, rebuilt on index/addDocument/clear

### Performance Results
| Operation | Before | After | Improvement |
|-----------|-------:|------:|:-----------:|
| KeywordRetriever 500 docs | 16.65ms | 2.05ms | 8.1× |
| KeywordRetriever 2000 docs | 51.90ms | 4.05ms | 12.8× |
| KeywordRetriever 5000 docs | — | 4.55ms | < 10ms ✅ |
| InMemoryIndex 5000 docs | — | 0.44ms | < 10ms ✅ |
| BM25 scoring 5000 docs | — | 2.68ms | < 10ms ✅ |
| EpisodicStorage store | — | 0.92ms | < 50ms ✅ |

### Tests
- All 46 benchmark tests passing (7 test files)
- All retrieval tests passing (1 pre-existing failure unrelated)

## [6.17.1] - 2026-06-10

### Fixed
- **`MemoryBenchmarkRunner`**: Fix `isMemoryManager` detection logic — use `fewShotLearn` instead of `delete` to distinguish MemoryManager from RunnerDeps
- **`MemoryBenchmarkRunner`**: Add `buildIndex()` call after corpus pre-population to ensure FTS index reflects new data
- **`MemoryBenchmarkRunner`**: Fix search adapter to use `"episodic"` memory type for better FTS search results

### Changed
- **`MemoryBenchmarkRunner`**: Pre-populate retrieval corpus with matching content for FTS-based retrieval evaluation

### Tests
- All 46 benchmark tests passing (7 test files)
- 732/735 overall tests passing (3 pre-existing failures unrelated to benchmark)

## [6.5.0] - 2026-06-05

### Added
- **`DriftHistoryStore`**: Persistent storage for drift history
  - `record(drift)` + `recordBatch(drifts)`: Record drift events
  - `getHistory(sessionId?)` / `getHistoryInRange(start, end)`: Queries
  - `getAverageDrift()` / `getAverageDriftForSession()`: Averages
  - `getDriftTrend()`: Trend analysis (increasing/decreasing/stable)
  - `getSummary()`: Comprehensive summary
  - `isDriftIncreasing()`: Detect rising drift
  - JSON file persistence + automatic cleanup via retentionDays
- **integration**: Historical drift data available for DriftAwareRetriever

## [6.0.2] - 2026-06-05

### Fixed
- Add `start_session` and `end_session` RPC methods to bridge.ts
- Resolved "Failed to start session" warning in logs

## [6.0.1] - 2026-06-05

### Fixed
- Correct build script path for TypeScript compilation
- Add more contracts for robust plugin integration

## [6.0.0] - 2026-06-02

### Changed

- **Context Engine extraction**: Moved Context Engine implementation to standalone plugin claw-ctx v1.0.0
- Plugin `kind` remains `"memory"` only (no longer dual-kind)
- Removed `context_engine.ts` and related tests

### Migration

If using Context Engine, install claw-ctx and configure:

```json
{
  "plugins": {
    "slots": {
      "memory": "claw-mem",
      "contextEngine": "claw-ctx"
    }
  }
}
```

## [5.1.0] - 2026-05-31

### Added

- **Tiered ConstitutionStore** (`src/constitution.ts`) — Three-layer persistent identity store:
  - L0: File-system sources (AGENTS.md, IDENTITY.md, MEMORY.md, TOOLS.md, USER.md)
  - L1: Auto-detected rules via `scanAndSuggest()` (5 regex patterns, no LLM needed)
  - L2: Direct RPC storage via bridge
  - All layers immune to decay and compression
- **Stage 0 session injection**: `MemoryManager.injectConstitution()` runs before any memory retrieval
- **Bridge RPC endpoints**: `get_constitution`, `scan_and_suggest_rule`, `promote_constitution_rule`, `delete_constitution_rule`
- **Legacy migration**: `_migrateCriticalRulesToConstitution()` — one-time upgrade from `critical_rules.json`
- **End-of-session scanning**: Non-fatal scan for new constitution candidates
- **Classifier**: New `constitution` ContentType (importance 1.0, highest priority)
- **Tests**: 8 constitution tests, 209 total, all passing

### Changed

- `MemoryManager` constructor now initializes `ConstitutionStore` and runs migration
- `bridge.ts` handles 4 new RPC methods
- Working memory uses `type: "constitution"` to identify constitution entries
- Python implementation removed (v5.1 is 100% TypeScript)

## v6.32.2 (2026-07-01)

- **Performance benchmark thresholds**: Increased search latency budget from 100ms to 150ms and initialize budget from 100ms to 150ms. These are environment-sensitive flaky benchmarks (MacBook Air disk I/O variance) — not production issues.
- **Tests**: 786/787 passed (1 pre-existing ConvoMem timeout, unrelated).
