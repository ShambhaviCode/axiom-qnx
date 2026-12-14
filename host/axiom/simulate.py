"""Deterministic single-CPU fixed-priority simulation of the probe workload.

PURPOSE: a labelled, reproducible fixture. It exercises the complete kernel
ingestion path (32-bit timestamp wrap, SYNC-anchor alignment, thread-state
lanes, kernel-backed inversion evidence) when no QNX target is at hand, and
it is the regression oracle for the analysers.

It is NOT evidence about QNX. Every artefact it writes carries
"synthetic": true in its metadata and "SIMULATED" in the kernel header, and
the UI shows a SYNTHETIC banner for it.

Modelled behaviour (simplified, stated so it can be checked):
  * strict fixed-priority preemptive scheduling, FIFO within a priority, a
    preempted thread resumes at the head of its priority queue;
  * mutex with PTHREAD_PRIO_NONE or PTHREAD_PRIO_INHERIT;
  * synchronous Send/Receive/Reply; the server runs at the client's priority
    while serving (QNX client-driven priority for message passing);
  * timer wake-ups with a seeded 2–14 µs release delay;
  * idle thread pid 1 when nothing is ready.
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field
from typing import Any, Generator

from .axt import encode_axt

CPS = 54_000_000                      # ticks/s (a typical ARM generic-timer rate)
START = 5 * (1 << 32) - 30_000_000    # chosen so the low 32 bits wrap during a short run
PID = 3313677
KTRACE_COST_NS = 1200                 # simulated TraceEvent() latency for SYNC anchors

EV = {"JOB_START": 1, "JOB_END": 2, "LOCK_REQ": 3, "LOCK_ACQ": 4, "LOCK_REL": 5, "IPC_SEND": 6, "IPC_DONE": 7,
      "IPC_RECV": 8, "IPC_REPLY": 9, "HOG_START": 10, "HOG_END": 11, "SYNC": 12}


def ticks(ns: int) -> int:
    return START + ns * CPS // 1_000_000_000


@dataclass
class T:
    src: int
    name: str
    prio: int
    tid: int
    gen: Generator | None = None
    state: str = "READY"
    eff: int = 0
    remaining: int = 0
    wake: int | None = None
    rseq: int = 0
    seq: int = 0
    inbox: Any = None
    sending_to: Any = None
    serving: Any = None
    data: dict = field(default_factory=dict)


class Sim:
    def __init__(self, scenario: str, duration_s: float, seed: int = 7):
        self.scenario = scenario
        self.end_ns = int(duration_s * 1e9)
        self.rng = random.Random(seed)
        self.now = 0
        self.events: list[tuple] = []
        self.klines: list[tuple[int, str]] = []
        self.counter = 0
        self.lock_owner: T | None = None
        self.lock_waiters: list[T] = []
        self.pi = scenario == "inversion-pi"
        self.use_lock = scenario in ("inversion", "inversion-pi")
        self.queue: list[tuple[T, Any]] = []      # SEND-blocked clients
        self.threads: list[T] = []
        self.running: T | None = None
        self.idle = T(-1, "idle", 0, 1)
        self.chid = 1

    # ---------------------------------------------------------------- output
    def emit(self, t: T, name: str, a0: int = 0, a1: int = 0, flags: int = 0) -> None:
        self.events.append((ticks(self.now), a0, a1, t.seq, PID, t.tid, EV[name], t.src, 0xFFFF, flags))
        t.seq += 1

    def kline(self, cls: str, ev: str, rest: str, ns: int | None = None) -> None:
        ns = self.now if ns is None else ns
        self.klines.append((ns, f"t:0x{ticks(ns) & 0xFFFFFFFF:08x} CPU:00 {cls:<8}:{ev:<14} {rest}"))

    def kstate(self, t: T, state: str) -> None:
        pid = 1 if t is self.idle else PID
        self.kline("THREAD", "TH" + state, f"pid:{pid} tid:{t.tid} ")

    def set_state(self, t: T, state: str) -> None:
        if t.state != state:
            t.state = state
            self.kstate(t, state)

    def make_ready(self, t: T, head: bool = False) -> None:
        self.counter += 1
        t.rseq = -self.counter if head else self.counter
        self.set_state(t, "READY")

    # -------------------------------------------------------------- workloads
    def work(self, us: int):
        yield ("work", us * 1000)

    def periodic(self, t: T, period: int, work: int, deadline: int, offset: int, lock_every: int, hold: int, ipc: bool):
        k = 0
        while True:
            release = 100_000_000 + offset * 1000 + k * period * 1000
            yield ("sleep_until", release)
            self.emit(t, "JOB_START", ticks(release), k)
            rem = work
            if lock_every and k % lock_every == 0:
                req = self.now
                self.emit(t, "LOCK_REQ", 0, 1)
                yield ("lock",)
                acq = self.now
                self.emit(t, "LOCK_ACQ", (acq - req) * CPS // 1_000_000_000, 1)
                h = min(hold, rem)
                yield ("work", h * 1000)
                rem -= h
                yield ("unlock",)
                self.emit(t, "LOCK_REL", (self.now - acq) * CPS // 1_000_000_000, 1)
            yield ("work", rem * 1000)
            if ipc:
                t.data["msg"] = t.data.get("msg", 0) + 1
                s = self.now
                self.emit(t, "IPC_SEND", self.chid, t.data["msg"])
                yield ("send", t.data["msg"])
                self.emit(t, "IPC_DONE", (self.now - s) * CPS // 1_000_000_000, t.data["msg"])
            miss = self.now > release + deadline * 1000
            self.emit(t, "JOB_END", ticks(release + deadline * 1000), k, 1 if miss else 0)
            k += 1

    def server(self, t: T, service_us: int):
        while True:
            msg = yield ("receive",)
            r = self.now
            self.emit(t, "IPC_RECV", self.chid, msg)
            yield ("work", service_us * 1000)
            self.emit(t, "IPC_REPLY", (self.now - r) * CPS // 1_000_000_000, msg)
            yield ("reply",)

    def hog(self, t: T, period: int, burst: int, offset: int):
        k = 0
        while True:
            yield ("sleep_until", 100_000_000 + offset * 1000 + k * period * 1000)
            s = self.now
            self.emit(t, "HOG_START", 0, k)
            yield ("work", burst * 1000)
            self.emit(t, "HOG_END", (self.now - s) * CPS // 1_000_000_000, k)
            k += 1

    # -------------------------------------------------------------- mechanics
    def advance(self, t: T, value: Any = None) -> None:
        """Run t's program until it needs CPU time or blocks."""
        while True:
            req = t.gen.send(value)
            value = None
            op = req[0]
            if op == "work":
                if req[1] > 0:
                    t.remaining = req[1]
                    return
            elif op == "sleep_until":
                if req[1] > self.now:
                    t.wake = req[1] + self.rng.randint(2_000, 14_000)
                    self.set_state(t, "NANOSLEEP")
                    return
            elif op == "lock":
                if self.lock_owner is None:
                    self.lock_owner = t
                else:
                    self.lock_waiters.append(t)
                    self.set_state(t, "MUTEX")
                    if self.pi and self.lock_owner.eff < t.eff:
                        self.lock_owner.eff = t.eff
                    return
            elif op == "unlock":
                self.lock_owner = None
                t.eff = t.prio if t.serving is None else max(t.prio, t.serving.eff)
                if self.lock_waiters:
                    w = max(self.lock_waiters, key=lambda x: x.eff)
                    self.lock_waiters.remove(w)
                    self.lock_owner = w
                    self.make_ready(w)
            elif op == "send":
                srv = self.server_t
                self.kline("COMM", "SND_MESSAGE", f"scoid:0x40000002 pid:{PID} tid:{t.tid}")
                t.sending_to = req[1]
                if srv.state == "RECEIVE":
                    self.deliver(srv, t, req[1])
                    self.set_state(t, "REPLY")
                else:
                    self.queue.append((t, req[1]))
                    self.set_state(t, "SEND")
                return
            elif op == "receive":
                if self.queue:
                    c, msg = self.queue.pop(0)
                    self.deliver(t, c, msg, already_running=True)
                    self.set_state(c, "REPLY")
                    value = msg
                    continue
                self.set_state(t, "RECEIVE")
                return
            elif op == "reply":
                c = t.serving
                self.kline("COMM", "REPLY_MESSAGE", f"tid:{c.tid} pid:{PID}")
                t.serving = None
                t.eff = t.prio
                self.make_ready(c)

    def deliver(self, srv: T, client: T, msg: int, already_running: bool = False) -> None:
        self.kline("COMM", "REC_MESSAGE", f"rcvid:0x{client.tid:x} pid:{PID}")
        srv.serving = client
        srv.eff = client.eff               # client-driven priority
        srv.inbox = msg
        if not already_running:
            self.make_ready(srv)

    def pick(self) -> T | None:
        ready = [t for t in self.threads if t.state in ("READY", "RUNNING")]
        if not ready:
            return None
        return min(ready, key=lambda t: (-t.eff, 0 if t.state == "RUNNING" else 1, t.rseq))

    def run(self) -> None:
        sources = [("sensor", 50, 2000, 150, 1000, 0, 2 if self.use_lock else 0, 50, False),
                   ("control", 40, 5000, 600, 5000, 300, 0, 0, True),
                   ("telemetry", 20, 20000, 2500, 20000, 1100, 1 if self.use_lock else 0, 400, False)]
        for i, (n, p, per, w, dl, off, le, hold, ipc) in enumerate(sources):
            t = T(i, n, p, 2 + i, eff=p)
            t.gen = self.periodic(t, per, w, dl, off, le, hold, ipc)
            self.threads.append(t)
        srv = T(3, "actuator-srv", 45, 5, eff=45)
        srv.gen = self.server(srv, 80)
        self.server_t = srv
        self.threads.append(srv)
        if self.use_lock:
            h = T(4, "hog", 30, 6, eff=30)
            h.gen = self.hog(h, 40000, 4000, 1300)
            self.threads.append(h)
        self.collector = T(len(self.threads), "collector", 10, 7 + len(self.threads))
        for t in self.threads:
            self.kline("PROCESS", "PROCTHREAD_NAME", f"pid:{PID} tid:{t.tid} name:{t.name}")
        for t in self.threads:
            t.state = "INIT"
            self.make_ready(t)
        next_sync, sync_id = 100_000_000, 0
        while self.now < self.end_ns:
            # wakeups
            for t in self.threads:
                if t.state == "NANOSLEEP" and t.wake is not None and t.wake <= self.now:
                    t.wake = None
                    self.make_ready(t)
            if self.now >= next_sync:
                self.sync(sync_id)
                sync_id += 1
                next_sync += 250_000_000
            cur = self.pick()
            if cur is not self.running:
                if self.running is not None and self.running.state == "RUNNING":
                    self.make_ready(self.running, head=True)
                elif self.running is None:
                    self.set_state(self.idle, "READY")
                if cur is None:
                    self.idle.state = "READY"
                    self.set_state(self.idle, "RUNNING")
                else:
                    self.set_state(cur, "RUNNING")
                self.running = cur
            wakes = [t.wake for t in self.threads if t.state == "NANOSLEEP" and t.wake is not None]
            horizon = min(wakes + [next_sync, self.end_ns])
            if cur is None:
                self.now = max(self.now + 1, horizon)
                continue
            if cur.remaining == 0:
                msg, cur.inbox = cur.inbox, None
                self.advance(cur, msg)
                continue
            step = min(cur.remaining, max(1, horizon - self.now))
            self.now += step
            cur.remaining -= step
            if cur.remaining == 0:
                msg, cur.inbox = cur.inbox, None
                self.advance(cur, msg)
        self.sync(sync_id)

    def sync(self, sid: int) -> None:
        c = self.collector
        t_ns = self.now
        self.events.append((ticks(t_ns), ticks(t_ns), sid, c.seq, PID, c.tid, EV["SYNC"], c.src, 0xFFFF, 0x0002))
        c.seq += 1
        self.kline("USREVENT", "EVENT:7", f"AXIOM:SYNC id={sid} t=0x{ticks(t_ns):016x}", t_ns + KTRACE_COST_NS)

    # ---------------------------------------------------------------- export
    def outputs(self) -> tuple[bytes, str]:
        desc = {"baseline": "Simulated baseline workload.",
                "inversion": "Simulated inversion workload (PTHREAD_PRIO_NONE, medium-priority hog).",
                "inversion-pi": "Simulated inversion workload with PTHREAD_PRIO_INHERIT."}[self.scenario]
        all_t = self.threads + [self.collector]
        role = {"sensor": "periodic", "control": "periodic", "telemetry": "periodic", "actuator-srv": "server",
                "hog": "load", "collector": "collector"}
        spec = {"sensor": (2000, 150, 1000, 0, 2 if self.use_lock else 0, 50, False),
                "control": (5000, 600, 5000, 300, 0, 0, True),
                "telemetry": (20000, 2500, 20000, 1100, 1 if self.use_lock else 0, 400, False),
                "actuator-srv": (0, 0, 0, 0, 0, 0, False), "hog": (40000, 4000, 0, 1300, 0, 0, False),
                "collector": (0, 0, 0, 0, 0, 0, False)}
        sources = []
        for t in all_t:
            per, w, dl, off, le, hold, ipc = spec[t.name]
            sources.append({"src": t.src, "name": t.name, "role": role[t.name], "prio": t.prio, "policy": "SCHED_FIFO",
                            "period_us": per, "work_us": w, "deadline_us": dl, "offset_us": off, "lock_every": le,
                            "lock_hold_us": hold, "ipc": ipc, "pid": PID, "tid": t.tid, "ring_capacity": 16384})
        meta = {"format": "axiom.axt.meta/1", "probe_version": "sim-1.0", "synthetic": True, "scenario": self.scenario,
                "description": desc, "platform": "SIMULATED (axiom simulate)", "clock": 1, "cycles_per_sec": CPS,
                "clock_monotonic_res_ns": 1, "ipc_mechanism": "simulated Send/Receive/Reply",
                "ktrace_available": True, "ktrace_markers": True, "cpu_mask": 1, "num_cpus": 1,
                "duration_s": self.end_ns / 1e9, "server_service_us": 80,
                "lock_protocol": ("PTHREAD_PRIO_INHERIT" if self.pi else "PTHREAD_PRIO_NONE") if self.use_lock else "n/a",
                "calibration": {"loops_per_us": 0, "instr_overhead_ns": 0}, "sources": sources}
        end = {"format": "axiom.axt.end/1", "end_cycles": ticks(self.now), "events_written": len(self.events),
               "sync_anchors": 0, "write_error": False,
               "sources": [{"src": t.src, "emitted": t.seq, "jobs": 0, "misses": 0} for t in all_t]}
        evs = sorted(self.events, key=lambda e: e[0])
        axt = encode_axt(platform=3, clock=1, cycles_per_sec=CPS, start_cycles=ticks(100_000_000), wall_ns=0, pid=PID,
                         meta=meta, events=evs, end=end)
        head = ["TRACEPRINTER version 1.02", "TRACEPARSER LIBRARY version 1.02", " -- HEADER FILE INFORMATION -- ",
                "       TRACE_FILE_NAME:: simulated.kev", "            TRACE_DATE:: (simulated)",
                f"       TRACE_VER_MAJOR:: 1", f"  TRACE_CYCLES_PER_SEC:: {CPS}", "          TRACE_CPU_NUM:: 1",
                "          TRACE_SYSNAME:: QNX (SIMULATED by axiom simulate - not a real trace)",
                "         TRACE_MACHINE:: simulated", " -- KERNEL EVENTS -- "]
        body = [line for _ns, line in sorted(self.klines, key=lambda x: x[0])]
        return axt, "\n".join(head + body) + "\n"


def simulate(scenario: str, duration_s: float, axt_path: str, ktrace_path: str, seed: int = 7) -> dict[str, Any]:
    s = Sim(scenario, duration_s, seed)
    s.run()
    axt, txt = s.outputs()
    with open(axt_path, "wb") as f:
        f.write(axt)
    with open(ktrace_path, "w") as f:
        f.write(txt)
    return {"events": len(s.events), "kernel_lines": len(s.klines)}
