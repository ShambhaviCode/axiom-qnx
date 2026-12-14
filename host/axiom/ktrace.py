"""QNX kernel trace ingestion (traceprinter text output).

Input is the output of `traceprinter -f trace.kev`, produced from a capture
by `tracelogger` on an instrumented QNX OS 8.0 kernel. Line format (QNX 8.0
Utilities Reference, traceprinter; default -p "t:0x%08c CPU:%02C %-16Z:%-18z"):

    t:0x4f854140 CPU:00 THREAD  :THRUNNING     pid:1511472 tid:1

Timestamps are the low 32 bits of the cycle counter. They are unwrapped here
and then placed on the probe's full 64-bit ClockCycles() timeline using the
AXIOM:SYNC anchors the probe inserted with TraceEvent(). Alignment is
verified, not assumed: every anchor must agree on the same 2^32 epoch and the
residual (kernel timestamp minus probe timestamp) must be small and positive.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterable

LINE = re.compile(r"^t:0x([0-9a-fA-F]+)\s+CPU:\s*(\d+)\s+([A-Za-z_]+)\s*:\s*([A-Za-z0-9_/]+)\s*(.*)$")
HDR = re.compile(r"^(TRACE_[A-Z_]+)::\s*(.*)$")
KV = re.compile(r"([A-Za-z_][A-Za-z0-9_]*):(\S+)")
SYNC = re.compile(r"AXIOM:SYNC\s+id=(\d+)\s+t=0x([0-9a-fA-F]+)")

WRAP = 1 << 32

# THREAD-class events (SAT User's Guide, "Thread class: _NTO_TRACE_THREAD").
THREAD_STATE_EVENTS = {
    "THRUNNING": "RUNNING", "THREADY": "READY", "THSTOPPED": "STOPPED", "THSEND": "SEND",
    "THRECEIVE": "RECEIVE", "THREPLY": "REPLY", "THSTACK": "STACK", "THWAITTHREAD": "WAITTHREAD",
    "THWAITPAGE": "WAITPAGE", "THSIGSUSPEND": "SIGSUSPEND", "THSIGWAITINFO": "SIGWAITINFO",
    "THNANOSLEEP": "NANOSLEEP", "THMUTEX": "MUTEX", "THCONDVAR": "CONDVAR", "THJOIN": "JOIN",
    "THINTR": "INTERRUPT", "THSEM": "SEM", "THWAITCTX": "WAITCTX", "THNET_SEND": "NET_SEND",
    "THNET_REPLY": "NET_REPLY", "THDEAD": "DEAD",
}
STATE_ORDER = ["RUNNING", "READY", "MUTEX", "SEND", "REPLY", "RECEIVE", "NANOSLEEP", "SEM",
               "CONDVAR", "JOIN", "INTERRUPT", "STOPPED", "WAITPAGE", "WAITTHREAD", "STACK",
               "SIGSUSPEND", "SIGWAITINFO", "WAITCTX", "NET_SEND", "NET_REPLY", "DEAD"]


@dataclass
class KEvent:
    raw_ts: int          # as printed (usually low 32 bits)
    ts: int              # unwrapped ticks (kernel epoch until aligned)
    cpu: int
    cls: str
    name: str
    args: dict[str, str]
    text: str
    line_no: int


@dataclass
class KTrace:
    header: dict[str, str]
    events: list[KEvent]
    anchors: list[dict[str, Any]]
    alignment: dict[str, Any]
    lines: int
    unparsed: int
    wraps: int
    issues: list[str] = field(default_factory=list)

    @property
    def cycles_per_sec(self) -> int | None:
        v = self.header.get("TRACE_CYCLES_PER_SEC")
        try:
            return int(v) if v else None
        except ValueError:
            return None


def parse_traceprinter(lines: Iterable[str]) -> KTrace:
    header: dict[str, str] = {}
    events: list[KEvent] = []
    unparsed = 0
    n = 0
    prev_raw: int | None = None
    epoch = 0
    wraps = 0
    for n, line in enumerate(lines, 1):
        line = line.rstrip("\n")
        if not line.strip():
            continue
        m = LINE.match(line)
        if not m:
            h = HDR.match(line.strip())
            if h:
                header[h.group(1)] = h.group(2).strip()
            elif events and line[:1].isspace():
                # continuation line (e.g. PROCCREATE_NAME prints ppid/pid/name below)
                ev = events[-1]
                ev.text += " " + line.strip()
                for k, v in KV.findall(line):
                    ev.args.setdefault(k, v)
            else:
                unparsed += 1
            continue
        raw = int(m.group(1), 16)
        if raw < WRAP and prev_raw is not None and raw < prev_raw and prev_raw - raw > WRAP // 2:
            epoch += WRAP
            wraps += 1
        prev_raw = raw
        rest = m.group(5)
        events.append(KEvent(raw, raw + epoch if raw < WRAP else raw, int(m.group(2)), m.group(3).upper(),
                             m.group(4).upper(), dict(KV.findall(rest)), rest, n))
    anchors = []
    for e in events:
        s = SYNC.search(e.text)
        if s:
            anchors.append({"id": int(s.group(1)), "probe_ticks": int(s.group(2), 16), "kernel_ticks": e.ts,
                            "line": e.line_no})
    return KTrace(header, events, anchors, {"status": "unaligned"}, n, unparsed, wraps)


def align(kt: KTrace, probe_cps: int, max_residual_us: float = 2000.0) -> None:
    """Shift kernel timestamps onto the probe's 64-bit tick timeline.

    For every anchor: probe_ticks is the full ClockCycles() value read just
    before TraceEvent(); the kernel stamped the event a little later with the
    low 32 bits of the same counter. So kernel_full = kernel_unwrapped + E
    where E is a multiple of 2^32 and kernel_full - probe_ticks is small and
    non-negative. All anchors must agree on E.
    """
    al: dict[str, Any] = {"status": "unaligned", "anchors": len(kt.anchors)}
    kcps = kt.cycles_per_sec
    if kcps and probe_cps and abs(kcps - probe_cps) > probe_cps * 1e-6:
        kt.issues.append(f"kernel TRACE_CYCLES_PER_SEC {kcps} differs from probe cycles_per_sec {probe_cps}")
        al["cps_mismatch"] = {"kernel": kcps, "probe": probe_cps}
    if not kt.anchors:
        al["reason"] = "no AXIOM:SYNC user events found in kernel trace"
        kt.alignment = al
        return
    epochs = []
    for a in kt.anchors:
        diff = a["probe_ticks"] - a["kernel_ticks"]
        e = ((diff + WRAP // 2) // WRAP) * WRAP if a["kernel_ticks"] < (1 << 40) else 0
        epochs.append(e)
    # majority epoch
    best = max(set(epochs), key=epochs.count)
    agree = epochs.count(best)
    residuals = []
    for a, e in zip(kt.anchors, epochs):
        r = a["kernel_ticks"] + best - a["probe_ticks"]
        a["residual_ticks"] = r
        a["residual_ns"] = r * 1_000_000_000 / probe_cps
        residuals.append(a["residual_ns"])
    for e in kt.events:
        e.ts += best
    bad = [r for r in residuals if r < -1000 or r > max_residual_us * 1000]
    al.update({
        "status": "aligned" if agree == len(epochs) and not bad else "suspect",
        "epoch_offset_ticks": best,
        "anchors_agreeing": agree,
        "residual_ns": {"min": min(residuals), "max": max(residuals),
                        "mean": sum(residuals) / len(residuals)},
        "out_of_bounds": len(bad),
        "method": "AXIOM:SYNC TraceEvent user-string anchors, 2^32 epoch recovery",
    })
    if al["status"] != "aligned":
        kt.issues.append(f"kernel alignment suspect: {agree}/{len(epochs)} anchors agree, {len(bad)} residuals out of bounds")
    kt.alignment = al


@dataclass
class ThreadInfo:
    pid: int
    tid: int
    name: str | None = None
    process: str | None = None


def build_threads(kt: KTrace) -> tuple[dict[tuple[int, int], ThreadInfo], list[tuple[tuple[int, int], str, int, int, int]]]:
    """Return thread table and state segments (key, state, t0, t1, cpu)."""
    threads: dict[tuple[int, int], ThreadInfo] = {}
    procs: dict[int, str] = {}
    last: dict[tuple[int, int], tuple[str, int, int]] = {}
    segs: list[tuple[tuple[int, int], str, int, int, int]] = []
    end_ts = kt.events[-1].ts if kt.events else 0

    def ti(key: tuple[int, int]) -> ThreadInfo:
        if key not in threads:
            threads[key] = ThreadInfo(key[0], key[1])
        return threads[key]

    for e in kt.events:
        a = e.args
        if "NAME" in e.name and "name" in a:
            try:
                pid = int(a.get("pid", "0"), 0)
            except ValueError:
                continue
            if "tid" in a:
                try:
                    ti((pid, int(a["tid"], 0))).name = a["name"]
                except ValueError:
                    pass
            else:
                procs[pid] = a["name"]
        if e.cls != "THREAD":
            continue
        try:
            key = (int(a["pid"], 0), int(a["tid"], 0))
        except (KeyError, ValueError):
            continue
        ti(key)
        state = THREAD_STATE_EVENTS.get(e.name)
        if state is None:
            continue
        if key in last:
            st, t0, cpu = last[key]
            if e.ts >= t0:
                segs.append((key, st, t0, e.ts, cpu))
        last[key] = (state, e.ts, e.cpu)
    for key, (st, t0, cpu) in last.items():
        if st != "DEAD" and end_ts > t0:
            segs.append((key, st, t0, end_ts, cpu))
    for (pid, _tid), t in threads.items():
        t.process = procs.get(pid)
    segs.sort(key=lambda s: s[2])
    return threads, segs


def read_traceprinter(path: str) -> KTrace:
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        return parse_traceprinter(f)
