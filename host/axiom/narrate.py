"""Optional language-model narration with a hard numeric guard.

The deterministic engine (intelligence.py) produces all findings. A language
model may optionally rewrite them as a short briefing. Every number in the
model's text is then checked against the set of numbers present in the
findings' evidence and statements (allowing unit conversion and rounding).
If a single number cannot be traced, the narration is REJECTED and the
deterministic narrative is returned instead. The model never sees raw
traces and never runs during capture.

Disabled unless ANTHROPIC_API_KEY is set.
"""
from __future__ import annotations

import json
import os
import re
import urllib.request
from typing import Any

NUM = re.compile(r"(?<![A-Za-z0-9_-])(\d+(?:\.\d+)?)")


def _evidence_numbers(session: dict[str, Any]) -> set[float]:
    nums: set[float] = set()

    def add(x: float) -> None:
        for v in (x, x / 1e3, x / 1e6, x / 1e9, x * 100):
            nums.add(round(v, 6))

    for f in session["findings"]:
        for m in NUM.findall(f["statement"] + " " + f["title"] + " " + f["id"]):
            add(float(m))
        for e in f["evidence"]:
            if isinstance(e.get("value"), (int, float)):
                add(float(e["value"]))
        if f.get("confidence"):
            add(float(f["confidence"]["score"]))
            for c in f["confidence"]["components"]:
                for m in NUM.findall(c):
                    add(float(m))
    return nums


def check_numbers(text: str, allowed: set[float]) -> list[str]:
    bad = []
    for m in NUM.findall(text):
        x = float(m)
        decimals = len(m.split(".")[1]) if "." in m else 0
        tol = 0.5 * 10 ** (-decimals) + 1e-9
        if not any(abs(x - a) <= tol for a in allowed):
            bad.append(m)
    return bad


def verify_text(session: dict[str, Any], text: str, author: str) -> dict[str, Any]:
    """Check a briefing written by any model (or person) against the evidence.

    Accepted only if every number traces to a finding's evidence (allowing
    ns/µs/ms/s and % conversion and the precision written) and every cited
    finding id exists. The record lists what was checked, so a reader can
    audit the guard itself.
    """
    allowed = _evidence_numbers(session)
    numbers = NUM.findall(text)
    bad = check_numbers(text, allowed)
    cited = sorted(set(re.findall(r"F-\d{3}", text)))
    known = {f["id"] for f in session["findings"]}
    unknown = [c for c in cited if c not in known]
    ok = not bad and not unknown and bool(text.strip())
    return {
        "accepted": ok,
        "author": author,
        "text": text.strip(),
        "cited": cited,
        "numbers_checked": len(numbers),
        "untraceable": bad,
        "unknown_ids": unknown,
        "guard": "every number must match finding evidence (unit conversion and written precision allowed); every id must exist",
        "reason": "accepted" if ok else f"rejected: untraceable numbers {bad[:10]} unknown ids {unknown}",
    }


def narrate(session: dict[str, Any], model: str = "claude-sonnet-5-5") -> dict[str, Any]:
    fallback = session.get("narrative", "")
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        return {"accepted": False, "reason": "ANTHROPIC_API_KEY not set; deterministic narrative returned",
                "text": fallback}
    payload = [{k: f[k] for k in ("id", "severity", "kind", "title", "statement", "evidence", "alternatives", "confidence")}
               for f in session["findings"]]
    prompt = ("You are writing a five-sentence engineering briefing from the diagnostic findings below. Rules: "
              "use ONLY numbers that appear in the findings, cite finding ids in brackets like [F-003], keep hypotheses "
              "labelled as hypotheses, do not add new causes.\n\n" + json.dumps(payload))
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps({"model": model, "max_tokens": 600,
                         "messages": [{"role": "user", "content": prompt}]}).encode(),
        headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = json.load(r)
        text = "".join(c.get("text", "") for c in body.get("content", []))
    except Exception as e:  # network/API failure is not fatal
        return {"accepted": False, "reason": f"model call failed: {e}", "text": fallback}
    rec = verify_text(session, text, f"{model} via Anthropic API")
    if not rec["accepted"]:
        return {**rec, "rejected_text": text, "text": fallback}
    return {**rec, "model": model}
