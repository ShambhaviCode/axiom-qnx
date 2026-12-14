"""Benchmark comparison of two sessions (baseline vs candidate)."""
from __future__ import annotations

from typing import Any

from .stats import mann_whitney_u, tail_exceedance

METRICS = ("wake_latency", "response", "span", "period_jitter")


def _series(session: dict[str, Any], src_name: str, metric: str) -> list[float]:
    src = next((s for s in session["sources"] if s["name"] == src_name), None)
    if not src:
        return []
    rows = session["jobs"]["by_src"].get(str(src["src"]), [])
    if metric == "wake_latency":
        return [r[2] - r[1] for r in rows]
    if metric == "response":
        return [r[3] - r[1] for r in rows]
    if metric == "span":
        return [r[3] - r[2] for r in rows]
    if metric == "period_jitter":
        per = src.get("period_us", 0) * 1000
        st = [r[2] for r in rows]
        return [(b - a) - per for a, b in zip(st, st[1:])]
    return []


def compare_sessions(a: dict[str, Any], b: dict[str, Any], alpha: float = 0.01) -> dict[str, Any]:
    ta = {t["name"]: t for t in a["timing"]["tasks"]}
    tb = {t["name"]: t for t in b["timing"]["tasks"]}
    rows = []
    for name in [n for n in ta if n in tb]:
        for metric in METRICS:
            sa, sb = ta[name][metric], tb[name][metric]
            if not sa["n"] or not sb["n"]:
                continue
            xa, xb = _series(a, name, metric), _series(b, name, metric)
            test = mann_whitney_u(xa, xb)
            tail = tail_exceedance(xa, xb)
            row = {"task": name, "metric": metric}
            row["tail"] = {**tail, "significant": bool(tail["p"] == tail["p"] and tail["p"] < alpha),
                           "direction": "heavier" if tail["pb"] > tail["pa"] else "lighter"}
            for k in ("median", "p99", "max"):
                row[k] = {"a": sa[k], "b": sb[k], "delta": sb[k] - sa[k],
                          "ratio": (sb[k] / sa[k]) if sa[k] else None}
            row["test"] = {**test, "significant": bool(test["p"] == test["p"] and test["p"] < alpha)}
            rows.append(row)
        rows.append({"task": name, "metric": "deadline_misses",
                     "misses": {"a": ta[name]["deadline_misses"], "b": tb[name]["deadline_misses"],
                                "jobs_a": ta[name]["jobs"], "jobs_b": tb[name]["jobs"]}})
    caveats = []
    if a["provenance"]["kind"] != b["provenance"]["kind"]:
        caveats.append("Runs have different provenance; differences may reflect the platform, not the change.")
    if a["meta"].get("platform") != b["meta"].get("platform"):
        caveats.append("Runs were captured on different platforms.")
    return {"a": a["label"], "b": b["label"], "alpha": alpha, "rows": rows, "caveats": caveats,
            "method": ("bulk: Mann-Whitney U (two-sided, normal approximation, tie-corrected); "
                       "tail: two-proportion z-test of exceedances above the pooled p95; percentiles type 7")}
