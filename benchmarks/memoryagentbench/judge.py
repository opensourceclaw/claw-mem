#!/usr/bin/env python3
"""LLM-judge scoring for MemoryAgentBench sub-datasets whose official metric is
an LLM judge:

  * longmemeval_s*  — the upstream `get_anscheck_prompt` answer-check template
    (yes/no per question; abstention questions use the abstention template).
  * infbench_sum    — the upstream summarization judge (fluency / recall /
    precision prompts, combined into the benchmark's F1).

Takes a run.py result file, adds per-question judge labels, and writes a
`.judged.json` next to it plus a summary block. The judge model comes from
~/.openclaw/openclaw.json through benchmarks/longmemeval/llm_client.py.

Usage:
  python benchmarks/memoryagentbench/judge.py \
    --benchmark-dir /path/to/MemoryAgentBench \
    --dataset-config Accurate_Retrieval/LongMemEval/Longmemeval_s_star.yaml \
    --results benchmarks/memoryagentbench/results/longmemeval_s_star.json
"""

import argparse
import json
import os
import re
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

HERE = Path(__file__).resolve().parent


def parse_args():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--benchmark-dir", required=True)
    p.add_argument("--dataset-config", required=True)
    p.add_argument("--results", required=True, help="run.py result json")
    p.add_argument("--out", default=None, help="default: <results>.judged.json")
    p.add_argument("--provider", default="bailian-token-plan")
    p.add_argument("--model", default="qwen3.8-flash", help="judge model")
    p.add_argument("--workers", type=int, default=16)
    p.add_argument("--resume", action="store_true",
                   help="reuse judge fields already present in the output file and only judge the rest")
    return p.parse_args()


def parse_json_loose(text, prefer=()):
    """Same idea as upstream summarization_evaluate.parse_json, but tries the
    candidate objects newest-first because the judge's reasoning prose can
    contain example braces of its own. `prefer` requires those keys."""
    text = text or ""
    for pattern in (r"\{.*?\}", r"```(?:json)?\s*(\{.*?\})\s*```"):
        for cand in reversed(re.findall(pattern, text, re.DOTALL)):
            try:
                obj = json.loads(cand)
                if isinstance(obj, dict) and all(k in obj for k in prefer):
                    return obj
            except Exception:
                continue
    return None


def main():
    args = parse_args()
    bench_dir = Path(args.benchmark_dir).expanduser().resolve()
    results_path = Path(args.results).expanduser().resolve()
    out_path = Path(args.out).expanduser().resolve() if args.out else results_path.with_suffix(".judged.json")

    sys.path.insert(0, str(bench_dir))
    sys.path.insert(0, str(bench_dir / "llm_based_eval"))
    sys.path.insert(0, str(HERE.parent / "longmemeval"))
    import yaml
    from utils.eval_data_utils import load_eval_data
    from llm_client import load_provider, make_client
    from longmem_qa_evaluate import get_anscheck_prompt
    from summarization_evaluate import (
        fluency_prompt_book, recall_prompt_book, precision_prompt_book,
    )

    cfg_path = Path(args.dataset_config)
    if not cfg_path.exists():
        cfg_path = bench_dir / "configs" / "data_conf" / args.dataset_config
    dataset_config = yaml.safe_load(cfg_path.read_text())
    sub = dataset_config["sub_dataset"]

    print(f"[judge] loading dataset metadata for {sub}...", flush=True)
    loaded = load_eval_data(dataset_config)
    rows = loaded["data"] if isinstance(loaded, dict) and "data" in loaded else loaded

    # NB: qa_pair_ids repeat across contexts (e.g. longmemeval_s*_no0..no59 in
    # every row), so the metadata map must be keyed by (context, query).
    meta = {}
    for ri, row in enumerate(rows):
        md = row.get("metadata", {})
        qids = md.get("question_ids") or []
        qtypes = md.get("question_types") or []
        qa_pair_ids = md.get("qa_pair_ids") or []
        keypoints = md.get("keypoints") or []
        n = len(row.get("questions", []))
        for i in range(n):
            meta[(ri, i)] = {
                "question": row["questions"][i],
                "answer": row["answers"][i] if i < len(row.get("answers", [])) else "",
                "question_id": qids[i] if i < len(qids) else None,
                "question_type": qtypes[i] if i < len(qtypes) else None,
                "keypoints": keypoints,
                "qa_pair_id": qa_pair_ids[i] if i < len(qa_pair_ids) else None,
                "row": ri, "index": i,
            }

    res = json.loads(results_path.read_text())
    queries = res["queries"]

    def meta_for(rec):
        return meta.get((int(rec["context_id"]), int(rec["query_id"]))) or {}

    api, base_url, api_key, judge_model = load_provider(args.provider, args.model)
    call = make_client(api, base_url, api_key, judge_model)

    if "longmemeval" in sub:
        def run_one(rec):
            m = meta_for(rec)
            question = m.get("question") or rec["formatted_query"]
            answer = m.get("answer")
            qtype = m.get("question_type") or "single-session-user"
            abstention = "_abs" in str(m.get("question_id") or "")
            prompt = get_anscheck_prompt(qtype, question, answer, rec["output"], abstention=abstention)
            try:
                text, usage = call([{"role": "user", "content": prompt}], 10)
                label = "yes" in text.lower()
                err = None
            except Exception as e:  # noqa: BLE001
                text, usage, label, err = "", {}, False, f"{type(e).__name__}: {e}"
            return {"judge_label": label, "judge_raw": text, "judge_error": err,
                    "judge_question_type": qtype, "judge_abstention": abstention}

        if args.resume and out_path.exists():
            prev = json.loads(out_path.read_text())
            prev_by_key = {(str(r.get("context_id")), str(r.get("query_id"))): r
                           for r in prev.get("queries", [])}
            for rec in queries:
                old = prev_by_key.get((str(rec.get("context_id")), str(rec.get("query_id"))))
                if old and "judge_label" in old and not old.get("judge_error"):
                    for k in ("judge_label", "judge_raw", "judge_error",
                              "judge_question_type", "judge_abstention"):
                        rec[k] = old.get(k)

        pending = [i for i, r in enumerate(queries) if r.get("judge_label") is None]
        print(f"[judge] {len(pending)}/{len(queries)} need judging", flush=True)
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(run_one, queries[i]): i for i in pending}
            for n, fut in enumerate(as_completed(futs), 1):
                queries[futs[fut]].update(fut.result())
                if n % 50 == 0 or n == len(futs):
                    print(f"[judge] {n}/{len(futs)} judged", flush=True)

        labels = [1 if r.get("judge_label") else 0 for r in queries]
        overall = 100 * sum(labels) / len(labels)
        by_type = {}
        for r, lab in zip(queries, labels):
            t = r.get("judge_question_type") or "unknown"
            by_type.setdefault(t, []).append(lab)
        by_type_acc = {t: round(100 * sum(v) / len(v), 2) for t, v in sorted(by_type.items())}
        abst = [lab for r, lab in zip(queries, labels) if r.get("judge_abstention")]
        judge_summary = {
            "judge_model": judge_model,
            "judge_metric": "llm_answer_check_accuracy_pct",
            "judge_accuracy_pct": round(overall, 2),
            "judge_by_type_pct": by_type_acc,
            "judge_abstention_pct": round(100 * sum(abst) / len(abst), 2) if abst else None,
            "judge_errors": sum(1 for r in queries if r.get("judge_error")),
        }

    elif "infbench" in sub:
        def run_one(rec):
            m = meta_for(rec)
            output = (rec.get("output") or "").strip()
            keypoints = m.get("keypoints") or []
            expert_summary = m.get("answer")
            if isinstance(expert_summary, list):
                expert_summary = expert_summary[0] if expert_summary else ""
            prompts = {
                "fluency": fluency_prompt_book.format(text=output),
                "recall": recall_prompt_book.format(
                    keypoints="\n".join(f"{i + 1}. {kp}" for i, kp in enumerate(keypoints)),
                    summary=output,
                ),
                "precision": precision_prompt_book.format(expert_summary=expert_summary, summary=output),
            }
            out = {"keypoints_total": len(keypoints)}
            # The recall/precision prompts ask for step-by-step reasoning before
            # the JSON line; 400 tokens truncates the reasoning and loses the
            # JSON. Upstream's judge has no such small cap.
            max_tokens = {"fluency": 200, "recall": 16000, "precision": 16000}
            for kind, prompt in prompts.items():
                try:
                    text, _ = call([{"role": "user", "content": prompt}], max_tokens[kind])
                    parsed = parse_json_loose(text)
                    out[f"{kind}_raw"] = text
                    out[f"{kind}"] = parsed.get(kind) if isinstance(parsed, dict) else None
                    if kind == "precision" and isinstance(parsed, dict):
                        out["precision_sentence_count"] = parsed.get("sentence_count")
                except Exception as e:  # noqa: BLE001
                    out[f"{kind}_error"] = f"{type(e).__name__}: {e}"
                    out[f"{kind}"] = None
            return out

        if args.resume and out_path.exists():
            prev = json.loads(out_path.read_text())
            prev_by_key = {(str(r.get("context_id")), str(r.get("query_id"))): r
                           for r in prev.get("queries", [])}
            for rec in queries:
                old = prev_by_key.get((str(rec.get("context_id")), str(rec.get("query_id"))))
                j = (old or {}).get("infbench_judge")
                if j and all(j.get(k) is not None for k in ("fluency", "recall", "precision")):
                    rec["infbench_judge"] = j

        def complete(rec):
            j = rec.get("infbench_judge") or {}
            return all(j.get(k) is not None for k in ("fluency", "recall", "precision"))

        pending = [i for i, r in enumerate(queries) if not complete(r)]
        print(f"[judge] {len(pending)}/{len(queries)} need judging", flush=True)
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(run_one, queries[i]): i for i in pending}
            for n, fut in enumerate(as_completed(futs), 1):
                queries[futs[fut]]["infbench_judge"] = fut.result()
                if n % 20 == 0 or n == len(futs):
                    print(f"[judge] {n}/{len(futs)} judged", flush=True)

        def num(x):
            return x if isinstance(x, (int, float)) else None

        recs = []
        for r in queries:
            j = r["infbench_judge"]
            kp = j.get("keypoints_total") or 0
            recall_n = num(j.get("recall"))
            prec_n = num(j.get("precision"))
            flu = num(j.get("fluency"))
            prec_total = j.get("precision_sentence_count")
            if prec_total is None:
                # older judged files did not store it; re-read the final JSON
                # line (a dict with sentence_count) from the raw judge text
                raw_p = j.get("precision_raw") or ""
                parsed_p = parse_json_loose(raw_p, prefer=("sentence_count",))
                if isinstance(parsed_p, dict):
                    prec_n = parsed_p.get("precision", prec_n)
                    prec_total = parsed_p.get("sentence_count")
            rec_frac = (recall_n / kp) if (recall_n is not None and kp) else None
            if prec_n is not None and prec_total is not None:
                prec_frac = (prec_n / prec_total) if prec_total > 0 else 0.0
            else:
                prec_frac = None
            f1 = None
            if flu is not None and rec_frac is not None and prec_frac is not None:
                # upstream: rec+prec == 0 -> 0 (and a 0 fluency multiplies to 0)
                f1 = (flu * 2 * rec_frac * prec_frac / (rec_frac + prec_frac)
                      if (rec_frac + prec_frac) > 0 else 0)
            recs.append({"recall": rec_frac, "precision": prec_frac, "fluency": flu, "f1": f1})

        def mean(vals):
            vals = [v for v in vals if v is not None]
            return round(100 * statistics.mean(vals), 2) if vals else None

        judge_summary = {
            "judge_model": judge_model,
            "judge_metric": "infbench_llm_judge_f1",
            "judge_n": len(recs),
            "judge_recall_pct": mean([r["recall"] for r in recs]),
            "judge_precision_pct": mean([r["precision"] for r in recs]),
            "judge_fluency_pct": mean([r["fluency"] for r in recs]),
            "judge_f1_pct": mean([r["f1"] for r in recs]),
            "judge_missing": sum(1 for r in recs if r["f1"] is None),
        }
    else:
        raise SystemExit(f"no judge defined for sub_dataset={sub}")

    res["summary"]["judge"] = judge_summary
    res["meta"]["judge"] = {"provider": args.provider, "model": judge_model, "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    out_path.write_text(json.dumps(res, indent=2))
    print(f"[judge] wrote {out_path}")
    print(f"[judge] summary: {json.dumps(judge_summary)}")


if __name__ == "__main__":
    main()
