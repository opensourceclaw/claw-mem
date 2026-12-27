# LongMemEval harness (claw-mem)

Runs the **LongMemEval** long-term memory benchmark against claw-mem using the
upstream dataset, prompts and answer-check templates.

- Paper: Wu et al., *LongMemEval: Benchmarking Chat Assistants on Long-Term
  Interactive Memory*, ICLR 2025.
- Upstream: <https://github.com/xiaowu0162/LongMemEval> @ `9e0b455f4ef0e2ab8f2e582289761153549043fc`
  (protocol: `src/generation/run_generation.py` `prepare_prompt`,
  `src/evaluation/evaluate_qa.py` `get_anscheck_prompt`,
  `src/evaluation/print_qa_metrics.py`).
- Dataset: `longmemeval_s_cleaned.json` (LongMemEval_S), SHA-256
  `d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442` — 500
  questions, 6 question types, 30 abstention (`*_abs`) items; 396–616 chat
  turns per instance (median 491, 246,750 total).

## Protocol

1. **Ingest** — for each of the 500 instances, a fresh workspace gets every
   `haystack_sessions` turn as an episodic memory:
   `{role}: {content}` (verbatim, newlines included) with metadata
   `timestamp` = session date, `session_id`, `has_answer` (official turn label).
2. **Retrieve** — `MemoryManager.search(question, undefined, topK)` with the
   question text only (same path as the OpenClaw `memory_search` tool).
3. **Answer** — the official LongMemEval generation prompt (verbatim
   `answer_prompt_template`, cot=false), retrieved turns grouped by session,
   sessions sorted by date, `Current Date` = `question_date`. Reader:
   `qwen4-max`, temperature 0, max 256 tokens, thinking disabled.
4. **Judge** — the official `get_anscheck_prompt()` templates (per question
   type, abstention for `*_abs`), judge `qwen4-max`, max 10 tokens. Metrics
   follow `print_qa_metrics.py`: overall accuracy, task-averaged accuracy,
   abstention accuracy.

The reader and judge are `qwen4-max`, not the paper's `gpt-4o` judge — compare
with other systems only as an indication.

## Results — claw-mem v8.0.1 + #59/#60 fixes (2026-12-27)

| top-k | Overall acc. | Task-averaged | Abstention | Turn recall@k | Session recall@k (any / all) |
|------:|-------------:|--------------:|-----------:|--------------:|-----------------------------:|
| 5  | 45.4 | 49.9 | 90.0 | 36.8 | 83.6 / 55.0 |
| 10 | 53.2 | 57.4 | 90.0 | 43.0 | 90.2 / 68.8 |
| 25 | 62.2 | 65.5 | 80.0 | 52.0 | 96.0 / 84.4 |

These numbers are from `main` after the issue #59 (search window) and #60
(multi-line storage) fixes.

Per-type accuracy (k=5 / k=10 / k=25):

| Question type | n | k=5 | k=10 | k=25 |
|---------------|--:|----:|-----:|-----:|
| single-session-user | 70 | 77.1 | 80.0 | 90.0 |
| single-session-assistant | 56 | 73.2 | 78.6 | 82.1 |
| single-session-preference | 30 | 26.7 | 33.3 | 43.3 |
| knowledge-update | 78 | 70.5 | 84.6 | 85.9 |
| temporal-reasoning | 133 | 35.3 | 45.9 | 57.1 |
| multi-session | 133 | 16.5 | 21.8 | 34.6 |

Per-question rows (question, answer, hypothesis, judge label,
retrieved session ids): `results/lme-qa-k{5,10,25}.json`; aggregates in
`results/summary.json`.

Retrieval metric definitions: *turn recall@k* = share of questions where a
retrieved memory carries the official `has_answer` label; *session recall@k
(any/all)* = share of questions whose `answer_session_ids` intersect / are all
covered by the retrieved sessions.

## Known limits found while running this (v8.0.1)

- ~~**Multi-line content is truncated to its last line.**~~ fixed by #60:
  the episodic reader accumulates lines until the trailing `<!-- ts:… -->`
  marker (a stored `"a\n\nb"` now reads back intact). The harness stores turns
  verbatim.
- ~~**500-record search window.**~~ fixed by #59: `episodic.getRecent(500)`
  capped `search()` / `buildIndex()`; 182 / 500 LongMemEval instances had more
  than 500 turns (5 of them lost an official `has_answer` turn). Pre-fix
  numbers were a lower bound.
- **No embedding provider out of the box** → semantic leg of hybrid search is
  disabled; retrieval here is n-gram/keyword only.
- **Provider content moderation.** 1 / 500 reader calls (question `0a995998`)
  is rejected with `DataInspectionFailed` at every top-k; its hypothesis is
  empty and the judge labels it incorrect.
- This run measures the `search()` path, not `hybridSearch()`.

## Reproduce

```bash
npm run build

node benchmarks/longmemeval/retrieve.mjs \
  --data /path/to/longmemeval_s_cleaned.json \
  --out  /tmp/lme-retrieval-k10.json --topk 10 --no-index-persist

python benchmarks/longmemeval/answer.py \
  --retrieval /tmp/lme-retrieval-k10.json --out /tmp/lme-hypotheses.jsonl

python benchmarks/longmemeval/judge.py \
  --hypotheses /tmp/lme-hypotheses.jsonl \
  --data /path/to/longmemeval_s_cleaned.json \
  --out /tmp/lme-judge.jsonl
```

Requirements: Node 20+, Python 3.10+; the reader/judge read provider config
from `~/.openclaw/openclaw.json` (`--provider` / `--model` to override).
`--no-index-persist` skips claw-mem's per-store full-index file rewrite (a
benchmark-only I/O shortcut; retrieval results are identical) — shard the 500
instances with `--start/--limit` and merge with `merge_parts.py`.
