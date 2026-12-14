"""Descriptive statistics used everywhere in AXIOM.

Percentiles use linear interpolation between closest ranks (Hyndman & Fan
type 7, the NumPy/Excel PERCENTILE.INC default) so numbers can be checked
with any standard tool. `max` is always the maximum *observed* value of the
sample; it is never presented as a worst-case execution time bound.
"""
from __future__ import annotations

import math
from typing import Iterable, Sequence


def percentile(sorted_vals: Sequence[float], p: float) -> float:
    if not sorted_vals:
        return math.nan
    if len(sorted_vals) == 1:
        return float(sorted_vals[0])
    h = (len(sorted_vals) - 1) * p / 100.0
    lo = math.floor(h)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (h - lo) * (sorted_vals[hi] - sorted_vals[lo])


def describe(values: Iterable[float]) -> dict[str, float | int | None]:
    v = sorted(float(x) for x in values)
    n = len(v)
    if n == 0:
        return {"n": 0, "mean": None, "median": None, "p90": None, "p95": None, "p99": None,
                "min": None, "max": None, "std": None}
    mean = math.fsum(v) / n
    var = math.fsum((x - mean) ** 2 for x in v) / (n - 1) if n > 1 else 0.0
    return {
        "n": n,
        "mean": mean,
        "median": percentile(v, 50),
        "p90": percentile(v, 90),
        "p95": percentile(v, 95),
        "p99": percentile(v, 99),
        "min": v[0],
        "max": v[-1],
        "std": math.sqrt(var),
    }


def mad_outliers(values: Sequence[float], z: float = 6.0) -> list[int]:
    """Indices whose robust z-score (median/MAD) exceeds z, upper tail only."""
    if len(values) < 8:
        return []
    s = sorted(values)
    med = percentile(s, 50)
    mad = percentile(sorted(abs(x - med) for x in values), 50)
    scale = 1.4826 * mad
    if scale <= 0:
        # Degenerate spread: anything meaningfully above the median is an outlier.
        scale = max(abs(med) * 0.01, 1.0)
    return [i for i, x in enumerate(values) if (x - med) / scale > z]


def mann_whitney_u(a: Sequence[float], b: Sequence[float]) -> dict[str, float]:
    """Two-sided Mann-Whitney U with normal approximation and tie correction.

    Used to state whether two benchmark runs differ in distribution, not only
    in their summary numbers. Returns U, z, p and the common-language effect
    size (probability that a random sample of b exceeds one of a).
    """
    n1, n2 = len(a), len(b)
    if n1 == 0 or n2 == 0:
        return {"u": math.nan, "z": math.nan, "p": math.nan, "effect": math.nan}
    allv = sorted([(x, 0) for x in a] + [(x, 1) for x in b])
    ranks = [0.0] * len(allv)
    ties = 0.0
    i = 0
    while i < len(allv):
        j = i
        while j + 1 < len(allv) and allv[j + 1][0] == allv[i][0]:
            j += 1
        r = (i + j) / 2.0 + 1
        for k in range(i, j + 1):
            ranks[k] = r
        t = j - i + 1
        ties += t ** 3 - t
        i = j + 1
    r1 = sum(r for r, (_, g) in zip(ranks, allv) if g == 0)
    u1 = r1 - n1 * (n1 + 1) / 2.0
    u2 = n1 * n2 - u1
    mu = n1 * n2 / 2.0
    nt = n1 + n2
    sigma = math.sqrt(n1 * n2 / 12.0 * ((nt + 1) - ties / (nt * (nt - 1)))) if nt > 1 else 0.0
    if sigma == 0:
        return {"u": min(u1, u2), "z": 0.0, "p": 1.0, "effect": u2 / (n1 * n2)}
    z = (u1 - mu - math.copysign(0.5, u1 - mu)) / sigma if u1 != mu else 0.0
    p = math.erfc(abs(z) / math.sqrt(2))
    return {"u": min(u1, u2), "z": z, "p": p, "effect": u2 / (n1 * n2)}


def dominant_spacing(times: Sequence[float]) -> float | None:
    """Median spacing between consecutive event times (None if < 3 events)."""
    if len(times) < 3:
        return None
    t = sorted(times)
    d = sorted(b - a for a, b in zip(t, t[1:]) if b > a)
    return percentile(d, 50) if d else None


def tail_exceedance(a: Sequence[float], b: Sequence[float], q: float = 95.0) -> dict[str, float]:
    """Compare upper tails: share of each sample above the pooled q-th percentile.

    Two-proportion z-test (pooled variance). Complements Mann-Whitney, which
    tests the bulk of the distribution and can miss a regression confined to
    the slowest few percent of jobs - exactly where deadline misses live.
    """
    if not a or not b:
        return {"threshold": math.nan, "pa": math.nan, "pb": math.nan, "z": math.nan, "p": math.nan}
    tau = percentile(sorted(list(a) + list(b)), q)
    ka = sum(1 for x in a if x > tau)
    kb = sum(1 for x in b if x > tau)
    na, nb = len(a), len(b)
    pa, pb = ka / na, kb / nb
    pool = (ka + kb) / (na + nb)
    se = math.sqrt(pool * (1 - pool) * (1 / na + 1 / nb))
    if se == 0:
        return {"threshold": tau, "pa": pa, "pb": pb, "z": 0.0, "p": 1.0}
    z = (pb - pa) / se
    return {"threshold": tau, "pa": pa, "pb": pb, "z": z, "p": math.erfc(abs(z) / math.sqrt(2))}
