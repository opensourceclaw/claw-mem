# MemoryAgentBench harness (claw-mem)

A full-suite run on [MemoryAgentBench](https://github.com/HUST-AI-HYZ/MemoryAgentBench)
(Hu, Wang & McAuley, ICLR 2026) using its RAG-agent setting.

- Upstream checkout: `HUST-AI-HYZ/MemoryAgentBench` @
  `477003a471ba343a0ca54058c5dff2545656aae0` (2026-12-21).
- Dataset: HuggingFace `ai-hyz/MemoryAgentBench` (splits `Accurate_Retrieval`,
  `Conflict_Resolution`, `Long_Range_Understanding`, `Test_Time_Learning`;
  accessed 2026-12-27).
- The checkout's own `ConversationCreator`, prompts (`utils/templates.py`) and
  scoring (`utils/eval_other_utils.py`) are imported by `run.py` / `judge.py` —
  only the retrieval bridge, the runner and the LLM-judge wrapper live here.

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
   DetectiveQA / ICL, Recall@5 for RecSys. LongMemEval and InfBench are scored
   by `judge.py` with the benchmark's own LLM-judge prompts
   (`get_anscheck_prompt`; summarization fluency/recall/precision → F1).

No embedding provider is configured, so claw-mem's hybrid semantic leg is off;
this is the same BM25/n-gram + substring path as the LoCoMo / LongMemEval runs.

## Scope

22 runs, **3,671 questions**, 146 contexts — the whole MemoryAgentBench
dataset as shipped, i.e. every sub-dataset in the four splits:

- Accurate Retrieval: RULER-QA1 197K, RULER-QA2 421K, EventQA 64K / 128K / full,
  LongMemEval_s* (5 contexts × 60 q).
- Conflict Resolution: FactConsolidation sh/mh × 6K / 32K / 64K / 262K.
- Long-Range Understanding: DetectiveQA (10 contexts), InfBench summarization
  (100 books).
- Test-Time Learning: ICL banking77 / clinic150 / nlu / trec_coarse /
  trec_fine, RecSys-redial.

One shipped config is not run: `Accurate_Retrieval/LongMemEval/Longmemeval_s.yaml`
uses `sub_dataset: longmemeval_s_-1_500`, which has no matching rows in the
HuggingFace dataset (the LongMemEval source present is `longmemeval_s*`; its
config `Longmemeval_s_star.yaml` is what is covered above).

## Results

| Capability | Sub-dataset | n | Metric | Score |
|---|---|---:|---|---:|
| Accurate Retrieval | ruler_qa1_197K | 100 | substring_exact_match | 64.0% |
| Accurate Retrieval | ruler_qa2_421K | 100 | substring_exact_match | 59.0% |
| Accurate Retrieval | eventqa_65536 | 500 | substring_exact_match | 92.6% † |
| Accurate Retrieval | eventqa_131072 | 500 | substring_exact_match | 95.4% † |
| Accurate Retrieval | eventqa_full | 500 | substring_exact_match | 87.0% † |
| Accurate Retrieval | longmemeval_s* | 300 | LLM-judge answer check | 47.0% |
| Conflict Resolution | factconsolidation_sh_6k | 100 | substring_exact_match | 94.0% |
| Conflict Resolution | factconsolidation_sh_32k | 100 | substring_exact_match | 82.0% |
| Conflict Resolution | factconsolidation_sh_64k | 100 | substring_exact_match | 77.0% |
| Conflict Resolution | factconsolidation_sh_262k | 100 | substring_exact_match | 57.0% |
| Conflict Resolution | factconsolidation_mh_6k | 100 | substring_exact_match | 7.0% |
| Conflict Resolution | factconsolidation_mh_32k | 100 | substring_exact_match | 10.0% |
| Conflict Resolution | factconsolidation_mh_64k | 100 | substring_exact_match | 11.0% |
| Conflict Resolution | factconsolidation_mh_262k | 100 | substring_exact_match | 4.0% |
| Long-Range Understanding | detective_qa | 71 | exact_match (format-normalised) | 70.4% ‡ |
| Long-Range Understanding | infbench_sum_eng_shots2 | 100 | LLM-judge F1 | 23.7% |
| Test-Time Learning | icl_banking77_5900shot_balance | 100 | exact_match (format-normalised) | 95.0% ‡ |
| Test-Time Learning | icl_clinic150_7050shot_balance | 100 | exact_match (format-normalised) | 97.0% ‡ |
| Test-Time Learning | icl_nlu_8296shot_balance | 100 | exact_match (format-normalised) | 89.0% ‡ |
| Test-Time Learning | icl_trec_coarse_6600shot_balance | 100 | exact_match (format-normalised) | 89.0% ‡ |
| Test-Time Learning | icl_trec_fine_6400shot_balance | 100 | exact_match (format-normalised) | 83.0% ‡ |
| Test-Time Learning | recsys_redial_full | 200 | recsys_recall@5 | 15.0% |

† **EventQA content filter.** The Bailian provider's input filter rejected some
reader prompts (`HTTP 400 DataInspectionFailed`): 33/500 for EventQA 64K,
5/500 for 128K, 3/500 for full. Rejected calls have no answer and score 0 (same
convention as the LongMemEval harness); among answered questions the scores are
99.1%, 96.4% and 87.5%. The same filter also rejects the input on
`deepseek-v4.1-flash`, so this is provider-side moderation of the book text,
not a model choice.

‡ **DetectiveQA / ICL exact_match.** The benchmark's own prompt asks DetectiveQA
for a JSON object (`{"answer": ..., "reasoning": ...}`) and ICL for
`label: <label>`, while the release's `post_process` does a raw string
`exact_match` — so even a correct answer scores 0 (the benchmark README itself
notes that `label: 43` is counted incorrect and recommends flexible parsing).
The official score is 0.0% for both; the table shows a format-normalised exact
match (extract the JSON `answer` field / strip the `label:` prefix, then
compare with the benchmark's `normalize_answer`). DetectiveQA's official
`substring_exact_match` is 81.7%.

### Judge details

**LongMemEval_s\*** — `qwen3.8-flash` answer check with the upstream template:
47.0% overall. By question type: single-session-assistant 93.3%,
single-session-user 77.8%, knowledge-update 64.4%, temporal-reasoning 32.0%,
single-session-preference 26.7%, multi-session 22.7%. Abstention 61.5% (n=13).
(The plain `substring_exact_match` for the same generations is 32.3%.)

**InfBench-sum** — upstream fluency / recall / precision prompts, `qwen3.8-flash`
judge: recall 28.6%, precision 25.2%, fluency 96.0%, combined
F1 23.7%. 4/100 reader calls were content-filter rejections (empty summaries,
fluency 0 — which is why fluency is not 100).

## Comparison with Mem0 / Letta / Zep

[COMPARISON.md](COMPARISON.md) lines up this round against the published
MemoryAgentBench Table 3 rows (arXiv:2507.05257v4): with a GPT-4o-mini backbone
Mem0 scores 21.1, Letta (listed as "MemGPT") 28.3 and Zep 24.0 overall.
claw-mem's run computes to 48.7 (AR 64.3 / TTL 52.8 / LRU 47.1 / SF 30.5) with
`qwen3.8-flash` — same benchmark and scoring, different reader, so indicative
rather than a controlled ranking. The paper's same-protocol BM25 RAG baseline
is 41.5. Machine-readable values: `results/comparison.json`.

## Runtime (same machine)

Mac mini (Apple silicon), Node v26.15.1, claw-mem 8.0.1 @ `11e81f96`.
Memory build = manager construction + all chunk stores + explicit index build,
per context (the 10 ms async index timer is bypassed so it is deterministic).
Per-run raw values: `results/*.json` → `summary.timing_ms` / `summary.memory`.

| Sub-dataset | chunks/ctx | memory build | index build | search p50 / p95 | reader p50 / p95 |
|---|---:|---:|---:|---:|---:|
| ruler_qa1_197K | 50 | 718 ms | 90 ms | 4.0 / 5.5 ms | 2.82 / 7.13 s |
| ruler_qa2_421K | 106 | 2836 ms | 193 ms | 7.6 / 9.9 ms | 3.00 / 7.82 s |
| eventqa_65536 | 17 | 98 ms | 24 ms | 1.3 / 1.9 ms | 2.64 / 3.56 s |
| eventqa_131072 | 33 | 256 ms | 44 ms | 2.6 / 3.8 ms | 2.69 / 6.05 s |
| eventqa_full | 134 | 3761 ms | 194 ms | 9.6 / 17.0 ms | 2.65 / 3.37 s |
| longmemeval_s* | 90 | 2095 ms | 129 ms | 6.6 / 10.8 ms | 2.67 / 4.05 s |
| factconsolidation_sh_6k | 2 | 10 ms | 4 ms | 0.19 / 0.28 ms | 0.74 / 1.20 s |
| factconsolidation_sh_32k | 9 | 55 ms | 17 ms | 0.61 / 1.05 ms | 2.58 / 7.55 s |
| factconsolidation_sh_64k | 17 | 108 ms | 26 ms | 1.38 / 1.64 ms | 3.17 / 8.30 s |
| factconsolidation_sh_262k | 67 | 1157 ms | 99 ms | 4.19 / 5.93 ms | 3.16 / 8.66 s |
| factconsolidation_mh_6k | 2 | 10 ms | 4 ms | 0.16 / 0.20 ms | 0.75 / 1.14 s |
| factconsolidation_mh_32k | 9 | 47 ms | 15 ms | 0.62 / 0.79 ms | 2.64 / 7.33 s |
| factconsolidation_mh_64k | 17 | 108 ms | 26 ms | 1.24 / 1.57 ms | 3.09 / 9.06 s |
| factconsolidation_mh_262k | 67 | 1133 ms | 94 ms | 4.70 / 5.89 ms | 3.16 / 8.39 s |
| detective_qa | 32 | 299 ms | 43 ms | 2.11 / 3.46 ms | 4.34 / 8.09 s |
| infbench_sum_eng_shots2 | 43 | 510 ms | 52 ms | 2.27 / 6.56 ms | 16.69 / 19.00 s |
| icl_banking77_5900shot_balance | 26 | 102 ms | 34 ms | 2.27 / 3.29 ms | 2.81 / 8.26 s |
| icl_clinic150_7050shot_balance | 27 | 56 ms | 34 ms | 2.65 / 3.56 ms | 3.99 / 10.72 s |
| icl_nlu_8296shot_balance | 27 | 61 ms | 35 ms | 1.51 / 2.69 ms | 2.95 / 8.88 s |
| icl_trec_coarse_6600shot_balance | 26 | 130 ms | 32 ms | 0.90 / 1.62 ms | 2.52 / 3.29 s |
| icl_trec_fine_6400shot_balance | 26 | 174 ms | 36 ms | 0.93 / 1.80 ms | 2.83 / 3.74 s |
| recsys_redial_full | 363 | 24033 ms | 539 ms | 28.99 / 33.71 ms | 4.93 / 6.32 s |

Reader latency excludes requests rejected by the content filter (fail-fast
4xx, no retry backoff). InfBench's reader latency is high because the task asks
for a 1000–1200-word summary (avg output ~1,100 tokens).

**Memory build is superlinear in context length.** Average time per chunk store
grows with the number of stored chunks: 12 ms at 50 chunks (RULER-QA1),
25 ms at 106 (RULER-QA2), 26–38 ms at 131–182 (EventQA full contexts),
65 ms at 363 (RecSys) — so total ingest grows roughly quadratically (718 ms →
2.8 s → 7.2 s → 24.0 s). The episodic store path (`src/storage/episodic.ts`
`store()`) reads the whole day file and rewrites it with the new record on
every `store()` (`existing + newContent` → temp file → rename), i.e. O(total
stored bytes) per write. For a 363-chunk context that is 24 s of mostly
rewriting the same file; `storeBatch` exists but the harness calls `store()`
per chunk. Candidate fix: append in `store()` or batch the chunk stores.

## Known limits of this round

- One seed, one reader/judge model (`qwen3.8-flash` on `bailian-token-plan`),
  temperature 0. Not comparable with the paper's gpt-4o-mini numbers.
- No embedding provider → keyword-only retrieval (semantic leg off).
- Provider content moderation blocks part of EventQA and 4/100 InfBench inputs
  (see †); Rejected calls count as 0.
- For DetectiveQA and ICL the official exact_match is 0% because of the
  prompt/score-format mismatch; the formatted-normalised number is also shown.
- RULER / EventQA / InfBench use top-k = 10.

## Reproduce

```bash
npm run build

python benchmarks/memoryagentbench/run.py \
  --benchmark-dir /path/to/MemoryAgentBench \
  --dataset-config Conflict_Resolution/Factconsolidation_sh_6k.yaml \
  --out benchmarks/memoryagentbench/results/factconsolidation_sh_6k.json

# LLM-judged sub-datasets (longmemeval, infbench)
python benchmarks/memoryagentbench/judge.py \
  --benchmark-dir /path/to/MemoryAgentBench \
  --dataset-config Long_Range_Understanding/InfBench_sum.yaml \
  --results benchmarks/memoryagentbench/results/infbench_sum_eng_shots2.json
```

The runner needs Python packages `datasets tiktoken nltk numpy rouge_score
editdistance pyyaml python-dotenv openai backoff`; the RecSys metric needs
`processed_data/Recsys_Redial/entity2id.json` from the HF dataset repo, and the
runner chdirs to the benchmark checkout so the upstream relative path resolves.
Reader/judge providers come from `~/.openclaw/openclaw.json` (same client as
`benchmarks/longmemeval`). `--max-queries N` / `--max-contexts N` override the
dataset config's sample limits; `judge.py --resume` reuses prior judge fields.
Full retrieval dumps (`*.retrieval.json`) are written next to each result and
are git-ignored (reproducible).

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
