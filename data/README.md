# Synthetic benchmark fixtures

The JSON files in `data/convomem/`, `data/locomo/` and `data/longmemeval/` are
**template-generated synthetic smoke fixtures** used only by
`tests/performance/memory-benchmarks.test.ts`.

They are **not** the official ConvoMem, LoCoMo or LongMemEval datasets, were
not produced by those projects, and do not follow their protocols. Numbers
from these fixtures must not be compared with published benchmark scores.
The official-protocol evaluations (real datasets, official prompts and
scoring) live under `benchmarks/locomo/` and `benchmarks/longmemeval/`; only
those results are reported in the repository README.

## Origin

- Generated from hard-coded sentence templates plus random timestamps — no
  external dataset and no LLM were involved. The generator was
  `benchmarks/scripts/generate_test_data_v2.py` (git history; removed in
  `00fe23bd`, 2026-06-21, "remove Python benchmarks").
- Tracked since v2.3.0 (2026-04-27, commit `75eac022`).
- `facts.json` is the same template rows pre-flattened for the smoke runner.

## Coverage (exact duplicate counts)

| Fixture | Rows | Distinct `(question, answer, fact)` tuples | Distinct question strings |
|---|---:|---:|---:|
| `convomem/dataset.json` | 1000 | 63 | 6 |
| `locomo/qa_pairs.json` | 250 | 5 | 5 |
| `longmemeval/test_data.json` | 500 | 97 | 23 |

The fixtures repeat the same few facts many times, so unique-sample coverage is
very low. They can only smoke-test whether retrieval puts an answer-bearing
memory in the top-k — not estimate real answer quality.

## Pinned contents (v8.0.1)

| File | Bytes | SHA-256 |
|---|---:|---|
| `convomem/dataset.json` | 520264 | `ca5aa9d5a3532640af63e883413d3af860de63d5f138628047df257de2902b81` |
| `convomem/facts.json` | 176196 | `0d93713738470a3ea96d78cca64b12c7c20808b20577426f5bba132f39434579` |
| `locomo/qa_pairs.json` | 62102 | `2060acb7579ca5956aa06144893a9ad6d9f2395e8b3fb6fdfda755cfa11decbd` |
| `locomo/facts.json` | 47752 | `2fe6ab9ff9e9491cd5e1fe8fb024320aa8a960b7ab9791e69beb98c3a64ec928` |
| `locomo/conversations.json` | 60357 | `6d773a3d2fc122164ae8e6220abc09e13ee6e18a38648774a4ef8c06d770b86d` |
| `longmemeval/test_data.json` | 174896 | `6ee85165c83333f1acff3b9cb7c97bb465974235818205deb172eb70dd1c7d8f` |
| `longmemeval/facts.json` | 71976 | `e0b48c498028e7088d0743990f357890208a655f2f10039d58916e4733e7dca1` |

Recount duplicates with:

```bash
python3 - <<'EOF'
import json
for f in ["data/convomem/dataset.json", "data/locomo/qa_pairs.json", "data/longmemeval/test_data.json"]:
    rows = json.load(open(f))
    tuples = {(r.get("question"), r.get("expected", r.get("answer", r.get("ground_truth"))), r.get("fact")) for r in rows}
    print(f, len(rows), len(tuples), len({r.get("question") for r in rows}))
EOF
```
