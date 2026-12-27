# LoCoMo benchmark harness (claw-mem)

Runs the **LoCoMo** question-answering benchmark against claw-mem using the
upstream dataset, prompt and scoring code.

- Paper: Maharana et al., *Evaluating Very Long-Term Conversational Memory of
  LLM Agents*, ACL 2024.
- Upstream: <https://github.com/snap-research/locomo> @ `3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376`
  (protocol: `scripts/evaluate_rag_gpts.sh`, `task_eval/evaluate_qa.py`,
  `task_eval/gpt_utils.py`, `task_eval/evaluation.py`).
- Dataset: `data/locomo10.json`, SHA-256
  `79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4`
  — 10 conversations, 272 sessions, 5,882 dialog turns, 1,986 QA pairs
  (multi-hop 282 · temporal 321 · open-domain 96 · single-hop 841 · adversarial 446).

## Protocol

Official retrieval-augmented QA setting (`--use-rag --rag-mode dialog`):

1. **Ingest** — every dialog turn becomes one episodic memory in a fresh
   workspace: `{speaker} said, "{text}"` (+ `and shared {blip_caption}` when an
   image caption is present). Metadata carries the session date/time and the
   LoCoMo `dia_id`. Dialog mode is used (no observations / session summaries),
   the same unit the upstream RAG baseline retrieves from.
2. **Retrieve** — `MemoryManager.search(question, undefined, topK)` with the
   question text only (never the gold fact/answer). This is the same code path
   the OpenClaw `memory_search` tool calls.
3. **Answer** — the official `QA_PROMPT` / `QA_PROMPT_CAT_5` text, temperature 0,
   `max_tokens=32`. Category 2 gets the official date hint; category 5 becomes
   the official two-option multiple choice (option order seeded, `random.seed`
   equivalent).
4. **Score** — the official `eval_question_answering` logic: Porter-stemmed
   token F1 for categories 1–4 (category 1 uses the multi-answer split), and
   the "not mentioned"/"no information available" refusal check for category 5.
   `evaluate.py` copies those metric functions from the upstream repo
   (`nltk.stem.PorterStemmer` is used when installed; otherwise a local port).

Reader model for the numbers below: **`qwen4-max`** (Alibaba Bailian
token-plan), thinking disabled. Reader ≠ the paper's `gpt-3.5-turbo` reader, so
compare with the paper/other systems only as an indication — the paper's
gpt-3.5 RAG scores are 38.8 / 39.7 / 41.0 / 40.5 overall for top-k 5/10/25/50.

## Results — claw-mem v8.0.1 + #59 search-window fix (2026-12-27)

F1 percent (higher is better). `Evidence recall` is the share of evidence
dialog ids present in the retrieved top-k (the official `recall@k`).

| top-k | Single Hop | Multi Hop | Temporal | Open-Domain | Adversarial | **Overall** | Evidence recall |
|------:|-----------:|----------:|---------:|------------:|------------:|------------:|----------------:|
| 5  | 48.3 | 21.8 | 47.3 | 26.6 | 92.8 | **53.3** | 52.2 |
| 10 | 52.7 | 27.2 | 45.8 | 23.6 | 93.0 | **55.6** | 58.1 |
| 25 | 57.5 | 33.6 | 48.6 | 25.4 | 92.4 | **58.9** | 66.4 |
| 50 | 60.5 | 37.2 | 45.0 | 23.3 | 91.9 | **59.9** | 73.2 |

These numbers are from `main` after the issue #59 fix (`search()` now scans the
full episodic store; pre-fix the 500-record window hid the oldest turns of 6/10
conversations).

Per-question results (question, prediction, F1, evidence, retrieved `dia_id`s):
`results/locomo-qa-k{5,10,25,50}.json`; aggregates in `results/summary.json`.

### Known limits found while running this (v8.0.1)

- ~~**500-record search window**~~ — fixed by #59 (`search()` / `buildIndex()`
  now read `episodic.getAll()`). Before the fix, `search()` built its candidate
  set from `episodic.getRecent(500)`: 408 / 1,986 questions (20.5%) had at least
  one evidence turn outside the window (530 / 2,815 evidence spans, 18.8%).
- **No embedding provider is configured out of the box**, so the semantic leg
  of hybrid search is disabled and retrieval here is n-gram/keyword only.
- **Category-5 option text.** Upstream `evaluate_qa.py` formats the distractor
  with `qa['answer']`, which the released LoCoMo dataset does not carry for
  444 of the 446 adversarial items; this harness uses `adversarial_answer`.
- This run measures the `search()` path (what the OpenClaw `memory_search` tool
  uses), not `hybridSearch()`.

## Reproduce

```bash
npm run build                                        # dist/ is required

node benchmarks/locomo/retrieve.mjs \
  --data /path/to/locomo/data/locomo10.json \
  --out /tmp/locomo-retrieval-k10.json \
  --topk 10

python benchmarks/locomo/evaluate.py \
  --retrieval /tmp/locomo-retrieval-k10.json \
  --out /tmp/locomo-eval-k10.json \
  --provider bailian-token-plan --model qwen4-max
```

Requirements: Node 20+, Python 3.10+, `pip install nltk` (optional; a Porter
stemmer port is bundled as fallback). `evaluate.py` reads the provider
`baseUrl`/`apiKey` from `~/.openclaw/openclaw.json`; pass `--provider` /
`--model` to pick a different OpenAI-compatible or Anthropic-messages provider.

`retrieve.mjs` flags: `--conversation conv-26,conv-30` for a subset,
`--topk` for k. `evaluate.py` flags: `--workers`, `--limit` (debug),
`--max-tokens`, `--seed`.
