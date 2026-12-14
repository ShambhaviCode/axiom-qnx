"""AXIOM SCHEDULER — thread scheduling analysis.

Two evidence tiers, always labelled:
  kernel  exact thread states from the QNX instrumented kernel (THREAD class
          events): RUNNING / READY / MUTEX / SEND / REPLY / ... per thread.
  probe   what the workload observed itself: job windows, lock waits and the
          execution windows of other instrumented threads. Attribution of
          delay at this tier is an upper-bound estimate and says so.
"""
from __future__ import annotations

import bisect
from dataclasses import dataclass, field
from typing import Any

from .ktrace import STATE_ORDER, KTrace, build_threads
from .model import Job, Model
from .stats import describe


@dataclass
class KernelView:
    available: bool
    alignment: dict[str, Any]
    threads: list[dict[str, Any]] = field(default_factory=list)       # index = thread id in segments
    segments: list[tuple[int, str, int, int, int]] = field(default_factory=list)  # (thr, state, t0, t1, cpu) ns
    by_thread: dict[int, list[tuple[int, int, str, int]]] = field(default_factory=dict)
    starts: dict[int, list[int]] = field(default_factory=dict)
    comm_counts: dict[str, int] = field(default_factory=dict)
    header: dict[str, str] = field(default_factory=dict)
    stats: dict[str, Any] = field(default_factory=dict)

    def thread_for_src(self, src: dict[str, Any]) -> int | None:
        for i, t in enumerate(self.threads):
            if t["pid"] == src.get("pid") and t["tid"] == src.get("tid"):
                return i
        return None

    def state_time(self, thr: int, t0: int, t1: int, cpu_mask: int | None = None) -> dict[str, int]:
        """Nanoseconds spent in each state by thread `thr` within [t0, t1).

        With cpu_mask, RUNNING time is only counted on CPUs in the mask, so
        threads busy on other cores (e.g. idle) are not mistaken for interference.
        """
        out: dict[str, int] = {}
        segs = self.by_thread.get(thr)
        if not segs:
            return out
        i = max(0, bisect.bisect_right(self.starts[thr], t0) - 1)
        while i < len(segs) and segs[i][0] < t1:
            a, b, st, cpu = segs[i]
            lo, hi = max(a, t0), min(b, t1)
            if hi > lo and not (cpu_mask is not None and st == "RUNNING" and not (cpu_mask >> cpu) & 1):
                out[st] = out.get(st, 0) + (hi - lo)
            i += 1
        return out


def kernel_view(kt: KTrace | None, m: Model, window_slack_ns: int = 50_000_000) -> KernelView:
    if kt is None:
        return KernelView(False, {"status": "absent"})
    tr = m.trace
    threads, segs = build_threads(kt)
    keys = sorted(threads)
    probe_pid = tr.pid
    src_by_key = {(s.get("pid"), s.get("tid")): s for s in m.sources}
    # Keep the probe's threads plus every thread that ran on a CPU in the
    # capture window; the rest of the system is summarised, not dropped.
    t_lo, t_hi = -window_slack_ns, m.duration_ns + window_slack_ns
    ns = tr.to_ns
    ran: dict[tuple[int, int], int] = {}
    for key, st, a, b, _cpu in segs:
        if st == "RUNNING":
            na, nb = ns(a), ns(b)
            ov = min(nb, t_hi) - max(na, t_lo)
            if ov > 0:
                ran[key] = ran.get(key, 0) + ov
    keep = [k for k in keys if k[0] == probe_pid or k in src_by_key]
    others = sorted((k for k in ran if k not in keep), key=lambda k: -ran[k])[:24]
    keep += others
    index = {k: i for i, k in enumerate(keep)}
    kv = KernelView(True, kt.alignment, header=kt.header)
    for k in keep:
        t = threads[k]
        s = src_by_key.get(k)
        name = (s or {}).get("name") or t.name or (f"procnto tid {k[1]}" if k[0] == 1 else None) \
            or (f"{t.process} tid {k[1]}" if t.process else f"pid {k[0]} tid {k[1]}")
        kv.threads.append({"pid": k[0], "tid": k[1], "name": name,
                           "process": t.process, "probe_src": s["src"] if s else None,
                           "is_probe": k[0] == probe_pid, "run_ns": ran.get(k, 0)})
    for key, st, a, b, cpu in segs:
        i = index.get(key)
        if i is None:
            continue
        na, nb = ns(a), ns(b)
        if nb < t_lo or na > t_hi:
            continue
        kv.segments.append((i, st, na, nb, cpu))
    for i, st, a, b, cpu in kv.segments:
        kv.by_thread.setdefault(i, []).append((a, b, st, cpu))
    for i, lst in kv.by_thread.items():
        lst.sort()
        kv.starts[i] = [x[0] for x in lst]
    for e in kt.events:
        if e.cls == "COMM":
            kv.comm_counts[e.name] = kv.comm_counts.get(e.name, 0) + 1
    kv.stats = {"events": len(kt.events), "lines": kt.lines, "unparsed": kt.unparsed, "wraps": kt.wraps,
                "threads_total": len(threads), "threads_kept": len(keep), "issues": kt.issues}
    return kv


def analyze_scheduler(m: Model, kv: KernelView) -> dict[str, Any]:
    out: dict[str, Any] = {"tier": "kernel+probe" if kv.available else "probe", "threads": [], "tasks": []}

    # ---- probe tier: where did each job's response time go? -------------------
    prio = {s["src"]: s.get("prio") or 0 for s in m.sources}
    activity: list[tuple[int, int, int]] = []          # (t0, t1, src) of observed execution windows
    for src, jobs in m.jobs.items():
        activity += [(j.start, j.end, src) for j in jobs]
    for i in m.intervals:
        if i.kind in ("hog", "ipc_server"):
            activity.append((i.t0, i.t1, i.src))
    activity.sort()
    act_starts = [a[0] for a in activity]
    lock_waits: dict[int, list] = {}
    for i in m.of_kind("lock_wait"):
        lock_waits.setdefault(i.src, []).append(i)

    def hp_overlap(job: Job, p: int) -> int:
        tot = 0
        k = bisect.bisect_left(act_starts, job.start - 50_000_000)
        while k < len(activity) and activity[k][0] < job.end:
            a, b, s = activity[k]
            if s != job.src and prio.get(s, 0) > p:
                tot += max(0, min(b, job.end) - max(a, job.start))
            k += 1
        return tot

    for s in m.sources:
        if s.get("role") != "periodic":
            continue
        jobs = m.jobs.get(s["src"], [])
        work = s.get("work_us", 0) * 1000
        rows = []
        for j in jobs:
            lw = sum(i.dur for i in lock_waits.get(s["src"], []) if j.start <= i.t0 < j.end)
            hp = hp_overlap(j, prio.get(s["src"], 0))
            rows.append({"job": j.job, "span": j.span, "work": work, "lock_wait": lw, "hp_activity": hp,
                         "residual": j.span - work - lw - hp})
        task = {"src": s["src"], "name": s["name"], "prio": s.get("prio"), "policy": s.get("policy"),
                "interference": describe(max(0, r["span"] - work) for r in rows),
                "lock_wait": describe(r["lock_wait"] for r in rows if r["lock_wait"] > 0),
                "hp_activity": describe(r["hp_activity"] for r in rows),
                "attribution_note": "probe tier: overlap with higher-priority instrumented threads; an upper bound on preemption"}
        worst = sorted(rows, key=lambda r: -r["span"])[:5]
        task["worst_jobs"] = worst
        out["tasks"].append(task)

    # ---- kernel tier ---------------------------------------------------------
    if kv.available:
        for i, t in enumerate(kv.threads):
            segs = kv.by_thread.get(i, [])
            res: dict[str, int] = {}
            ready_lat, preempt = [], 0
            for k, (a, b, st, _cpu) in enumerate(segs):
                res[st] = res.get(st, 0) + (b - a)
                if st == "READY" and k + 1 < len(segs) and segs[k + 1][2] == "RUNNING":
                    ready_lat.append(b - a)
                if st == "RUNNING" and k + 1 < len(segs) and segs[k + 1][2] == "READY":
                    preempt += 1
            out["threads"].append({**t, "index": i, "residency": {s: res[s] for s in STATE_ORDER if s in res},
                                   "ready_latency": describe(ready_lat), "preemptions": preempt,
                                   "segments": len(segs)})
        cpus: dict[int, dict[str, int]] = {}
        for _i, st, a, b, cpu in kv.segments:
            if st == "RUNNING":
                c = cpus.setdefault(cpu, {"switches": 0, "busy_ns": 0})
                c["switches"] += 1
                c["busy_ns"] += b - a
        out["cpus"] = [{"cpu": c, **v} for c, v in sorted(cpus.items())]
    return out
