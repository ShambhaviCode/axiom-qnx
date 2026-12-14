"""AXIOM TIMING — latency, jitter and deadline analysis per task.

Definitions (all from the probe's own clock, see docs/TIMING.md):
  wake latency   start - intended release   (timer + scheduling delay)
  response time  end - intended release     (what the deadline is checked against)
  span           end - start                (execution incl. preemption/blocking)
  period jitter  (start[k] - start[k-1]) - period
"""
from __future__ import annotations

from typing import Any

from .model import Model
from .stats import describe


def analyze_timing(m: Model) -> dict[str, Any]:
    tasks = []
    for s in m.sources:
        if s.get("role") != "periodic":
            continue
        jobs = m.jobs.get(s["src"], [])
        period_ns = s.get("period_us", 0) * 1000
        starts = [j.start for j in jobs]
        jitter = [(b - a) - period_ns for a, b in zip(starts, starts[1:])] if period_ns else []
        misses = [j for j in jobs if j.miss]
        resp = [j.response for j in jobs]
        tasks.append({
            "src": s["src"],
            "name": s["name"],
            "prio": s.get("prio"),
            "period_ns": period_ns,
            "deadline_ns": s.get("deadline_us", 0) * 1000,
            "nominal_work_ns": s.get("work_us", 0) * 1000,
            "jobs": len(jobs),
            "deadline_misses": len(misses),
            "miss_ratio": (len(misses) / len(jobs)) if jobs else None,
            "wake_latency": describe(j.wake_latency for j in jobs),
            "response": describe(resp),
            "span": describe(j.span for j in jobs),
            "period_jitter": describe(jitter),
            "worst_job": max(jobs, key=lambda j: j.response).job if jobs else None,
            "max_note": "maximum observed in this run; not a proven WCET bound",
        })

    client = m.of_kind("ipc_client")
    server = {i.key: i for i in m.of_kind("ipc_server")}
    rtt = [i.dur for i in client]
    service = [i.dur for i in server.values()]
    # Kernel + transport overhead = round trip minus the time the server spent working.
    overhead = [c.dur - server[c.key].dur for c in client if c.key in server]
    locks = {}
    for kind in ("lock_wait", "lock_hold"):
        for i in m.of_kind(kind):
            locks.setdefault((i.src, kind), []).append(i.dur)
    lock_stats = [{"src": src, "name": m.src(src)["name"], "kind": kind, **{"stats": describe(v)}}
                  for (src, kind), v in sorted(locks.items())]

    overhead_ns = m.trace.meta.get("calibration", {}).get("instr_overhead_ns")
    probe_cost = None
    if overhead_ns and overhead_ns > 0:
        per_job_points = 2
        probe_cost = []
        for t in tasks:
            if t["nominal_work_ns"]:
                pts = per_job_points + (3 if m.src(t["src"]).get("lock_every") else 0) + (2 if m.src(t["src"]).get("ipc") else 0)
                probe_cost.append({"src": t["src"], "name": t["name"], "points_per_job": pts,
                                   "ns_per_job": pts * overhead_ns,
                                   "pct_of_work": 100.0 * pts * overhead_ns / t["nominal_work_ns"]})
    return {
        "tasks": tasks,
        "ipc": {"rtt": describe(rtt), "service": describe(service), "overhead": describe(overhead),
                "messages": len(client)},
        "locks": lock_stats,
        "instrumentation": {"ns_per_event": overhead_ns, "per_task": probe_cost},
    }
