#!/usr/bin/env python3
"""Minimal OpenAI-compatible / Anthropic-messages chat client for the
LongMemEval harness. Reads provider config from ~/.openclaw/openclaw.json.

Providers used by this workspace:
  * bailian-token-plan  (api: anthropic-messages, /v1/messages)
  * deepseek-custom / zai-custom / minimax-custom (api: openai-completions)
"""

import json
import os
import ssl
import time
import urllib.request


def load_provider(name, model_override=None):
    cfg = json.load(open(os.path.expanduser("~/.openclaw/openclaw.json")))
    p = cfg["models"]["providers"][name]
    model = model_override or p["models"][0]["id"]
    api = p.get("api", "openai-completions")
    return api, p["baseUrl"].rstrip("/"), p["apiKey"], model


def make_client(api, base_url, api_key, model, thinking_disabled=True):
    """Return call(messages, max_tokens) -> (text, usage)."""
    ctx = ssl._create_unverified_context()  # local proxy CA

    def _post(url, body, headers):
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers)
        last_err = None
        for attempt in range(5):
            try:
                with urllib.request.urlopen(req, timeout=180, context=ctx) as r:
                    return json.load(r)
            except Exception as e:  # noqa: BLE001
                err_body = ""
                try:
                    err_body = e.read().decode("utf-8", "replace")[:300]  # type: ignore[attr-defined]
                except Exception:  # noqa: BLE001
                    pass
                last_err = f"{e} {err_body}".strip()
                # A 4xx (other than timeout/rate-limit) will never succeed on
                # retry — fail fast so provider content-moderation rejections
                # (e.g. DataInspectionFailed) do not burn 5 backoff sleeps.
                code = getattr(e, "code", None)
                if isinstance(code, int) and 400 <= code < 500 and code not in (408, 429):
                    raise RuntimeError(f"LLM call failed: {last_err}") from e
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"LLM call failed: {last_err}")

    if api == "anthropic-messages":

        def call(messages, max_tokens):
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
            }
            if thinking_disabled:
                body["thinking"] = {"type": "disabled"}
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
        if thinking_disabled and model.startswith("deepseek"):
            body["thinking"] = {"type": "disabled"}
        d = _post(
            base_url + "/chat/completions",
            body,
            {"Content-Type": "application/json", "Authorization": "Bearer " + api_key},
        )
        msg = d["choices"][0]["message"]
        return (msg.get("content") or "").strip(), d.get("usage", {})

    return call
