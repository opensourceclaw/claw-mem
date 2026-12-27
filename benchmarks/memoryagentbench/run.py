#!/usr/bin/env python3
"""MemoryAgentBench question-answering harness for claw-mem.

Protocol (HUST-AI-HYZ/MemoryAgentBench):

  1. A context is split into 4096-token sentence-aligned chunks with the
     benchmark's own ConversationCreator / chunk_text_into_sentences.
  2. Every chunk is delivered as one memorization message (the benchmark's
     memorization template) and stored in a fresh claw-mem workspace as an
     episodic memory.
  3. Each question is answered by retrieval-augmented generation: claw-mem
     search(question) returns top-k chunks, the retrieved chunks are labelled
     `Memory 1..k`, and a reader model answers from them using the benchmark's
     RAG query template.
  4. Scoring is the benchmark's post_process / calculate_metrics (substring
     exact match for Accurate Retrieval and Conflict Resolution, exact match
     for Long-Range Understanding / Test-Time Learning, ...).

The MemoryAgentBench checkout is passed with --benchmark-dir; its utilities
are imported rather than vendored. Reader models come from
~/.openclaw/openclaw.json via benchmarks/longmemeval/llm_client.py.

Usage:
  python benchmarks/memoryagentbench/run.py \
    --benchmark-dir /path/to/MemoryAgentBench \
    --dataset-config Conflict_Resolution/Factconsolidation_sh_6k.yaml \
    --out benchmarks/memoryagentbench/results/factconsolidation_sh_6k.json
"""

import argparse
import json
import math
import os
import re
import statistics
import subprocess
import sys
import time
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


def parse_args():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--benchmark-dir", required=True, help="path to the MemoryAgentBench checkout")
    p.add_argument("--dataset-config", required=True,
                   help="path to a MemoryAgentBench dataset yaml (or path relative to configs/data_conf)")
    p.add_argument("--out", required=True, help="where to write the per-query results json")
    p.add_argument("--provider", default="bailian-token-plan",
                   help="provider name in ~/.openclaw/openclaw.json (default: bailian-token-plan)")
    p.add_argument("--model", default="qwen3.8-flash",
                   help="reader model id (default: qwen3.8-flash)")
    p.add_argument("--topk", type=int, default=10, help="retrieved chunks per query (default: 10)")
    p.add_argument("--workers", type=int, default=16, help="reader call concurrency (default: 16)")
    p.add_argument("--max-contexts", type=int, default=None,
                   help="override dataset_config max_test_samples (number of contexts)")
    p.add_argument("--max-queries", type=int, default=0,
                   help="global query cap across contexts, like --max_test_queries_ablation (0 = all)")
    p.add_argument("--no-node", action="store_true",
                   help="skip the node bridge and reuse an existing --retrieval file")
    p.add_argument("--retrieval", default=None,
                   help="path to an existing retrieval JSON (used with --no-node, or as where to write it)")
    return p.parse_args()


def extract_retrieval_query(message: str) -> str:
    """Mirror AgentWrapper._extract_retrieval_query from MemoryAgentBench."""
    for pattern in (r"Now Answer the Question:\s*(.*)", r"Here is the conversation:\s*(.*)"):
        match = re.search(pattern, message, re.DOTALL)
        if match:
            return "".join(match.groups())
    return message


def pct(sorted_vals, q):
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(round(q * (len(sorted_vals) - 1)))))
    return sorted_vals[idx]


def main():
    args = parse_args()
    bench_dir = Path(args.benchmark_dir).expanduser().resolve()
    if not (bench_dir / "conversation_creator.py").exists():
        raise SystemExit(f"not a MemoryAgentBench checkout: {bench_dir}")

    # Resolve output paths before chdir; upstream post_process for RecSys reads
    # ./processed_data/Recsys_Redial/entity2id.json relative to the cwd.
    out_path = Path(args.out).expanduser().resolve()
    retrieval_arg = Path(args.retrieval).expanduser().resolve() if args.retrieval else None

    sys.path.insert(0, str(bench_dir))
    sys.path.insert(0, str(HERE.parent / "longmemeval"))  # reuse llm_client.py
    import yaml
    from conversation_creator import ConversationCreator
    from utils.templates import get_template
    from utils.eval_other_utils import post_process
    from llm_client import load_provider, make_client

    cfg_path = Path(args.dataset_config)
    if not cfg_path.exists():
        cfg_path = bench_dir / "configs" / "data_conf" / args.dataset_config
    dataset_config = yaml.safe_load(cfg_path.read_text())
    sub_dataset = dataset_config["sub_dataset"]
    agent_name = "rag_claw_mem"

    if args.max_contexts is not None:
        dataset_config["max_test_samples"] = args.max_contexts

    print(f"[memoryagentbench] {sub_dataset}: loading + chunking via ConversationCreator...", flush=True)
    cc = ConversationCreator({"agent_name": agent_name}, dataset_config)
    all_chunks = cc.get_chunks()
    all_qas = cc.get_query_and_answers()

    # ── truncate queries if a global cap was requested (like main.py ablation)
    work = []
    remaining = args.max_queries if args.max_queries > 0 else None
    for ci, (chunks, qas) in enumerate(zip(all_chunks, all_qas)):
        if remaining is not None and remaining <= 0:
            break
        pairs = qas if remaining is None else qas[:remaining]
        if not pairs:
            continue
        work.append({"id": str(ci), "chunks": chunks, "pairs": pairs})
        if remaining is not None:
            remaining -= len(pairs)

    n_queries = sum(len(w["pairs"]) for w in work)
    print(f"[memoryagentbench] {sub_dataset}: {len(work)} contexts, {n_queries} queries "
          f"({len(work[0]['chunks']) if work else 0} chunks in first context)", flush=True)

    memorize_tpl = get_template(sub_dataset, "memorize", agent_name)
    has_ts = "{time_stamp}" in memorize_tpl
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")

    def memorize_text(chunk: str) -> str:
        if has_ts:
            return memorize_tpl.format(context=chunk, time_stamp=stamp)
        return memorize_tpl.format(context=chunk)

    jobs = {
        "topK": args.topk,
        "contexts": [
            {
                "id": w["id"],
                "chunks": [memorize_text(c) for c in w["chunks"]],
                "queries": [
                    {"id": qi, "query": extract_retrieval_query(qa[0])}
                    for qi, qa in enumerate(w["pairs"])
                ],
            }
            for w in work
        ],
    }

    if retrieval_arg:
        retrieval_file = retrieval_arg
    else:
        retrieval_file = out_path.with_suffix(".retrieval.json")
    retrieval_file.parent.mkdir(parents=True, exist_ok=True)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    os.chdir(bench_dir)  # upstream metrics use cwd-relative data files

    if not args.no_node:
        with tempfile.TemporaryDirectory(prefix="mab-jobs-") as tmpdir:
            jobs_file = Path(tmpdir) / "jobs.json"
            jobs_file.write_text(json.dumps(jobs))
            print(f"[memoryagentbench] running node bridge → {retrieval_file.name}", flush=True)
            node = os.environ.get("NODE_BIN") or "node"
            subprocess.run(
                [node, str(HERE / "retrieve.mjs"), "--jobs", str(jobs_file),
                 "--out", str(retrieval_file), "--topk", str(args.topk)],
                check=True,
            )
    retrieval = json.loads(retrieval_file.read_text())
    if len(retrieval["contexts"]) != len(work):
        raise SystemExit(f"retrieval contexts {len(retrieval['contexts'])} != work {len(work)}")

    # ── build reader prompts and call the reader model concurrently
    api, base_url, api_key, model = load_provider(args.provider, args.model)
    call = make_client(api, base_url, api_key, model)
    system_message = get_template(sub_dataset, "system", agent_name)
    max_tokens = int(dataset_config["generation_max_length"])

    items = []
    for w, rc in zip(work, retrieval["contexts"]):
        for qi, (pair, rq) in enumerate(zip(w["pairs"], rc["queries"])):
            formatted_query, answer, qa_pair_id = pair
            memory_string = "\n".join(
                f"Memory {i + 1}:\n{as_text(r.get('content', ''))}\n"
                for i, r in enumerate(rq["results"])
            )
            user_message = memory_string + "\n" + formatted_query
            items.append({
                "context_id": w["id"],
                "query_id": qi,
                "qa_pair_id": qa_pair_id,
                "formatted_query": formatted_query,
                "answer": answer,
                "messages": [
                    {"role": "system", "content": system_message},
                    {"role": "user", "content": user_message},
                ],
                "searchMs": rq.get("searchMs"),
                "retrieved": [r.get("content", "") for r in rq["results"]],
            })

    def run_one(item):
        t0 = time.time()
        error = None
        text, usage = "", {}
        try:
            text, usage = call(item["messages"], max_tokens)
        except Exception as e:  # noqa: BLE001
            error = f"{type(e).__name__}: {e}"
        latency_ms = round((time.time() - t0) * 1000, 1)
        metrics, extra = {}, {}
        try:
            metrics, extra = post_process({"output": text}, item["answer"], dataset_config)
        except Exception as e:  # noqa: BLE001
            extra = {"post_process_error": str(e)}
        return {
            **{k: item[k] for k in ("context_id", "query_id", "qa_pair_id", "formatted_query", "answer")},
            "output": text,
            "error": error,
            "metrics": metrics,
            "postProcessError": extra.get("post_process_error"),
            "parsed_output": extra.get("parsed_output"),
            "flexibleExactMatch": flexible_exact_match(sub_dataset, text, item["answer"]),
            "usage": usage,
            "readerModel": model,
            "llmLatencyMs": latency_ms,
            "searchMs": item["searchMs"],
        }

    print(f"[memoryagentbench] {sub_dataset}: calling reader {model} ({args.workers} workers)...", flush=True)
    records = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(run_one, it) for it in items]
        for n, fut in enumerate(as_completed(futs), 1):
            rec = fut.result()
            records.append(rec)
            if n % 50 == 0 or n == len(futs):
                print(f"[memoryagentbench] {n}/{len(futs)} reader calls done", flush=True)

    records.sort(key=lambda r: (int(r["context_id"]), r["query_id"]))

    # ── aggregate
    metric_keys = sorted({k for r in records for k in r["metrics"]})
    avg_metrics = {
        k: round(100 * sum(r["metrics"].get(k, 0.0) for r in records) / len(records), 2)
        if records else 0.0
        for k in metric_keys
    }

    name = sub_dataset.lower()
    if "recsys" in name:
        primary = "recsys_recall@5"
    elif "icl" in name or "detective" in name:
        primary = "exact_match"
    else:
        primary = "substring_exact_match"

    search_ms = sorted(float(r["searchMs"]) for r in records if r.get("searchMs") is not None)
    llm_ms = sorted(float(r["llmLatencyMs"]) for r in records)
    in_tok = sum(int(r["usage"].get("input_tokens", 0) or 0) for r in records)
    out_tok = sum(int(r["usage"].get("output_tokens", 0) or 0) for r in records)

    ctxs = retrieval["contexts"]
    flex_vals = [r["flexibleExactMatch"] for r in records if r.get("flexibleExactMatch") is not None]
    successful = [r for r in records if not r["error"]]
    summary = {
        "sub_dataset": sub_dataset,
        "dataset_config_used": dataset_config,
        "n_contexts": len(work),
        "n_queries": len(records),
        "topk": args.topk,
        "reader": {"provider": args.provider, "model": model, "temperature": 0},
        "primary_metric": primary,
        "primary_score_pct": avg_metrics.get(primary),
        "metrics_avg_pct": avg_metrics,
        "errors": sum(1 for r in records if r["error"]),
        "success_only_primary_score_pct": round(
            100 * sum(r["metrics"].get(primary, 0.0) for r in successful) / len(successful), 2
        ) if successful else None,
        "flexible_exact_match_pct": round(100 * sum(1 for v in flex_vals if v) / len(flex_vals), 2)
        if flex_vals else None,
        "tokens": {"input": in_tok, "output": out_tok},
        "timing_ms": {
            "search_avg": round(statistics.mean(search_ms), 3) if search_ms else 0,
            "search_p50": round(pct(search_ms, 0.5), 3),
            "search_p95": round(pct(search_ms, 0.95), 3),
            "reader_avg": round(statistics.mean(llm_ms), 1) if llm_ms else 0,
            "reader_p50": round(pct(llm_ms, 0.5), 1),
            "reader_p95": round(pct(llm_ms, 0.95), 1),
        },
        "memory": {
            "chunks_total": sum(c["chunks"] for c in ctxs),
            "stored_total": sum(c["stored"] for c in ctxs),
            "failed_total": sum(c["failed"] for c in ctxs),
            "construction_ms_per_context": round(
                statistics.mean([c["memoryConstructionMs"] for c in ctxs]), 1) if ctxs else 0,
            "construction_ms_max": max([c["memoryConstructionMs"] for c in ctxs], default=0),
            "index_build_ms_avg": round(
                statistics.mean([c["indexBuildMs"] for c in ctxs]), 1) if ctxs else 0,
        },
    }

    out = {
        "meta": {
            "benchmark": "MemoryAgentBench (HUST-AI-HYZ)",
            "harness": "benchmarks/memoryagentbench/run.py",
            "clawMemVersion": retrieval["meta"].get("clawMemVersion"),
            "clawMemCommit": retrieval["meta"].get("clawMemCommit"),
            "datasetConfigFile": str(cfg_path),
            "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "maxQueries": args.max_queries,
            "maxContexts": args.max_contexts,
        },
        "summary": summary,
        "contexts": [
            {k: c[k] for k in ("id", "chunks", "stored", "failed", "storeTotalMs",
                               "avgStoreMs", "indexBuildMs", "memoryConstructionMs",
                               "episodicCount", "bm25DocCount")}
            for c in ctxs
        ],
        "queries": records,
    }
    out_path.write_text(json.dumps(out, indent=2))
    print(f"[memoryagentbench] wrote {out_path}")
    print(f"[memoryagentbench] {sub_dataset}: {primary} = {avg_metrics.get(primary)}% "
          f"({summary['errors']} errors, {in_tok} in / {out_tok} out tokens)")
    print(f"[memoryagentbench] other metrics: {avg_metrics}")


def as_text(x):
    """Coerce a retrieved content value to text for prompt assembly."""
    return x if isinstance(x, str) else str(x)


def answer_list(answer):
    """Flatten the many shapes MemoryAgentBench answers take (str | list | nested)."""
    if isinstance(answer, str):
        return [answer]
    out = []
    if isinstance(answer, (list, tuple)):
        for item in answer:
            if isinstance(item, (list, tuple)):
                out.extend(str(x) for x in item)
            else:
                out.append(str(item))
    elif answer is not None:
        out.append(str(answer))
    return [x for x in out if x]


def flexible_exact_match(sub_dataset, output, answer):
    """Extract the answer from the prompt-requested output format and compare.

    Only defined for the two datasets whose RAG prompt asks for a wrapped
    output the release's exact_match cannot see through:
      * ICL: prompt says `label: {label}` -> exact_match compares `label: 28` to `28`
      * detective_qa: prompt asks for a JSON object with an `answer` field
    The README itself recommends flexible parsing for exact_match.
    """
    name = sub_dataset.lower()
    text = output or ""
    from utils.eval_other_utils import normalize_answer
    if "icl" in name:
        m = re.search(r"label\s*[:：]\s*(.+)", text, re.IGNORECASE)
        value = (m.group(1) if m else text).strip()
    elif "detective" in name:
        raw = text.strip()
        raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.S)
        try:
            value = str(json.loads(raw).get("answer", ""))
        except Exception:
            value = raw
    else:
        return None
    value = value.strip().strip("\"'`")
    return any(normalize_answer(value) == normalize_answer(a) for a in answer_list(answer))


if __name__ == "__main__":
    main()
