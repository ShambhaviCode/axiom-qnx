"""Normalised execution model built from a decoded AXT trace.

All times are integer nanoseconds relative to the probe's capture start
(header.start_cycles), on the probe's own clock. Every derived interval keeps
the sequence numbers of the events it came from so any later finding can link
back to the exact source records.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .axt import F_DEADLINE_MISS, F_KTRACE_MARKED, Trace


@dataclass
class Job:
    src: int
    job: int
    release: int
    start: int
    end: int
    deadline: int
    miss: bool
    seq_start: int
    seq_end: int

    @property
    def wake_latency(self) -> int:
        return self.start - self.release

    @property
    def response(self) -> int:
        return self.end - self.release

    @property
    def span(self) -> int:
        return self.end - self.start


@dataclass
class Interval:
    kind: str            # lock_wait | lock_hold | hog | ipc_client | ipc_server
    src: int
    t0: int
    t1: int
    key: int             # lock id / burst index / message seq
    seq0: int
    seq1: int

    @property
    def dur(self) -> int:
        return self.t1 - self.t0


@dataclass
class Model:
    trace: Trace
    sources: list[dict[str, Any]]
    jobs: dict[int, list[Job]] = field(default_factory=dict)
    intervals: list[Interval] = field(default_factory=list)
    syncs: list[dict[str, Any]] = field(default_factory=list)
    unmatched: int = 0
    duration_ns: int = 0

    def src_by_name(self, name: str) -> dict[str, Any] | None:
        return next((s for s in self.sources if s["name"] == name), None)

    def src(self, idx: int) -> dict[str, Any]:
        for s in self.sources:
            if s["src"] == idx:
                return s
        return {"src": idx, "name": f"src{idx}", "role": "unknown", "prio": None}

    def of_kind(self, kind: str) -> list[Interval]:
        return [i for i in self.intervals if i.kind == kind]


def build_model(tr: Trace) -> Model:
    sources = list(tr.meta.get("sources", []))
    m = Model(tr, sources)
    ns = tr.to_ns
    pending: dict[tuple[int, str, int], Any] = {}

    evs = sorted(tr.events, key=lambda e: (e.src, e.seq))
    last_t = 0
    for e in evs:
        t = ns(e.ts)
        last_t = max(last_t, t)
        T = e.type
        if T == 1:   # JOB_START
            pending[(e.src, "job", e.arg1)] = (t, ns(e.arg0), e.seq)
        elif T == 2:  # JOB_END
            st = pending.pop((e.src, "job", e.arg1), None)
            if st is None:
                m.unmatched += 1
                continue
            start, release, s0 = st
            m.jobs.setdefault(e.src, []).append(Job(e.src, e.arg1, release, start, t, ns(e.arg0),
                                                     bool(e.flags & F_DEADLINE_MISS), s0, e.seq))
        elif T == 3:  # LOCK_REQ
            pending[(e.src, "lockreq", e.arg1)] = (t, e.seq)
        elif T == 4:  # LOCK_ACQ
            st = pending.pop((e.src, "lockreq", e.arg1), None)
            if st:
                m.intervals.append(Interval("lock_wait", e.src, st[0], t, e.arg1, st[1], e.seq))
            else:
                m.unmatched += 1
            pending[(e.src, "lockacq", e.arg1)] = (t, e.seq)
        elif T == 5:  # LOCK_REL
            st = pending.pop((e.src, "lockacq", e.arg1), None)
            if st:
                m.intervals.append(Interval("lock_hold", e.src, st[0], t, e.arg1, st[1], e.seq))
            else:
                m.unmatched += 1
        elif T == 6:  # IPC_SEND
            pending[(e.src, "send", e.arg1)] = (t, e.seq)
        elif T == 7:  # IPC_DONE
            st = pending.pop((e.src, "send", e.arg1), None)
            if st:
                m.intervals.append(Interval("ipc_client", e.src, st[0], t, e.arg1, st[1], e.seq))
            else:
                m.unmatched += 1
        elif T == 8:  # IPC_RECV
            pending[(e.src, "recv", e.arg1)] = (t, e.seq)
        elif T == 9:  # IPC_REPLY
            st = pending.pop((e.src, "recv", e.arg1), None)
            if st:
                m.intervals.append(Interval("ipc_server", e.src, st[0], t, e.arg1, st[1], e.seq))
            else:
                m.unmatched += 1
        elif T == 10:  # HOG_START
            pending[(e.src, "hog", e.arg1)] = (t, e.seq)
        elif T == 11:  # HOG_END
            st = pending.pop((e.src, "hog", e.arg1), None)
            if st:
                m.intervals.append(Interval("hog", e.src, st[0], t, e.arg1, st[1], e.seq))
            else:
                m.unmatched += 1
        elif T == 12:  # SYNC
            m.syncs.append({"id": e.arg1, "t": t, "ticks": e.arg0, "seq": e.seq,
                            "kernel_marked": bool(e.flags & F_KTRACE_MARKED)})
    # Jobs still open at the end were cut by the stop request, not failures.
    m.unmatched += sum(1 for k in pending if k[1] in ("send", "recv", "lockreq", "lockacq"))
    for j in m.jobs.values():
        j.sort(key=lambda x: x.job)
    m.intervals.sort(key=lambda i: i.t0)
    dur_meta = tr.meta.get("duration_s")
    m.duration_ns = max(last_t, int(dur_meta * 1e9) if dur_meta else 0)
    return m
