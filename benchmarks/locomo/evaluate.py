#!/usr/bin/env python3
"""
LoCoMo QA answering + scoring for claw-mem retrieval results.

Mirrors the official LoCoMo QA protocol (snap-research/locomo):
  * prompt text: QA_PROMPT / QA_PROMPT_CAT_5 from task_eval/gpt_utils.py
  * question wiring: category 2 gets the date hint; category 5 becomes a
    two-option multiple choice (option order randomised, seeded)
  * scoring: f1_score / f1 from task_eval/evaluation.py (Porter-stemmed token
    F1), category 1 splits multi-answer strings, category 5 checks refusal.
    The metric functions below are copied verbatim from the official repo
    (minus the bert_score import, which QA scoring never uses).

The answer model is any OpenAI-compatible chat endpoint (defaults to the
DeepSeek provider configured in ~/.openclaw/openclaw.json).
"""

import argparse
import json
import math
import os
import random
import re
import string
import ssl
import threading
import time
import unicodedata
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import List

# ────────────────────────────────────────────────────────────────────────
# Official LoCoMo metric functions (task_eval/evaluation.py, ACL 2024)
# ────────────────────────────────────────────────────────────────────────

LENGTH_THRESHOLD = 5


class SimpleTokenizer(object):
    """Whitespace/punctuation tokenizer (stdlib approximation of the official
    `regex`-based tokenizer; used only for has_answer, not for QA scoring)."""

    def __init__(self):
        # \p{L} → unicode letters, \p{N} → numbers, \p{M} → marks, \p{Z}\p{C} → separators
        self._re = re.compile(
            r"([^\W\d_]+|\d+|[\u0300-\u036f]+|[^\u0000-\uffff])",
            re.UNICODE | re.IGNORECASE,
        )

    def tokenize(self, text, uncased=False):
        tokens = self._re.findall(text)
        return [t.lower() for t in tokens] if uncased else tokens


def normalize_answer(s):
    s = s.replace(",", "")

    def remove_articles(text):
        return re.sub(r"\b(a|an|the|and)\b", " ", text)

    def white_space_fix(text):
        return " ".join(text.split())

    def remove_punc(text):
        exclude = set(string.punctuation)
        return "".join(ch for ch in text if ch not in exclude)

    def lower(text):
        return text.lower()

    return white_space_fix(remove_articles(remove_punc(lower(s))))


def exact_match_score(prediction, ground_truth):
    prediction = normalize_answer(prediction)
    ground_truth = normalize_answer(ground_truth)
    return set(prediction.split()) == set(ground_truth.split())


def f1_score(prediction, ground_truth):
    # official uses nltk.stem.PorterStemmer — see stem() below
    prediction_tokens = [stem(w) for w in normalize_answer(prediction).split()]
    ground_truth_tokens = [stem(w) for w in normalize_answer(ground_truth).split()]
    common = Counter(prediction_tokens) & Counter(ground_truth_tokens)
    num_same = sum(common.values())
    if num_same == 0:
        return 0
    precision = 1.0 * num_same / len(prediction_tokens)
    recall = 1.0 * num_same / len(ground_truth_tokens)
    f1 = (2 * precision * recall) / (precision + recall)
    return f1


def f1(prediction, ground_truth):
    predictions = [p.strip() for p in prediction.split(",")]
    ground_truths = [g.strip() for g in ground_truth.split(",")]
    return float(
        sum(
            max(f1_score(p, gt) for p in predictions)
            for gt in ground_truths
        ) / len(ground_truths)
    )


# ── Porter stemmer (stand-alone port; matches nltk's algorithm) ─────────

class _PorterStemmer:
    """Porter stemmer (Porter, 1980) — used where the official code calls
    nltk.stem.PorterStemmer(). The classic reference implementation."""

    def __init__(self):
        self.b = ""
        self.k = 0
        self.k0 = 0
        self.j = 0

    def _cons(self, i):
        b = self.b
        if b[i] in "aeiou":
            return False
        if b[i] == "y":
            return True if i == self.k0 else not self._cons(i - 1)
        return True

    def _m(self):
        n = 0
        i = self.k0
        while True:
            if i > self.j:
                return n
            if not self._cons(i):
                break
            i += 1
        i += 1
        while True:
            while True:
                if i > self.j:
                    return n
                if self._cons(i):
                    break
                i += 1
            i += 1
            n += 1
            while True:
                if i > self.j:
                    return n
                if not self._cons(i):
                    break
                i += 1
            i += 1

    def _vowelinstem(self):
        for i in range(self.k0, self.j + 1):
            if not self._cons(i):
                return True
        return False

    def _doublec(self, j):
        if j < self.k0 + 1:
            return False
        if self.b[j] != self.b[j - 1]:
            return False
        return self._cons(j)

    def _cvc(self, i):
        if i < self.k0 + 2 or not self._cons(i) or self._cons(i - 1) or not self._cons(i - 2):
            return False
        if self.b[i] in "wxy":
            return False
        return True

    def _ends(self, s):
        length = len(s)
        if s[length - 1] != self.b[self.k]:
            return False
        if length > self.k + 1:
            return False
        if self.b[self.k - length + 1:self.k + 1] != s:
            return False
        self.j = self.k - length
        return True

    def _setto(self, s):
        self.b = self.b[:self.j + 1] + s + self.b[self.k + 1:]
        self.k = self.j + len(s)

    def _r(self, s):
        if self._m() > 0:
            self._setto(s)

    def _step1ab(self):
        if self.b[self.k] == "s":
            if self._ends("sses"):
                self.k -= 2
            elif self._ends("ies"):
                self._setto("i")
            elif self.b[self.k - 1] != "s":
                self.k -= 1
        if self._ends("eed"):
            if self._m() > 0:
                self.k -= 1
        elif (self._ends("ed") or self._ends("ing")) and self._vowelinstem():
            self.k = self.j
            if self._ends("at"):
                self._setto("ate")
            elif self._ends("bl"):
                self._setto("ble")
            elif self._ends("iz"):
                self._setto("ize")
            elif self._doublec(self.k):
                self.k -= 1
                ch = self.b[self.k]
                if ch in "lsz":
                    self.k += 1
            elif self._m() == 1 and self._cvc(self.k):
                self._setto("e")

    def _step1c(self):
        if self._ends("y") and self._vowelinstem():
            self.b = self.b[:self.k] + "i" + self.b[self.k + 1:]

    def _step2(self):
        ch = self.b[self.k - 1]
        if ch == "a":
            if self._ends("ational"):
                self._r("ate")
            elif self._ends("tional"):
                self._r("tion")
        elif ch == "c":
            if self._ends("enci"):
                self._r("ence")
            elif self._ends("anci"):
                self._r("ance")
        elif ch == "e":
            if self._ends("izer"):
                self._r("ize")
        elif ch == "l":
            if self._ends("bli"):
                self._r("ble")
            elif self._ends("alli"):
                self._r("al")
            elif self._ends("entli"):
                self._r("ent")
            elif self._ends("eli"):
                self._r("e")
            elif self._ends("ousli"):
                self._r("ous")
        elif ch == "o":
            if self._ends("ization"):
                self._r("ize")
            elif self._ends("ation"):
                self._r("ate")
            elif self._ends("ator"):
                self._r("ate")
        elif ch == "s":
            if self._ends("alism"):
                self._r("al")
            elif self._ends("iveness"):
                self._r("ive")
            elif self._ends("fulness"):
                self._r("ful")
            elif self._ends("ousness"):
                self._r("ous")
        elif ch == "t":
            if self._ends("aliti"):
                self._r("al")
            elif self._ends("iviti"):
                self._r("ive")
            elif self._ends("biliti"):
                self._r("ble")
        elif ch == "g":
            if self._ends("logi"):
                self._r("log")

    def _step3(self):
        ch = self.b[self.k]
        if ch == "e":
            if self._ends("icate"):
                self._r("ic")
            elif self._ends("ative"):
                self._r("")
            elif self._ends("alize"):
                self._r("al")
        elif ch == "i":
            if self._ends("iciti"):
                self._r("ic")
        elif ch == "l":
            if self._ends("ical"):
                self._r("ic")
            elif self._ends("ful"):
                self._r("")
        elif ch == "s":
            if self._ends("ness"):
                self._r("")

    def _step4(self):
        ch = self.b[self.k - 1]
        if ch == "a":
            if self._ends("al"):
                pass
            else:
                return
        elif ch == "c":
            if self._ends("ance"):
                pass
            elif self._ends("ence"):
                pass
            else:
                return
        elif ch == "e":
            if self._ends("er"):
                pass
            else:
                return
        elif ch == "i":
            if self._ends("ic"):
                pass
            else:
                return
        elif ch == "l":
            if self._ends("able"):
                pass
            elif self._ends("ible"):
                pass
            else:
                return
        elif ch == "n":
            if self._ends("ant"):
                pass
            elif self._ends("ement"):
                pass
            elif self._ends("ment"):
                pass
            elif self._ends("ent"):
                pass
            else:
                return
        elif ch == "o":
            if self._ends("ion") and self.b[self.j] in "st":
                pass
            elif self._ends("ou"):
                pass
            else:
                return
        elif ch == "s":
            if self._ends("ism"):
                pass
            else:
                return
        elif ch == "t":
            if self._ends("ate"):
                pass
            elif self._ends("iti"):
                pass
            else:
                return
        elif ch == "u":
            if self._ends("ous"):
                pass
            else:
                return
        elif ch == "v":
            if self._ends("ive"):
                pass
            else:
                return
        elif ch == "z":
            if self._ends("ize"):
                pass
            else:
                return
        else:
            return
        if self._m() > 1:
            self.k = self.j

    def _step5(self):
        self.j = self.k
        if self.b[self.k] == "e":
            a = self._m()
            if a > 1 or (a == 1 and not self._cvc(self.k - 1)):
                self.k -= 1
        if self.b[self.k] == "l" and self._doublec(self.k) and self._m() > 1:
            self.k -= 1

    def stem(self, p, i, j):
        self.b = p
        self.k = j
        self.k0 = i
        if self.k <= self.k0 + 1:
            return self.b[self.k0:self.k + 1]
        self._step1ab()
        self._step1c()
        self._step2()
        self._step3()
        self._step4()
        self._step5()
        return self.b[self.k0:self.k + 1]


_stemmer = _PorterStemmer()

# nltk's PorterStemmer does not strip trailing 's' beyond the standard rules but
# does lower-case input; official normalize_answer already lowercases.


def stem(w):
    if len(w) <= 2:
        return w
    return _stemmer.stem(w, 0, len(w) - 1)


# Prefer nltk's PorterStemmer when available (exactly what the official
# evaluation.py imports). Falls back to the port above.
try:
    from nltk.stem import PorterStemmer as _NltkPorterStemmer

    _nltk_ps = _NltkPorterStemmer()

    def stem(w):  # noqa: F811
        return _nltk_ps.stem(w)
except ImportError:  # pragma: no cover
    pass


# ────────────────────────────────────────────────────────────────────────
# Official QA prompt strings (task_eval/gpt_utils.py)
# ────────────────────────────────────────────────────────────────────────

QA_PROMPT = """
Based on the above context, write an answer in the form of a short phrase for the following question. Answer with exact words from the context whenever possible.

Question: {} Short answer:
"""

QA_PROMPT_CAT_5 = """
Based on the above context, answer the following question.

Question: {} Short answer:
"""


def get_cat_5_answer(model_prediction, answer_key):
    """Official answer-letter → option-text mapping."""
    model_prediction = model_prediction.strip().lower()
    if len(model_prediction) == 1:
        if "a" in model_prediction:
            return answer_key["a"]
        return answer_key["b"]
    elif len(model_prediction) == 3:
        if "(a)" in model_prediction:
            return answer_key["a"]
        return answer_key["b"]
    else:
        return model_prediction


# ────────────────────────────────────────────────────────────────────────
# LLM call
# ────────────────────────────────────────────────────────────────────────

def _load_provider(provider_name, model_override=None):
    cfg = json.load(open(os.path.expanduser("~/.openclaw/openclaw.json")))
    p = cfg["models"]["providers"][provider_name]
    model = model_override or p["models"][0]["id"]
    api = p.get("api", "openai-completions")
    return api, p["baseUrl"].rstrip("/"), p["apiKey"], model


def make_client(api, base_url, api_key, model):
    """Return a callable(messages, max_tokens) → (text, usage).

    Supports the two wire formats used by the configured providers:
      * openai-completions  (POST {base}/chat/completions)
      * anthropic-messages  (POST {base}/v1/messages)
    """
    ctx = ssl._create_unverified_context()  # local MITM proxy CA

    def _post(url, body, headers):
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers)
        last_err = None
        for attempt in range(5):
            try:
                with urllib.request.urlopen(req, timeout=180, context=ctx) as r:
                    return json.load(r)
            except Exception as e:  # noqa: BLE001
                last_err = e
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"LLM call failed: {last_err}")

    if api == "anthropic-messages":

        def call(messages, max_tokens):
            # anthropic-messages: system prompt is a top-level field; messages
            # exclude any system entries. Our prompts put everything in one
            # user message, so this is a straight mapping.
            system = ""
            msg_list = []
            for m in messages:
                if m["role"] == "system":
                    system = (system + "\n" + m["content"]).strip()
                else:
                    msg_list.append({"role": m["role"], "content": m["content"]})
            body = {
                "model": model,
                "max_tokens": max_tokens,
                "temperature": 0,
                "messages": msg_list,
                "thinking": {"type": "disabled"},
            }
            if system:
                body["system"] = system
            d = _post(
                base_url + "/v1/messages",
                body,
                {
                    "Content-Type": "application/json",
                    "x-api-key": api_key,
                    "anthropic-version": "2023-06-01",
                },
            )
            text = "".join(b.get("text", "") for b in d.get("content", []) if b.get("type") == "text")
            return text.strip(), d.get("usage", {})

        return call

    def call(messages, max_tokens):
        body = {
            "model": model,
            "messages": messages,
            "temperature": 0,
            "max_tokens": max_tokens,
            "stream": False,
        }
        # DeepSeek v4 defaults to thinking; LoCoMo's short-answer budget (32
        # tokens) would be consumed by reasoning. Official LoCoMo readers are
        # non-thinking models, so disable it.
        if model.startswith("deepseek"):
            body["thinking"] = {"type": "disabled"}
        d = _post(
            base_url + "/chat/completions",
            body,
            {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + api_key,
            },
        )
        msg = d["choices"][0]["message"]
        return (msg.get("content") or "").strip(), d.get("usage", {})

    return call


# ────────────────────────────────────────────────────────────────────────
# Main
# ────────────────────────────────────────────────────────────────────────

def build_question_prompt(qa, rng):
    """Return (question_text, qa_meta) following the official wiring."""
    cat = qa["category"]
    question = qa["question"]
    meta = {}

    if cat == 2:
        question = question + " Use DATE of CONVERSATION to answer with an approximate date."
    elif cat == 5:
        adversarial = qa.get("adversarial_answer") or qa.get("answer") or ""
        if rng.random() < 0.5:
            question = (
                f"{question} Select the correct answer: (a) "
                f"Not mentioned in the conversation (b) {adversarial}. "
            )
            meta["cat5_options"] = {"a": "Not mentioned in the conversation", "b": adversarial}
        else:
            question = (
                f"{question} Select the correct answer: (a) "
                f"{adversarial} (b) Not mentioned in the conversation. "
            )
            meta["cat5_options"] = {"a": adversarial, "b": "Not mentioned in the conversation"}
    return question, meta


def build_context(retrieved):
    """Official get_rag_context dialog-mode formatting: `date_time: context`."""
    lines = []
    for r in retrieved:
        ts = r.get("timestamp") or ""
        content = r.get("content") or ""
        lines.append(f"{ts}: {content}")
    return "\n".join(lines)


def score_qa(qas_scored):
    """Official eval_question_answering, adapted to a local list."""
    all_ems = []
    by_cat = {}
    for line in qas_scored:
        cat = line["category"]
        pred = line.get("prediction", "")
        answer = line.get("answer")
        if cat == 3 and isinstance(answer, str):
            answer = answer.split(";")[0].strip()
        if cat in (2, 3, 4):
            em = f1_score(pred, str(answer))
        elif cat == 1:
            em = f1(pred, str(answer))
        elif cat == 5:
            em = 1.0 if ("no information available" in pred.lower() or "not mentioned" in pred.lower()) else 0.0
        else:
            raise ValueError(f"unknown category {cat}")
        line["f1"] = em
        by_cat.setdefault(cat, []).append(em)
        all_ems.append(em)
    return all_ems, by_cat


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--retrieval", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--provider", default=os.environ.get("LOCOMO_PROVIDER", "deepseek-custom"))
    ap.add_argument("--model", default=os.environ.get("LOCOMO_MODEL", ""))
    ap.add_argument("--max-tokens", type=int, default=32)
    ap.add_argument("--workers", type=int, default=16)
    ap.add_argument("--limit", type=int, default=0, help="debug: only first N questions per conversation")
    ap.add_argument("--seed", type=int, default=20241227)
    args = ap.parse_args()

    api, base_url, api_key, model = _load_provider(args.provider, args.model or None)
    call = make_client(api, base_url, api_key, model)

    data = json.load(open(args.retrieval))
    out_list = []
    rng = random.Random(args.seed)

    for conv in data["conversations"]:
        qas = conv["qa"][: args.limit] if args.limit else conv["qa"]

        # Build prompts deterministically in order (cat5 option order uses rng)
        tasks = []
        for qa in qas:
            qtext, meta = build_question_prompt(qa, rng)
            context = build_context(qa["retrieved"])
            prompt = context + "\n\n" + (QA_PROMPT_CAT_5 if qa["category"] == 5 else QA_PROMPT).format(qtext)
            tasks.append((qa, prompt, meta))

        print(f"[{conv['sample_id']}] answering {len(tasks)} questions...", flush=True)
        results = {}

        def run_one(item):
            qa, prompt, meta = item
            text, usage = call([{"role": "user", "content": prompt}], args.max_tokens)
            return qa["index"], text, usage, meta

        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(run_one, t) for t in tasks]
            done = 0
            for fut in as_completed(futs):
                idx, text, usage, meta = fut.result()
                done += 1
                results[idx] = (text, usage, meta)
                if done % 100 == 0:
                    print(f"  [{conv['sample_id']}] {done}/{len(tasks)}", flush=True)

        qa_out = []
        for qa in qas:
            text, usage, meta = results[qa["index"]]
            prediction = text
            if qa["category"] == 5:
                prediction = get_cat_5_answer(text, meta["cat5_options"])
            qa_out.append({
                "index": qa["index"],
                "category": qa["category"],
                "question": qa["question"],
                "answer": qa.get("answer"),
                "adversarial_answer": qa.get("adversarial_answer"),
                "evidence": qa.get("evidence", []),
                "prediction": prediction,
                "raw_answer": text,
                "retrieved_dia_ids": [r.get("dia_id") for r in qa["retrieved"]],
                "prompt_tokens": (usage or {}).get("prompt_tokens"),
            })

        all_ems, by_cat = score_qa(qa_out)

        # official-style evidence recall (computed like eval_question_answering)
        recalls = []
        for line, qa in zip(qa_out, qas):
            ev = qa.get("evidence") or []
            if ev:
                ids = set(line["retrieved_dia_ids"])
                recalls.append(sum(1 for e in ev if e in ids) / len(ev))
            else:
                recalls.append(1.0)

        out_list.append({
            "sample_id": conv["sample_id"],
            "qa": qa_out,
            "summary": {
                "n": len(qa_out),
                "overall_f1": sum(all_ems) / len(all_ems) if all_ems else 0,
                "by_category": {str(k): sum(v) / len(v) for k, v in by_cat.items()},
                "category_counts": {str(k): len(v) for k, v in by_cat.items()},
                "evidence_recall": sum(recalls) / len(recalls) if recalls else 0,
            },
        })
        print(
            f"[{conv['sample_id']}] n={len(qa_out)} overall={sum(all_ems)/len(all_ems):.4f} "
            + " ".join(f"c{k}={sum(v)/len(v):.3f}" for k, v in sorted(by_cat.items())),
            flush=True,
        )

    # aggregate
    all_scores = [q["f1"] for c in out_list for q in c["qa"]]
    cats = {}
    for c in out_list:
        for q in c["qa"]:
            cats.setdefault(q["category"], []).append(q["f1"])
    summary = {
        "n_total": len(all_scores),
        "overall_f1": sum(all_scores) / len(all_scores) if all_scores else 0,
        "by_category": {str(k): sum(v) / len(v) for k, v in cats.items()},
        "category_counts": {str(k): len(v) for k, v in cats.items()},
        "reader_model": model,
        "provider": args.provider,
        "max_tokens": args.max_tokens,
        "top_k": data["meta"]["topK"],
        "claw_mem_version": data["meta"]["clawMemVersion"],
    }

    payload = {"meta": {**data["meta"], "reader_model": model, "scoring": "LoCoMo official f1 (QA task)"}, "summary": summary, "conversations": out_list}
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    json.dump(payload, open(args.out, "w"), indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
