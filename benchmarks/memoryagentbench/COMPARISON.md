# MemoryAgentBench: claw-mem vs Mem0 / Letta / Zep

Comparison on the same benchmark — **MemoryAgentBench** (HUST-AI-HYZ, Hu et al., ICLR 2026) — using its published results and our full-suite run.

## Sources and protocol

- **claw-mem**: this repository's full round (`results/summary.json`, 22 runs / 3,671 questions); RAG-agent protocol from `README.md`; reader + judge `qwen3.8-flash` (bailian-token-plan, temperature 0, thinking off).
- **Mem0 / Letta / Zep**: benchmark paper *arXiv:2507.05257v4*, Table 3 "Overall Performance Comparison" and Table 7 (TTL per-dataset). All RAG agents and commercial memory agents in that table use a **GPT-4o-mini backbone** (stated in the Table 3 caption). Fetched 2026-12-27: <https://arxiv.org/html/2507.05257v4>.
- **Letta**: the paper lists it as "MemGPT" (appendix C.3 describes the Letta API `insert_passage()` / `send_message()`; the benchmark repository config is `Agentic_memory_gpt-4o-mini-letta.yaml` using the Letta client). Same system.

The reader differs (qwen3.8-flash here vs GPT-4o-mini in the paper), so the numbers are comparable in task and metric, not a controlled same-model comparison. Published rows are single runs without error bars.

## Overall comparison

| System | Reader / backbone | AR avg | TTL avg | LRU avg | SF avg | Overall |
|---|---|---:|---:|---:|---:|---:|
| **claw-mem** (this repo) | qwen3.8-flash | 64.3 | 52.8 | 47.1 | 30.5 | **48.7** |
| Mem0 | gpt-4o-mini | 32.6 | 21.2 | 20.7 | 10.0 | 21.1 |
| Letta (MemGPT) | gpt-4o-mini | 34.3 | 40.8 | 22.4 | 15.5 | 28.3 |
| Zep | gpt-4o-mini | 37.5 | 37.5 | 16.2 | 5.0 | 24.0 |
| *BM25 RAG (same-protocol baseline)* | gpt-4o-mini | 60.5 | 44.5 | 35.6 | 25.5 | 41.5 |
| *HippoRAG-v2 (structure-RAG)* | gpt-4o-mini | 65.1 | 35.8 | 36.2 | 29.5 | 41.6 |
| *GPT-4o-mini long-context (128K)* | gpt-4o-mini | 49.2 | 48.6 | 46.2 | 25.0 | 42.2 |
| *GPT-4o long-context (128K)* | gpt-4o | 58.1 | 50.0 | 54.9 | 32.5 | 48.8 |
| *Claude-3.7-Sonnet long-context (200K)* | claude-3.7-sonnet | 59.7 | 53.9 | 62.2 | 22.5 | 49.6 |
| *GPT-5-mini long-context (400K)* | gpt-5-mini | 74.4 | 48.6 | 66.2 | 53.0 | 60.6 |

Columns: AR = Accurate Retrieval, TTL = Test-Time Learning, LRU = Long-Range Understanding, SF = Selective Forgetting. Overall is the unweighted mean of the four capability averages (the paper's aggregation). *Italic* rows are the paper's reference rows, shown to locate claw-mem and the three systems on the same table.

## Sub-metric detail

| System | SH-QA | MH-QA | LME(S*) | EventQA | MCC | Recom. | Summ. | DetQA | FC-SH | FC-MH |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **claw-mem** | 64.0 | 59.0 | 47.0 | 87.0 | 90.6 | 15.0 | 23.7 | 70.4 | 57.0 | 4.0 |
| Mem0 | 25.0 | 32.0 | 36.0 | 37.5 | 32.4 | 10.0 | 4.8 | 36.6 | 18.0 | 2.0 |
| Letta (MemGPT) | 41.0 | 38.0 | 32.0 | 26.2 | 67.6 | 14.0 | 2.5 | 42.3 | 28.0 | 3.0 |
| Zep | 44.0 | 25.0 | 38.3 | 42.5 | 62.8 | 12.1 | 4.2 | 28.2 | 7.0 | 3.0 |

claw-mem footnotes:

- **LME(S*)** is scored by the benchmark's LLM answer-check prompt with `qwen3.8-flash` (the paper uses a GPT-4o judge).
- **MCC** = mean over the five ICL datasets, scored as format-normalised exact match (strip the `label:` prefix). Raw strict `exact_match` is 0 for any prompt-following output (the benchmark prompt asks for `label: N`).
- **DetQA** = format-normalised exact match (parse the JSON `answer` field). Raw `exact_match` 0.0; official `substring_exact_match` 81.7.
- **EventQA** = `eventqa_full`; 3/500 reader calls rejected by the Bailian content filter and counted 0 (success-only 87.5%).
- **Summ.** = InfBench LLM-judge F1 with `qwen3.8-flash` (recall 28.6 / precision 25.2 / fluency 96.0).

## TTL per dataset (ICL)

| System | BANKING77 | CLINIC150 | NLU | TREC-Coarse | TREC-Fine | MCC avg |
|---|---:|---:|---:|---:|---:|---:|
| **claw-mem** | 95.0 | 97.0 | 89.0 | 89.0 | 83.0 | 90.6 |
| Mem0 | 35.0 | 37.0 | 35.0 | 29.0 | 26.0 | 32.4 |
| Letta (MemGPT) | 89.0 | 83.0 | 79.0 | 56.0 | 31.0 | 67.6 |
| Zep | 83.0 | 74.0 | 70.0 | 50.0 | 37.0 | 62.8 |
| BM25 RAG | 89.0 | 89.0 | 84.0 | 62.0 | 53.0 | 75.4 |

## Reading the gap

- claw-mem is ahead of all three commercial memory agents on every capability average: AR 64.3 vs 32.6 / 34.3 / 37.5; TTL 52.8 vs 21.2 / 40.8 / 37.5; LRU 47.1 vs 20.7 / 22.4 / 16.2; SF 30.5 vs 10.0 / 15.5 / 5.0. Overall 48.7 vs 21.1 (Mem0) / 28.3 (Letta) / 24.0 (Zep).
- The largest separations are on Selective Forgetting (FC-SH 57.0 vs 18.0 / 28.0 / 7.0; FC-MH 4.0 vs 2.0 / 3.0 / 3.0), EventQA (87.0 vs 37.5 / 26.2 / 42.5) and LRU (Summ 23.7 vs 4.8 / 2.5 / 4.2; DetQA 70.4 vs 36.6 / 42.3 / 28.2).
- The gap is **not** a like-for-like reader comparison: the paper's rows use GPT-4o-mini, our run uses qwen3.8-flash. claw-mem here is also run in the RAG-agent setting (chunks as episodic memories + question-only top-10 retrieval), i.e. the closest published reference is the BM25 RAG row (41.5 overall, GPT-4o-mini), not an agentic-memory agent. Against BM25, claw-mem is +7.2 overall with a different reader; SH-QA is 2.0 points lower, MH-QA 3.0 points higher.
- A reader-controlled comparison would need Mem0/Letta/Zep rerun with `qwen3.8-flash` (Zep cloud needs an API key, Letta a server/DB, Mem0 an embedding provider — none configured here), or claw-mem rerun with GPT-4o-mini (not available in this environment). Not attempted here.

## Files

- `benchmarks/memoryagentbench/results/comparison.json` — machine-readable values (claw-mem columns, published rows, TTL per-dataset).
- `benchmarks/memoryagentbench/results/summary.json` — claw-mem run totals (22 runs, 3,671 questions).
- `benchmarks/memoryagentbench/results/*.json` — per-question results.

## Citation

```bibtex
@inproceedings{hu2026evaluating,
  title={Evaluating Memory in {LLM} Agents via Incremental Multi-Turn Interactions},
  author={Yuanzhe Hu and Yu Wang and Julian McAuley},
  booktitle={The Fourteenth International Conference on Learning Representations},
  year={2026},
  url={https://openreview.net/forum?id=DT7JyQC3MR}
}
```
