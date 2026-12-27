# claw-mem

[English](./README.md) | [Simplified Chinese](./README.zh-CN.md)

<div align="center">

**Intelligent Memory for Agent**

*Make Agent Truly Remember*

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Version](https://img.shields.io/badge/Version-8.0.1-blue.svg)](https://github.com/opensourceclaw/claw-mem/releases/tag/v8.0.1)
[![CI](https://github.com/opensourceclaw/claw-mem/actions/workflows/ci.yml/badge.svg)](https://github.com/opensourceclaw/claw-mem/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/opensourceclaw/claw-mem/branch/main/graph/badge.svg)](https://codecov.io/gh/opensourceclaw/claw-mem)

</div>

---

## Project Overview

claw-mem is an **intelligent memory** for Agent. It enables Agent like OpenClaw, Pi Agent to truly remember, learn, and evolve by providing a three-tier storage architecture with intelligent filtering and semantic connections.

### Core Features

| Feature | Description |
|---------|-------------|
| **Write-Time Gating** | Store only high-value memories, filter noise at write time |
| **Concept-Mediated Graph** | Semantic connections between memories, transcending keyword search |
| **Three-Tier Storage** | STM / LTM / Archive layered management |
| **Error Pattern Cards** | Curated "never-repeat-this-mistake" cards with attribution, effectiveness tracking, and validation gates |
| **High Performance** | Retrieval p95 < 10ms on hermetic fixtures (300-fact leg; Node v24.22.2); in-process construction ~3–20ms (median 3.4ms) |
| **Local-First** | No external dependencies, data stored locally |

### Why claw-mem?

Traditional AI agents have no persistent memory. Each conversation starts fresh. claw-mem solves this by providing:

- **Continuity**: Agents remember across sessions
- **Intelligence**: Only stores meaningful content
- **Speed**: Single-digit-millisecond retrieval on hermetic fixtures (p95 < 10ms; see Performance notes) for real-time responses
- **Simplicity**: Single package, no infrastructure required


---

## Competitive Analysis

We compare claw-mem against the top 3 open-source AI agent memory solutions in the global community: **Mem0**, **Letta**, and **Zep**.

### Comprehensive Comparison

| Dimension | claw-mem | Mem0 | Letta | Zep |
|----------|-----------|------|-------|-----|
| **Architecture** | Three-tier (STM/LTM/Archive) | Dual-store (Vector + KG) | Agent runtime + Memory | Temporal Knowledge Graph (Graphiti) |
| **Storage Model** | Local-first, file-based | Cloud-managed, vector DB | Self-hosted or cloud | Cloud or self-hosted |
| **Gating Strategy** | Write-time filtering | Retrieval-time filtering | User-defined | Retrieval-time filtering |
| **Semantic Layer** | Concept-mediated graph | Entity extraction graph | Limited | Temporal knowledge graph |
| **Token Budget** | Bisection-based allocation | User-defined | Token limits | Token limits |
| **Confidence Scoring** | Retention score in `metadata.retention` (JSON string); no `score`/`confidence` field on results | Via retrieval score | Via embedding | Via graph reasoning |
| **Multi-agent Support** | Yes (fork/isolate modes) | Yes (scopes) | Yes (agent runtime) | Yes |
| **Subagent Lifecycle** | Yes (memory merge on completion) | Limited | Yes | Limited |
| **Startup Time** | ~3–20ms in-process (median 3.4ms) | Depends on cloud | 2-5s (Docker) | Depends on cloud |
| **Retrieval Latency** | <10ms | 10-50ms (cloud) | 50-200ms | 20-100ms |
| **Memory Footprint** | <1MB | Depends on deployment | ~500MB (Docker) | ~200MB |
| **External Dependencies** | None | Vector DB, Redis | PostgreSQL, Docker | Neo4j (optional) |
| **Open Source License** | Apache 2.0 | Apache 2.0 | AGPL/Commercial | Apache 2.0 |

### Feature-by-Feature Analysis

#### 1. Storage Architecture

| Aspect | claw-mem | Mem0 | Letta | Zep |
|--------|-----------|------|-------|-----|
| Tiered Storage | STM / LTM / Archive | Flat | Flat | Flat |
| Local-first | Yes | No | Optional | No |
| File-based storage | Yes | No | No | No |

**Analysis**: claw-mem is the only solution with true tiered storage and local-first file-based architecture. This provides better control over data locality and reduces infrastructure complexity.

#### 2. Gating and Filtering

| Aspect | claw-mem | Mem0 | Letta | Zep |
|--------|-----------|------|-------|-----|
| Write-time gating | Yes | No | No | No |
| Confidence-based filtering | Retention-based (`metadata.retention`) | Retrieval score | User-defined | Graph-based |
| Drift detection | Yes | No | No | Yes |

**Analysis**: claw-mem uniquely implements write-time gating, filtering noise before storage. This reduces storage overhead and improves retrieval quality.

#### 3. Semantic Connections

| Aspect | claw-mem | Mem0 | Letta | Zep |
|--------|-----------|------|-------|-----|
| Knowledge graph | Concept-mediated | Entity-based | Limited | Temporal |
| Graph traversal | Bidirectional | Entity relations | No | Time-aware |
| Semantic search | Native | Vector + Graph | Vector only | Graph + Vector |

**Analysis**: All solutions except Letta have graph capabilities. claw-mem's concept-mediated graph provides semantic connections beyond simple entity relations.

#### 4. Performance

| Metric | claw-mem | Mem0 | Letta | Zep |
|--------|-----------|------|-------|-----|
| Startup | ~3–20ms in-process (median 3.4ms) | 1-5s | 2-5s | 1-3s |
| Retrieval | p95 < 10ms (hermetic fixture) | 10-50ms | 50-200ms | 20-100ms |
| Footprint | <1MB | 50-500MB | ~500MB | ~200MB |

**Analysis**: claw-mem significantly outperforms competitors on startup and retrieval latency due to its local-first architecture.

#### 5. Integration

| Aspect | claw-mem | Mem0 | Letta | Zep |
|--------|-----------|------|-------|-----|
| OpenClaw native | Yes | Via API | Via API | Via API |
| Standalone | Yes | Yes | Yes | Yes |
| Multi-agent | Yes | Limited | Yes | Limited |

**Analysis**: claw-mem provides native OpenClaw integration as a plugin. Other solutions require API integration.

### When to Choose Which

| Use Case | Recommended |
|----------|-------------|
| Local-first, privacy-sensitive | claw-mem |
| Cloud-managed, rapid deployment | Mem0 |
| Full agent runtime with memory | Letta |
| Temporal knowledge graph focus | Zep |
| OpenClaw ecosystem integration | claw-mem |
| Minimal infrastructure | claw-mem |
| Enterprise with existing Neo4j | Zep |

### Summary

claw-mem differentiates itself through:
1. **True tiered storage** with STM/LTM/Archive layers
2. **Write-time gating** to filter noise at source
3. **Local-first architecture** with <1MB footprint
4. **Native OpenClaw plugin** integration
5. **Subagent lifecycle** memory management
6. **Concept-mediated graph** for semantic connections

These characteristics make claw-mem ideal for privacy-sensitive applications, minimal infrastructure deployments, and OpenClaw ecosystem users.


---

## Memory Benchmarks

> **Scope.** The numbers below come from the benchmark harnesses
> (`benchmarks/locomo`, `benchmarks/longmemeval`, `benchmarks/memoryagentbench`).
> The synthetic fixtures under `data/` used by
> `tests/performance/memory-benchmarks.test.ts` are retrieval smoke tests only
> — not benchmark results. See [data/README.md](data/README.md).

### LoCoMo (official dataset & scoring, v8.0.1)

Evaluated on the LoCoMo QA task (Maharana et al., ACL 2024) using the official
[snap-research/locomo](https://github.com/snap-research/locomo) dataset and evaluation
code: `locomo10.json`, 10 conversations / 1,986 questions, dataset SHA-256
`79fa87e9…`. Protocol is the official retrieval-augmented setting (`--use-rag
--rag-mode dialog`): dialog turns stored as episodic memories in a fresh
workspace, question-only retrieval, official QA prompt, official Porter-stemmed
F1. Harness and per-question results: [benchmarks/locomo](benchmarks/locomo).

Reader model: `qwen4-max` (temperature 0, max 32 tokens, thinking disabled) —
not the paper's `gpt-3.5-turbo` reader, so treat cross-system comparisons as
indicative.

| top-k | Single Hop | Multi Hop | Temporal | Open-Domain | Adversarial | Overall |
|------:|-----------:|----------:|---------:|------------:|------------:|--------:|
| 5  | 48.5 | 21.8 | 47.4 | 27.1 | 93.0 | **53.5** |
| 10 | 52.9 | 27.2 | 46.9 | 25.8 | 93.7 | **56.1** |
| 25 | 57.3 | 35.1 | 47.1 | 26.7 | 93.3 | **59.1** |
| 50 | 60.3 | 38.2 | 45.3 | 25.4 | 92.6 | **60.3** |

These numbers are from `main` after the #59 search-window and #60 multi-line
storage fixes. Known limits at v8.0.1: semantic retrieval needs an embedding
provider and is off by default.

### LongMemEval (official dataset & judge, v8.0.1)

Evaluated on LongMemEval_S (Wu et al., ICLR 2025) using the official
[xiaowu0162/LongMemEval](https://github.com/xiaowu0162/LongMemEval) dataset
(`longmemeval_s_cleaned.json`), generation prompt and answer-check templates:
500 questions over 6 question types (30 abstention), dataset SHA-256
`d6f21ea9…`. Protocol: all haystack turns stored as episodic memories in a
fresh workspace, question-only retrieval, official generation prompt, official
judge prompt. Reader and judge: `qwen4-max` (not the paper's `gpt-4o` judge).
Harness and per-question results: [benchmarks/longmemeval](benchmarks/longmemeval).

| top-k | Overall acc. | Task-averaged | Abstention |
|------:|-------------:|--------------:|-----------:|
| 5  | 45.4 | 49.9 | 90.0 |
| 10 | 53.2 | 57.4 | 90.0 |
| 25 | 62.2 | 65.5 | 80.0 |

Known limits at v8.0.1: semantic retrieval needs an embedding provider and is
off by default. These numbers are from `main` after the #59 search-window and
#60 multi-line storage fixes.

### MemoryAgentBench (full suite, v8.0.1)

[MemoryAgentBench](https://github.com/HUST-AI-HYZ/MemoryAgentBench) (ICLR 2026)
under its RAG-agent protocol: 4096-token chunks stored as episodic memories,
question-only top-10 retrieval, reader `qwen3.8-flash`. Full shipped suite:
22 runs, 3,671 queries, 146 contexts across all four splits (one stale config
skipped — see the harness README). Harness and per-question results:
[benchmarks/memoryagentbench](benchmarks/memoryagentbench).

| Capability | Sub-datasets | Metric | Score |
|------|------|------|------:|
| Accurate Retrieval | RULER-QA1 197K / QA2 421K | substring_exact_match | 64.0% / 59.0% |
| Accurate Retrieval | EventQA 64K / 128K / full | substring_exact_match | 92.6% / 95.4% / 87.0% * |
| Accurate Retrieval | LongMemEval_s* | LLM-judge answer check | 47.0% |
| Conflict Resolution | FactConsolidation-sh 6K → 262K | substring_exact_match | 94.0 / 82.0 / 77.0 / 57.0% |
| Conflict Resolution | FactConsolidation-mh 6K → 262K | substring_exact_match | 7.0 / 10.0 / 11.0 / 4.0% |
| Long-Range Understanding | DetectiveQA | exact_match (format-normalised) | 70.4% † |
| Long-Range Understanding | InfBench summarization | LLM-judge F1 | 23.7% |
| Test-Time Learning | ICL banking77 / clinic150 / nlu / trec_coarse / trec_fine | exact_match (format-normalised) | 95.0 / 97.0 / 89.0 / 89.0 / 83.0% † |
| Test-Time Learning | RecSys-redial | Recall@5 | 15.0% |

\* Some EventQA reader prompts rejected by the Bailian content filter
(33/500, 5/500, 3/500 for 64K/128K/full) score 0; answered questions score
99.1%, 96.4%, 87.5%. † Strict `exact_match` is 0% for DetectiveQA and ICL
because the prompts ask for JSON / `label: N` output the benchmark's matcher
does not parse; the table shows the format-normalised exact match. Details and
runtime: [benchmarks/memoryagentbench](benchmarks/memoryagentbench/README.md).

#### Comparison with Mem0 / Letta / Zep

Against the benchmark paper's Table 3 rows (arXiv:2507.05257v4, all with a
GPT-4o-mini backbone): Mem0 21.1, Letta (listed as "MemGPT") 28.3, Zep 24.0
overall. claw-mem's row above computes to 48.7 (AR 64.3 / TTL 52.8 / LRU 47.1 /
SF 30.5). Same benchmark and scoring, different reader — indicative, not a
controlled ranking. The paper's same-protocol BM25 RAG baseline is 41.5. Full
table and caveats:
[benchmarks/memoryagentbench/COMPARISON.md](benchmarks/memoryagentbench/COMPARISON.md).

> **Correction (2026-12-27):** the v6.26.x “100%” table for ConvoMem / LoCoMo /
> LongMemEval came from synthetic smoke-test fixtures and a runner that passed
> the gold fact as the query. It is not a LoCoMo result and is retracted — see
> issue #52. The old runner now queries with the question text only and reports
> retrieval hit@5 on those synthetic fixtures (a smoke metric, not answer
> accuracy); fixture provenance and coverage: [data/README.md](data/README.md).
> ConvoMem re-run is pending.

---

## Milestones and Progress

| Version | Date | Theme | Status |
|---------|------|-------|--------|
| v8.0.0 | 2026-12-24 | V8 GA (four-capability integration: bi-temporal, conflict resolution, facts, evidence) | Current |
| v7.0.0 | 2026-08-01 | Capability Layer (IMemoryCapability for OpenClaw Runtime) | |
| v6.0.0 | 2026-05 | Three-Tier Storage Complete | |
| v5.0.0 | 2026-04 | Concept Graph Foundation | |
| v4.0.0 | 2026-03 | Write-Time Gating | |
| v3.0.0 | 2026-02 | Basic Memory System | |

Major releases only. Current release: v8.0.1 (2026-12-25).

### Upcoming

- Cross-agent memory sharing
- Encrypted memory storage
- Enhanced semantic search
- Mermaid rendering golden tests for chain visualization (follow-up of v7.5.1 sanitization)

---

## Installation

### Prerequisites

- **Node.js**: 18 or higher
- **npm**: Latest version

### Quick Install

```bash
# Clone the repository
git clone https://github.com/opensourceclaw/claw-mem.git
cd claw-mem

# Install dependencies
npm install

# Build the project
npm run build
```

### Push Gate Wiring (required per clone)

Since v7.9.0 this repo ships release gates in `scripts/git-hooks/pre-push` (push-dispatch gate + publish-scope hygiene, Peter ruling 2026-11-06). **Git does not activate them by default** — `core.hooksPath` is per-clone local config, so every fresh clone must wire it once:

```bash
git config core.hooksPath scripts/git-hooks
```

Verify (expects a push-dispatch REJECTED message, exit 1):

```bash
git commit --allow-empty -m "gate-probe" && git push --dry-run origin main; rc=$?; git reset --hard HEAD~1
```

Without this, pushing from the clone silently bypasses both gates. See `docs/protocol/UNIFIED-RELEASE-PROCESS.md` in the devclaw repo for the family-wide release protocol.

### As OpenClaw Plugin

**The plugin entry (`openclaw.plugin.json`) points at `dist/` — run `npm run build` first. A bare git clone without a build cannot be loaded.**

add to your OpenClaw configuration:

```json
{
  "plugins": {
    "slots": {
      "memory": "claw-mem"
    }
  }
}
```

Note: Context Engine functionality is provided by claw-ctx.

### As Pi Agent Plugin

claw-mem also ships as a **pi agent** plugin (`pi_plugin/`, since v7.4.0). The full memory tool surface is wrapped as pi agent `AgentTool` definitions and executes through the same shared JSON-RPC bridge (`src/bridge.ts`) that the OpenClaw plugin uses — so behavior is identical across both runtimes.

```json
{
  "plugins": {
    "memory": "claw-mem"
  }
}
```

- **Entry**: `pi_plugin/index.ts`, exported as `./pi` from the package.
- **Peer dependency**: `@earendil-works/pi-agent-core >= 0.84.2`.
- **Tools**: 16 memory tools, including `memory_search`, `memory_store`, `memory_get`, `memory_forget`, `memory_transcript_search`, `memory_session_snapshot`, and `memory_get_preference` (parameters mirror the OpenClaw plugin JSON Schema).

### Verify Installation

```bash
# Run tests
npm test

# Check version
node -p "require('./package.json').version"
```

### Migrating from v7 to v8

Upgrading from the v7 line is **additive**; existing v7 data files do not need a destructive rewrite.

- **Bi-temporal fields are optional on old records.** v7 records without `valid_from`, `valid_to`, `recorded_at` or `superseded_at` remain readable; the axes are derived lazily on read (`recorded_at = created_at`, `valid_from = eventTime ?? created_at`). Stored files are unchanged unless you run the migration script.
- **Optional eager migration.** `ts-node --transpile-only scripts/migrate-bitemporal.ts --dry-run --workspace <dir>` previews counts; `--write` backs up every touched file before stamping it; `--rollback <backupDir> --workspace <dir>` restores the pre-migration files byte-for-byte.
- **Rollback is drilled.** `scripts/rollback-drill-rc3.sh` runs the five-step v7.12.1 ↔ v8 cycle (install v7.12.1 → write v8 records with facts and bi-temporal keys → v7 read/write-back → reverse migration → re-advance to v8). The drill passed two independent full replays with identical structural checks; see `release-notes/v8.0.0.md` for evidence and the known limitations that remain open by design.
- **New v8 surfaces are opt-in.** Facts are caller-written (`facts[]` + `evidence[]`; no automatic producer), conflict resolution defaults to `observe` and never mutates memory bodies, and the v8 API freeze stays at 68 bridge actions / 22 plugin tools / 86 exports.

---

## Architecture

```
+-------------------------------------------------------------+
|                      claw-mem                                |
+-------------------------------------------------------------+
|                                                              |
|  +-------------+   +-------------+   +-------------+       |
|  |    STM      | -> |    LTM      | -> |   Archive   |       |
|  | (Working)   |   | (Persistent)|   |  (Long-term)|       |
|  +-------------+   +-------------+   +-------------+       |
|         |               |                 |                 |
|  +-----------------------------------------------------+   |
|  |              Memory Manager                          |   |
|  |  - Gating (Write-Time Filtering)                     |   |
|  |  - Retrieval (Semantic Search)                       |   |
|  |  - Graph (Concept Connections)                     |   |
|  +-----------------------------------------------------+   |
|                                                              |
+-------------------------------------------------------------+
```

### Memory Mutability Boundary

claw-mem declares two storage layers:

| Layer | What | Mutation rules |
|-------|------|----------------|
| **Mutable (curated)** | `MEMORY.md`, preference current values, constitution L1/L2 | May be edited, folded, or deleted |
| **Immutable (append/history)** | `memory/YYYY-MM-DD.md` (daily notes), `transcripts/YYYY-MM-DD/` (session transcripts), preference/error-pattern version chains, constitution L0 | Append-only. Entries are never overwritten or physically deleted; expiry and removal are soft-deletes that move data under the layer's `_archive/` directory. |

Curation passes (dreaming-style consolidation) may read the immutable layer,
but their output belongs to the mutable or derived (index/cache) layers.
Indexes and caches are rebuildable derived state and are not governed by this
contract.

### Memory Strategies

Eight storage strategies are first-class (v8.0.0-beta.1): each named memory type
resolves to exactly one strategy, and `episodic` doubles as the wildcard
fallback for undeclared types.

| Type | Strategy | Semantics |
|------|----------|-----------|
| `episodic` | `EpisodicStrategy` | Raw interaction records (turns, events). Wildcard (`*`) fallback for undeclared types. |
| `session_snapshot` | `SessionSnapshotStrategy` | Session-level snapshots for state recovery. |
| `fact` | `FactStrategy` | Fact units (subject-predicate-object), entity-indexed. |
| `preference` | `PreferenceStrategy` | User preferences with a version chain. |
| `semantic` | `SemanticStrategy` | Distilled semantic knowledge. |
| `procedural` | `ProceduralStrategy` | Procedural knowledge (how to do things). |
| `session_recap` | `RecapStrategy` | Per-session recap summaries (latest kept per session). |
| `error_pattern_card` | `ErrorPatternCardStrategy` | Error-pattern cards (validation-gated). |

```typescript
manager.listStrategies();      // [{ name, memoryTypes }] — 8 entries
manager.getStoreStrategy(t);   // strategy name for a memory type
manager.getStrategyStats();    // [{ name, memoryTypes, count, lastWriteAt, path }]
```

`getStrategyStats()` reports per-strategy entry counts (non-overlapping across
strategies that share a backing store) and the last write observed by the running
manager (`null` until a write is seen). `path` is `"fallback"` for the wildcard
strategy and `"registry"` for the rest.

### Bi-temporal Memory (v8.0.0-beta.2)

Every record carries **four timestamps on two axes**:

| Axis | Timestamps | Meaning |
|------|-----------|---------|
| Effective time | `valid_from`, `valid_to` | When the value was true in the world |
| Transaction time | `recorded_at`, `superseded_at` | When claw-mem recorded / replaced this version |

```typescript
// Current-effective view (= queryAsOf(now, now))
manager.queryCurrent();

// Point-in-time: what was true at validAt, as known at knownAt?
manager.queryAsOf('2026-12-01T10:00:00.000', '2026-12-05T00:00:00.000');

// Correction history is immutable — superseded values stay queryable:
manager.getCorrections('pref:theme');

// Stable field-level diff between two projections:
diffSnapshots(snapshotA, snapshotB); // [{ field, before, after }]
```

Semantics:

- **A correction never erases history** — `queryAsOf(T1)` still answers with
  the old value; the `knownAt` bound only excludes versions that had not been
  recorded yet.
- `queryAsOf` returns `null` when nothing matches ("no data"), never a
  fabricated empty hit.
- `includeArchived` (default `true`) controls whether VersionChain history
  entries participate in as-of answers.

### Conflict Resolution (v8.0.0-beta.3)

When records disagree on the same `(subject, attribute)`, resolution is
**deterministic and zero-LLM**:

- Strategies: `TEMPORAL_PRECEDENCE` (default), `SOURCE_AUTHORITY`,
  `CONFIDENCE_RECENCY`.
- Default mode is **observe**: memory bodies are never mutated. Every decision
  appends an audit entry with a frozen 12-field schema (`auditId`,
  `conflictKey`, `subject`, `attribute`, `strategy`, `mode`, `winnerMemoryId`,
  `loserMemoryIds`, `basis`, `tieBreak`, `decidedAt`, `axes`) to
  `memory/conflicts/audit-<YYYYMMDD>.jsonl`.
- `enforce` mode is fail-closed and requires separate product-owner approval.

```typescript
// Through the JSON-RPC bridge (the only resolution path):
// { method: "inference_resolve_conflicts", params: { memoryIds: [...] } }
// → { decisions, auditEntries, auditFile }
```

### Facts & Evidence (v8.0.0-rc.1)

Records may carry structured fact units and evidence pointers:

```typescript
memory.store('Peter lives in Shanghai', 'episodic', ['person:peter'], {}, {
  evidence: [{ span: 'Peter lives in Shanghai', sourceRefs: ['session-2026-12-07'] }],
  eventTime: '2026-12-07',
  facts: [{ subject: 'peter', predicate: 'lives_in', object: 'Shanghai', evidence: 0 }],
});

// Exact-match query over the fact envelope (scan-based, no index):
manager.queryFacts({ subject: 'peter', predicate: 'lives_in' });
```

- A fact's `evidence` index must resolve against the record's `evidence[]`
  (enforced by the write gate — dangling indices never reach storage).
- Facts follow the bi-temporal windows too (`valid_from` / `valid_to` per fact,
  with `asOfValid` / `asOfKnown` on `queryFacts`).

Known limits (frozen at rc.1, revisit scheduled for rc.3):

- **No fact producer** — facts are written by callers; there is no automatic
  extraction.
- `evidence` is optional per record.
- **Facts do NOT feed the contradiction detector** — detection reads prose
  only. Wiring facts into structured contradiction detection is rc.3 scope.

### Performance Notes

Two separately-scoped numbers (do not conflate them):

- **Published promise**: retrieval p95 < 10ms — measured on **hermetic
  fixtures** (300-fact leg; seeded PRNG; Node v24.22.2).
- **CI tripwire**: `benchmarks/operational-cost.ts` gates at avg ≤ 10ms /
  p95 ≤ 20ms — an alert line against regressions, **not** the promise.
- **In-process construction**: ~3–20ms (median 3.4ms; a round that includes
  first cold module load can reach 20ms). The plugin hot-activation delta is
  untested — **not claimed at rc.2**.
- **Scale curve (honest disclosure)**: retrieval is scan-based; at a
  ~9,000-record fixture the same harness measures p95 ≈ 156ms. The <10ms
  promise is scoped to the hermetic 300-fact leg, not to production-scale
  libraries.
- **No uncapped "<1ms startup" claim exists in this document.** Regression
  methodology: same-session interleaved A/B (rc.1 dist vs rc.2 dist) or ≥5
  runs with medians — cross-session single runs can drift ≈2× on noise alone.

---

## Usage

### Basic API

```typescript
import { MemoryManager } from 'claw-mem';

// `storagePath` is accepted as an alias for `workspace`.
// `maxTokens` is not consumed by the constructor today — working-memory
// trimming is bounded separately (`maxStaged`, WORKING_MAX_SIZE).
const memory = new MemoryManager({
  workspace: './memory',
});

// Store a memory: store(content, memoryType = 'episodic', tags = [], metadata = {})
memory.store('User prefers dark mode UI', 'episodic', ['preference', 'ui']);

// Retrieve memories: search(query, memoryType?, limit = 10)
const results = memory.search('UI preferences', 'episodic', 5);

console.log(results);
```

`search()` returns the original memory records — there is no `score` or
`confidence` field on them. Usage-based retention scores live in
`metadata.retention` as a JSON string (see Confidence Scoring below).

### Hybrid Search

```typescript
const { results, metadata } = memory.hybridSearch('UI preferences', { topK: 5 });
```

The keyword leg works out of the box with no external configuration. The
semantic leg requires an embedding provider; when none is configured,
`metadata.semanticDisabled` is set to `"no embedding config"` instead of
silently returning zero results.

### OpenClaw Integration

claw-mem integrates with OpenClaw as the default memory plugin:

```json
{
  "plugins": {
    "slots": {
      "memory": "claw-mem"
    }
  }
}
```

Note: Context Engine functionality is provided by claw-ctx.

---

## Testing

```bash
# Run all tests
npm test

# Run with coverage
npm run test:coverage

# Run specific module tests
npm run test:unit
```

---

## Contributing

We welcome contributions from the community!

### How to Contribute

1. **Fork** the repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes (`git commit -m 'Add amazing feature'`)
4. **Push** to the branch (`git push origin feature/amazing-feature`)
5. **Open** a Pull Request

### Community channels

- **GitHub Issues**: Report bugs and request features
- **Discussions**: Ask questions and share ideas

### Development Setup

```bash
# Clone and setup
git clone https://github.com/opensourceclaw/claw-mem.git
cd claw-mem

# Install dependencies
npm install

# Run development tests
npm test

# Build for production
npm run build
```

---

We welcome contributions! See [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup, coding standards, and PR guidelines. Also see [GOVERNANCE.md](./GOVERNANCE.md) for project governance and [MAINTAINERS.md](./MAINTAINERS.md) for current maintainers.

---

## License

claw-mem is licensed under the **Apache License 2.0**.

```
Copyright 2026 OpenSourceClaw Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### Why Apache 2.0?

- **Permissive**: Allows commercial use and modifications
- **Safe**: Provides patent protections for contributors
- **Compatible**: Works well with other open source licenses
- **Industry Standard**: Used by Google, IBM, and other major projects

---

## Support

- **Issue Tracker**: [github.com/opensourceclaw/claw-mem/issues](https://github.com/opensourceclaw/claw-mem/issues)
- **Discussions**: [github.com/opensourceclaw/claw-mem/discussions](https://github.com/opensourceclaw/claw-mem/discussions)


---

<div align="center">

Made with love by the OpenSourceClaw Community

</div>
