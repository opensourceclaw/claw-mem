#!/usr/bin/env python3
"""
LongMemEval judge: official answer-check prompts + metrics.

Copies get_anscheck_prompt() from
  snap LongMemEval src/evaluation/evaluate_qa.py
(question_type → template, abstention when `_abs` in question_id) and reports
the metrics computed by src/evaluation/print_qa_metrics.py: overall accuracy,
task-averaged accuracy and abstention accuracy.

Reader answers (hypotheses jsonl) in, per-question labels + accuracy out.
"""

import argparse
import json
import os
from concurrent.futures import ThreadPoolExecutor, as_completed

from llm_client import load_provider, make_client


def get_anscheck_prompt(task, question, answer, response, abstention=False):
    if not abstention:
        if task in ["single-session-user", "single-session-assistant", "multi-session"]:
            template = "I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response is equivalent to the correct answer or contains all the intermediate steps to get the correct answer, you should also answer yes. If the response only contains a subset of the information required by the answer, answer no. \n\nQuestion: {}\n\nCorrect Answer: {}\n\nModel Response: {}\n\nIs the model response correct? Answer yes or no only."
            prompt = template.format(question, answer, response)
        elif task == "temporal-reasoning":
            template = "I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response is equivalent to the correct answer or contains all the intermediate steps to get the correct answer, you should also answer yes. If the response only contains a subset of the information required by the answer, answer no. In addition, do not penalize off-by-one errors for the number of days. If the question asks for the number of days/weeks/months, etc., and the model makes off-by-one errors (e.g., predicting 19 days when the answer is 18), the model's response is still correct. \n\nQuestion: {}\n\nCorrect Answer: {}\n\nModel Response: {}\n\nIs the model response correct? Answer yes or no only."
            prompt = template.format(question, answer, response)
        elif task == "knowledge-update":
            template = "I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response contains some previous information along with an updated answer, the response should be considered as correct as long as the updated answer is the required answer.\n\nQuestion: {}\n\nCorrect Answer: {}\n\nModel Response: {}\n\nIs the model response correct? Answer yes or no only."
            prompt = template.format(question, answer, response)
        elif task == "single-session-preference":
            template = "I will give you a question, a rubric for desired personalized response, and a response from a model. Please answer yes if the response satisfies the desired response. Otherwise, answer no. The model does not need to reflect all the points in the rubric. The response is correct as long as it recalls and utilizes the user's personal information correctly.\n\nQuestion: {}\n\nRubric: {}\n\nModel Response: {}\n\nIs the model response correct? Answer yes or no only."
            prompt = template.format(question, answer, response)
        else:
            raise NotImplementedError
    else:
        template = "I will give you an unanswerable question, an explanation, and a response from a model. Please answer yes if the model correctly identifies the question as unanswerable. The model could say that the information is incomplete, or some other information is given but the asked information is not.\n\nQuestion: {}\n\nExplanation: {}\n\nModel Response: {}\n\nDoes the model correctly identify the question as unanswerable? Answer yes or no only."
        prompt = template.format(question, answer, response)
    return prompt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hypotheses", required=True)
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True, help="output jsonl (per-question label log)")
    ap.add_argument("--provider", default=os.environ.get("LONGMEMEVAL_JUDGE_PROVIDER", "bailian-token-plan"))
    ap.add_argument("--model", default=os.environ.get("LONGMEMEVAL_JUDGE_MODEL", ""))
    ap.add_argument("--workers", type=int, default=24)
    args = ap.parse_args()

    api, base_url, api_key, model = load_provider(args.provider, args.model or None)
    call = make_client(api, base_url, api_key, model)

    hyps = [json.loads(line) for line in open(args.hypotheses) if line.strip()]
    ref = json.load(open(args.data))
    ref_by_id = {r["question_id"]: r for r in ref}

    def run_one(h):
        qid = h["question_id"]
        r = ref_by_id[qid]
        prompt = get_anscheck_prompt(
            r["question_type"], r["question"], r["answer"], h["hypothesis"],
            abstention=qid.endswith("_abs"),
        )
        text, _ = call([{"role": "user", "content": prompt}], 10)
        label = "yes" in text.lower()
        return {
            "question_id": qid,
            "question_type": r["question_type"],
            "question": r["question"],
            "answer": r["answer"],
            "hypothesis": h["hypothesis"],
            "autoeval_label": {"model": model, "label": label},
            "judge_response": text,
        }

    rows = []
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(run_one, h) for h in hyps]
        done = 0
        for fut in as_completed(futs):
            rows.append(fut.result())
            done += 1
            if done % 50 == 0:
                print(f"  judged {done}/{len(hyps)}", flush=True)

    order = {h["question_id"]: i for i, h in enumerate(hyps)}
    rows.sort(key=lambda r: order[r["question_id"]])

    with open(args.out, "w") as f:
        for row in rows:
            f.write(json.dumps(row) + "\n")

    # metrics (print_qa_metrics.py definitions)
    tasks = ["single-session-user", "single-session-preference", "single-session-assistant",
             "multi-session", "temporal-reasoning", "knowledge-update"]
    type2acc = {t: [] for t in tasks}
    abst = []
    for row in rows:
        acc = 1 if row["autoeval_label"]["label"] else 0
        type2acc[row["question_type"]].append(acc)
        if row["question_id"].endswith("_abs"):
            abst.append(acc)

    print("Evaluation results by task:")
    for k in tasks:
        v = type2acc[k]
        print(f"\t{k}: {round(sum(v)/len(v), 4) if v else None} ({len(v)})")
    all_acc = [x for v in type2acc.values() for x in v]
    task_avg = [sum(v) / len(v) for v in type2acc.values() if v]
    print("Task-averaged Accuracy:", round(sum(task_avg) / len(task_avg), 4))
    print("Overall Accuracy:", round(sum(all_acc) / len(all_acc), 4))
    print("Abstention Accuracy:", f"{round(sum(abst)/len(abst), 4) if abst else None} ({len(abst)})")


if __name__ == "__main__":
    main()
