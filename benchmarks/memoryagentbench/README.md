# MemoryAgentBench harness (claw-mem)

A **pilot round** on [MemoryAgentBench](https://github.com/HUST-AI-HYZ/MemoryAgentBench)
(Hu, Wang & McAuley, ICLR 2026) using its RAG-agent setting.

- Upstream checkout: `HUST-AI-HYZ/MemoryAgentBench` @
  `477003a471ba343a0ca54058c5dff2545656aae0` (2026-12-21).
- Dataset: HuggingFace `ai-hyz/MemoryAgentBench` (splits `Accurate_Retrieval`,
  `Conflict_Resolution`, `Long_Range_Understanding`, `Test_Time_Learning`;
  accessed 2026-12-27).
- The checkout's own `ConversationCreator`, prompts (`utils/templates.py`) and
  scoring (`utils/eval_other_utils.py`) are imported by `run.py` — only the
  retrieval bridge and the runner live here.

## Protocol (RAG-agent setting)

1. **Ingest** — `ConversationCreator.get_chunks()` splits each context into
   sentence-aligned 4096-token chunks; every chunk is sent as the benchmark's
   `memorize` message and stored in a fresh claw-mem workspace as an episodic
   memory (`MemoryManager.store`).
2. **Retrieve** — the query is the benchmark's own
   `extract_retrieval_query(formatted_query)` (the same extraction the upstream
   BM25 RAG agent applies) passed to `MemoryManager.search(query, "episodic",
   topK=10)`; it never contains the gold answer. The top-10 chunks are
   presented as `Memory 1..10`.
3. **Answer** — reader `qwen3.8-flash` (`bailian-token-plan`), temperature 0,
   thinking disabled, `max_tokens` = the dataset config's
   `generation_max_length`, with the benchmark's RAG prompt + retrieved
   memories.
4. **Score** — the benchmark's `post_process` metric: `substring_exact_match`
   for Accurate Retrieval / Conflict Resolution, `exact_match` for
   DetectiveQA / ICL (see the note below for those two).

No embedding provider is configured, so claw-mem's hybrid semantic leg is off;
this is the same BM25/n-gram + substring path as the LoCoMo / LongMemEval runs.

## What was run (pilot, not the full suite)

596 queries across seven runs out of the four splits:

| Result file | Upstream dataset config | Flags |
|---|---|---:|
| `factconsolidation_sh_6k.json` | `Conflict_Resolution/Factconsolidation_sh_6k.yaml` | — |
| `factconsolidation_mh_6k.json` | `Conflict_Resolution/Factconsolidation_mh_6k.yaml` | — |
| `factconsolidation_sh_64k.q25.json` | `Conflict_Resolution/Factconsolidation_sh_64k.yaml` | `--max-queries 25` |
| `ruler_qa1_197K.json` | `Accurate_Retrieval/Ruler/QA/Ruler_qa1_197k.yaml` | — |
| `eventqa_65536.ctx1.q100.json` | `Accurate_Retrieval/EventQA/Eventqa_64k.yaml` | `--max-contexts 1` |
| `detective_qa.json` | `Long_Range_Understanding/Detective_QA.yaml` | — |
| `icl_banking77.json` | `Test_Time_Learning/ICL/ICL_banking77.yaml` | — |

Full sub-datasets: FactConsolidation-sh/mh 6K (100 q each), RULER-QA1 197K
(100 q), ICL-banking77 (100 q), DetectiveQA (10 contexts, 71 q). Partial:
EventQA 64K uses context 1 of 5 (all 100 of its questions);
FactConsolidation-sh 64K uses the first 25 of 100 questions.

Not run in this round: RULER-QA2 421K, EventQA full/128K and the other 4
contexts, LongMemEval and InfBench summarization (need their LLM-judge
evaluators), RecSys (needs `entity2id.json`), FactConsolidation 32K/262K and
the other four ICL datasets.

## Results

| Capability | Sub-dataset | n | Benchmark metric | Score |
|---|---|---:|---|---:|
| Accurate Retrieval | RULER-QA1 197K | 100 | substring_exact_match | 64.0% |
| Accurate Retrieval | EventQA 64K (1 of 5 contexts) | 100 | substring_exact_match | 66.0% † |
| Conflict Resolution | FactConsolidation-sh 6K | 100 | substring_exact_match | 94.0% |
| Conflict Resolution | FactConsolidation-mh 6K | 100 | substring_exact_match | 7.0% |
| Conflict Resolution | FactConsolidation-sh 64K | 25 | substring_exact_match | 64.0% |
| Long-Range Understanding | DetectiveQA | 71 | exact_match | 0.0% ‡ (format-normalised 70.4%) |
| Test-Time Learning | ICL-banking77 | 100 | exact_match | 0.0% ‡ (format-normalised 95.0%) |

† **EventQA.** The Bailian provider's input content filter rejected 34/100
prompts (`HTTP 400 DataInspectionFailed`). Those calls have no reader output
and score 0; all 66 requests that were answered were correct. The same filter
also rejects the input on `deepseek-v4.1-flash` (5/20 in a spot check), so this
is provider-side moderation of the book text, not a model choice.

‡ **DetectiveQA / ICL exact_match.** The benchmark's own prompt asks DetectiveQA
for a JSON object (`{"answer": ..., "reasoning": ...}`) and ICL for
`label: <label>`, while the release's `post_process` does a raw string
`exact_match` — so even a correct answer scores 0 (the benchmark README itself
notes that `label: 43` is counted incorrect and recommends flexible parsing).
We keep the official score in the table and also report a format-normalised
exact match: extract the JSON `answer` field / strip the `label:` prefix, then
compare with the benchmark's `normalize_answer`. DetectiveQA's official
`substring_exact_match` is 81.7%.

## Runtime (same machine)

Mac mini (Apple silicon), Node v26.15.1, claw-mem 8.0.1 @ `11e81f96`.
Memory build = manager construction + all chunk stores + explicit index build,
per context (the 10 ms async index timer is bypassed so it is deterministic).

| Sub-dataset | chunks/context | memory build | index build | search p50 / p95 | reader p50 / p95 |
|---|---:|---:|---:|---:|---:|
| RULER-QA1 197K | 50 | 718 ms | 90 ms | 4.0 / 5.5 ms | 2.82 / 7.13 s |
| EventQA 64K | 16 | 102 ms | 29 ms | 1.4 / 2.3 ms | 2.65 / 3.39 s |
| FactConsolidation-sh 6K | 2 | 10 ms | 4 ms | 0.19 / 0.28 ms | 0.74 / 1.20 s |
| FactConsolidation-mh 6K | 2 | 10 ms | 4 ms | 0.16 / 0.20 ms | 0.75 / 1.14 s |
| FactConsolidation-sh 64K | 17 | 108 ms | 26 ms | 1.2 / 1.9 ms | 3.13 / 7.89 s |
| DetectiveQA | 316 total (10 ctx) | 299 ms avg (676 ms max) | 43 ms avg | 2.1 / 3.5 ms | 4.34 / 8.09 s |
| ICL-banking77 | 26 | 102 ms | 34 ms | 2.3 / 3.3 ms | 2.81 / 8.26 s |

Reader latency excludes requests rejected by the content filter (fail-fast
4xx, no retry backoff). See `results/*.json` → `summary.timing_ms` for averages.

## Known limits of this round

- Pilot scope: 596 of the benchmark's questions; sample sizes in the table are
  not full-dataset scores.
- Reader is `qwen3.8-flash` (the first `bailian-token-plan` model; `qwen4-max`
  used for LoCoMo/LongMemEval is no longer configured). Not comparable with
  the paper's gpt-4o-mini numbers.
- No embedding provider → keyword-only retrieval.
- Provider content moderation blocks part of EventQA (see †).

## Reproduce

```bash
npm run build

python benchmarks/memoryagentbench/run.py \
  --benchmark-dir /path/to/MemoryAgentBench \
  --dataset-config Conflict_Resolution/Factconsolidation_sh_6k.yaml \
  --out benchmarks/memoryagentbench/results/factconsolidation_sh_6k.json
```

The runner needs Python packages `datasets tiktoken nltk numpy rouge_score
editdistance pyyaml python-dotenv openai` and reads the reader provider from
`~/.openclaw/openclaw.json` (same client as `benchmarks/longmemeval`).
`--max-queries N` / `--max-contexts N` override the dataset config's sample
limits. Full retrieval dumps (`*.retrieval.json`) are written next to each
result and are git-ignored (reproducible).

## Citation

```bibtex
@inproceedings{
  hu2026evaluating,
  title={Evaluating Memory in {LLM} Agents via Incremental Multi-Turn Interactions},
  author={Yuanzhe Hu and Yu Wang and Julian McAuley},
  booktitle={The Fourteenth International Conference on Learning Representations},
  year={2026},
  url={https://openreview.net/forum?id=DT7JyQC3MR}
}
```
