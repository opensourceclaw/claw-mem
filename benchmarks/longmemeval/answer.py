#!/usr/bin/env python3
"""
LongMemEval reader: turn claw-mem retrieval results into hypotheses.

Prompt is the official LongMemEval generation prompt (src/generation/run_generation.py,
`prepare_prompt`, retriever_type != no-retrieval, cot false):

    I will give you several history chats between you and a user. Please answer
    the question based on the relevant chat history.

    History Chats:

    ### Session {i}:
    Session Date: ...
    Session Content:
    ...

    Current Date: {question_date}
    Question: {question}
    Answer:

Retrieved memories are grouped by session (turn-level retrieval), sessions are
sorted by date like the official code, and the current date is the instance's
`question_date`.

Output: jsonl with {"question_id", "hypothesis"} (the file the official
evaluate_qa.py consumes).
"""

import argparse
import json
import os
from concurrent.futures import ThreadPoolExecutor, as_completed

from llm_client import load_provider, make_client

ANSWER_TEMPLATE = (
    "I will give you several history chats between you and a user. "
    "Please answer the question based on the relevant chat history."
    "\n\n\nHistory Chats:\n\n{}\n\nCurrent Date: {}\nQuestion: {}\nAnswer:"
)


def build_history(inst):
    groups = {}
    for r in inst.get("retrieved", []):
        sid = r.get("session_id") or "unknown"
        g = groups.setdefault(sid, {"date": r.get("timestamp") or "", "turns": []})
        t = r.get("turn")
        try:
            tnum = int(t)
        except (TypeError, ValueError):
            tnum = 0
        g["turns"].append((tnum, r.get("content") or ""))

    ordered = sorted(groups.items(), key=lambda kv: (kv[1]["date"], kv[0]))
    parts = []
    for i, (_sid, g) in enumerate(ordered, 1):
        content = "\n\n".join(c for _, c in sorted(g["turns"], key=lambda x: x[0]))
        parts.append(
            f"\n### Session {i}:\nSession Date: {g['date']}\nSession Content:\n{content}\n"
        )
    return "".join(parts)


def build_prompt(inst):
    return ANSWER_TEMPLATE.format(build_history(inst), inst.get("question_date", ""), inst.get("question", ""))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--retrieval", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--provider", default=os.environ.get("LONGMEMEVAL_PROVIDER", "bailian-token-plan"))
    ap.add_argument("--model", default=os.environ.get("LONGMEMEVAL_MODEL", ""))
    ap.add_argument("--max-tokens", type=int, default=256)
    ap.add_argument("--workers", type=int, default=24)
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    api, base_url, api_key, model = load_provider(args.provider, args.model or None)
    call = make_client(api, base_url, api_key, model)

    data = json.load(open(args.retrieval))
    instances = data["instances"][: args.limit] if args.limit else data["instances"]

    def run_one(inst):
        prompt = build_prompt(inst)
        try:
            text, usage = call([{"role": "user", "content": prompt}], args.max_tokens)
            return inst["question_id"], text, usage, None
        except Exception as e:  # noqa: BLE001
            return inst["question_id"], "", {}, str(e)

    results = {}
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(run_one, inst) for inst in instances]
        done = 0
        for fut in as_completed(futs):
            qid, text, usage, err = fut.result()
            results[qid] = (text, usage, err)
            done += 1
            if err:
                print(f"  ERROR {qid}: {err[:200]}", flush=True)
            if done % 50 == 0:
                print(f"  answered {done}/{len(instances)}", flush=True)

    with open(args.out, "w") as f:
        for inst in instances:
            text, usage, err = results[inst["question_id"]]
            row = {
                "question_id": inst["question_id"],
                "hypothesis": text,
                "prompt_tokens": (usage or {}).get("input_tokens") or (usage or {}).get("prompt_tokens"),
            }
            if err:
                row["error"] = err
            f.write(json.dumps(row) + "\n")
    n_err = sum(1 for v in results.values() if v[2])
    print(f"wrote {args.out} ({len(instances)} hypotheses, reader={model}, errors={n_err})")


if __name__ == "__main__":
    main()
