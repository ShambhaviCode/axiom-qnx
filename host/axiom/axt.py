"""AXT binary trace decoder and integrity validator.

Mirrors target/include/axiom/axt.h. The decoder never trusts the file: every
block is CRC-checked, block sequence gaps are reported, corrupted regions are
skipped by resynchronising on the next block magic, and per-source sequence
numbers are reconciled against the probe's own drop counters.
"""
from __future__ import annotations

import json
import struct
import zlib
from dataclasses import dataclass, field
from typing import Any

FILE_MAGIC = b"AXIOMTRC"
BLOCK_MAGIC = 0x4B425841
BLOCK_MAGIC_BYTES = struct.pack("<I", BLOCK_MAGIC)

HEADER = struct.Struct("<8sHHBBHQQQII16s")      # 64 bytes
BLOCK = struct.Struct("<IIHHIII")               # 24 bytes
EVENT = struct.Struct("<QQIIIIHHHH")            # 40 bytes
assert HEADER.size == 64 and BLOCK.size == 24 and EVENT.size == 40

BLOCK_META, BLOCK_EVENTS, BLOCK_END = 1, 2, 3

PLATFORMS = {0: "unknown", 1: "qnx", 2: "linux", 3: "other"}
CLOCKS = {0: "unknown", 1: "QNX ClockCycles()", 2: "POSIX CLOCK_MONOTONIC"}

EVENT_TYPES = {
    1: "JOB_START", 2: "JOB_END", 3: "LOCK_REQ", 4: "LOCK_ACQ", 5: "LOCK_REL",
    6: "IPC_SEND", 7: "IPC_DONE", 8: "IPC_RECV", 9: "IPC_REPLY",
    10: "HOG_START", 11: "HOG_END", 12: "SYNC", 13: "DROP",
}
F_DEADLINE_MISS = 0x0001
F_KTRACE_MARKED = 0x0002
CPU_UNKNOWN = 0xFFFF


class AxtError(Exception):
    """The file is not an AXT trace at all (bad magic/version/layout)."""


@dataclass
class Event:
    ts: int          # ticks
    arg0: int
    arg1: int
    seq: int
    pid: int
    tid: int
    type: int
    src: int
    cpu: int
    flags: int
    block: int       # block_seq that carried it

    @property
    def name(self) -> str:
        return EVENT_TYPES.get(self.type, f"UNKNOWN_{self.type}")


@dataclass
class Issue:
    kind: str        # crc | truncated | resync | block_gap | seq_gap | order | count_mismatch | missing_end | missing_meta
    severity: str    # error | warning | info
    detail: str
    offset: int | None = None
    src: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v is not None}


@dataclass
class Trace:
    path: str
    platform: str
    clock: str
    cycles_per_sec: int
    start_cycles: int
    wall_ns: int
    pid: int
    meta: dict[str, Any]
    end: dict[str, Any] | None
    events: list[Event]
    issues: list[Issue] = field(default_factory=list)
    blocks_ok: int = 0
    blocks_bad: int = 0
    bytes_total: int = 0
    integrity: dict[str, Any] = field(default_factory=dict)

    def to_ns(self, ticks: int) -> int:
        """Absolute ticks -> ns relative to capture start (exact integer math)."""
        d = ticks - self.start_cycles
        return (d * 1_000_000_000) // self.cycles_per_sec if d >= 0 else -((-d * 1_000_000_000) // self.cycles_per_sec)

    def dur_ns(self, ticks: int) -> int:
        return (ticks * 1_000_000_000) // self.cycles_per_sec


def read_axt(path: str) -> Trace:
    with open(path, "rb") as f:
        data = f.read()
    return parse_axt(data, path)


def parse_axt(data: bytes, path: str = "<memory>") -> Trace:
    if len(data) < HEADER.size:
        raise AxtError("file shorter than AXT header")
    (magic, version, header_size, platform, clock, event_size, cps, start, wall,
     pid, _flags, _res) = HEADER.unpack_from(data, 0)
    if magic != FILE_MAGIC:
        raise AxtError(f"bad magic {magic!r}")
    if version != 1:
        raise AxtError(f"unsupported AXT version {version}")
    if header_size != HEADER.size or event_size != EVENT.size:
        raise AxtError(f"layout mismatch: header {header_size}, event {event_size}")
    if cps == 0:
        raise AxtError("cycles_per_sec is zero")

    issues: list[Issue] = []
    events: list[Event] = []
    meta: dict[str, Any] | None = None
    end: dict[str, Any] | None = None
    ok = bad = 0
    expected_seq = 0
    off = HEADER.size
    n = len(data)

    while off < n:
        if n - off < BLOCK.size:
            issues.append(Issue("truncated", "error", f"{n - off} trailing bytes, too short for a block header", off))
            break
        bmagic, bseq, btype, _r, plen, rcount, crc = BLOCK.unpack_from(data, off)
        if bmagic != BLOCK_MAGIC:
            nxt = data.find(BLOCK_MAGIC_BYTES, off + 1)
            if nxt < 0:
                issues.append(Issue("resync", "error", f"no block magic after offset {off}; {n - off} bytes unreadable", off))
                break
            issues.append(Issue("resync", "error", f"lost framing at {off}; skipped {nxt - off} bytes", off))
            off = nxt
            bad += 1
            continue
        body = off + BLOCK.size
        if body + plen > n:
            issues.append(Issue("truncated", "error", f"block {bseq} declares {plen} bytes but only {n - body} remain", off))
            bad += 1
            break
        payload = data[body: body + plen]
        if bseq != expected_seq:
            if bseq > expected_seq:
                issues.append(Issue("block_gap", "error", f"blocks {expected_seq}..{bseq - 1} missing", off))
            else:
                issues.append(Issue("block_gap", "error", f"block sequence went backwards ({bseq} after {expected_seq - 1})", off))
        expected_seq = bseq + 1
        if zlib.crc32(payload) & 0xFFFFFFFF != crc:
            issues.append(Issue("crc", "error", f"block {bseq} ({_btype_name(btype)}, {rcount} records) failed CRC; contents discarded", off))
            bad += 1
            off = body + plen
            continue
        ok += 1
        if btype == BLOCK_META:
            meta = json.loads(payload.decode("utf-8"))
        elif btype == BLOCK_END:
            end = json.loads(payload.decode("utf-8")) if plen else {}
        elif btype == BLOCK_EVENTS:
            if plen != rcount * EVENT.size:
                issues.append(Issue("crc", "error", f"block {bseq} length {plen} != {rcount} x {EVENT.size}", off))
                bad += 1
            else:
                for i in range(rcount):
                    ts, a0, a1, seq, epid, tid, typ, src, cpu, flags = EVENT.unpack_from(payload, i * EVENT.size)
                    events.append(Event(ts, a0, a1, seq, epid, tid, typ, src, cpu, flags, bseq))
        off = body + plen

    if meta is None:
        issues.append(Issue("missing_meta", "error", "no valid META block; thread table unavailable"))
        meta = {"sources": []}
    if end is None:
        issues.append(Issue("missing_end", "warning", "no END block: capture was interrupted or the file is truncated"))

    tr = Trace(path, PLATFORMS.get(platform, "unknown"), CLOCKS.get(clock, "unknown"), cps, start, wall, pid,
               meta, end, events, issues, ok, bad, n)
    _reconcile(tr)
    return tr


def _btype_name(t: int) -> str:
    return {1: "META", 2: "EVENTS", 3: "END"}.get(t, f"type{t}")


def _reconcile(tr: Trace) -> None:
    """Sequence continuity, drop accounting, per-source ordering."""
    by_src: dict[int, list[Event]] = {}
    for e in tr.events:
        by_src.setdefault(e.src, []).append(e)

    reported_drops: dict[int, int] = {}
    for e in tr.events:
        if e.type == 13:                        # DROP: arg1 = victim src, arg0 = count
            reported_drops[e.arg1] = reported_drops.get(e.arg1, 0) + e.arg0

    emitted = {s["src"]: s["emitted"] for s in (tr.end or {}).get("sources", [])}
    per_src = []
    total_gap = total_unexplained = order_viol = 0
    for src in sorted(set(by_src) | set(emitted)):
        evs = sorted(by_src.get(src, []), key=lambda e: e.seq)
        seqs = [e.seq for e in evs]
        gaps = 0
        dup = 0
        for a, b in zip(seqs, seqs[1:]):
            if b == a:
                dup += 1
            elif b > a + 1:
                gaps += b - a - 1
        lead = seqs[0] if seqs else 0
        tail = (emitted[src] - 1 - seqs[-1]) if (src in emitted and seqs) else (emitted.get(src, 0) if not seqs else 0)
        missing = gaps + lead + max(0, tail)
        dropped = reported_drops.get(src, 0)
        unexplained = max(0, missing - dropped)
        viol = sum(1 for a, b in zip(evs, evs[1:]) if b.ts < a.ts)
        order_viol += viol
        total_gap += missing
        total_unexplained += unexplained
        per_src.append({"src": src, "received": len(evs), "emitted": emitted.get(src), "missing": missing,
                        "reported_dropped": dropped, "unexplained": unexplained, "order_violations": viol,
                        "duplicates": dup})
        if missing:
            sev = "warning" if unexplained == 0 else "error"
            how = "all accounted for by ring-overflow reports" if unexplained == 0 else f"{unexplained} not explained by drop reports (lost or corrupt blocks)"
            tr.issues.append(Issue("seq_gap", sev, f"source {src}: {missing} events missing; {how}", src=src))
        if viol:
            tr.issues.append(Issue("order", "error", f"source {src}: {viol} timestamp regressions within sequence order", src=src))
        if dup:
            tr.issues.append(Issue("order", "error", f"source {src}: {dup} duplicated sequence numbers", src=src))

    errors = sum(1 for i in tr.issues if i.severity == "error")
    warnings = sum(1 for i in tr.issues if i.severity == "warning")
    if errors:
        verdict = "corrupt"
    elif warnings:
        verdict = "degraded"
    else:
        verdict = "intact"
    tr.integrity = {
        "verdict": verdict,
        "blocks_ok": tr.blocks_ok,
        "blocks_bad": tr.blocks_bad,
        "events": len(tr.events),
        "missing_events": total_gap,
        "unexplained_missing": total_unexplained,
        "order_violations": order_viol,
        "bytes": tr.bytes_total,
        "sources": per_src,
        "issues": [i.to_dict() for i in tr.issues],
    }


# --------------------------------------------------------------------------
# Writer (used by the simulator and by tests that build corrupted fixtures).
# --------------------------------------------------------------------------
def encode_axt(*, platform: int, clock: int, cycles_per_sec: int, start_cycles: int, wall_ns: int, pid: int,
               meta: dict[str, Any], events: list[tuple], end: dict[str, Any] | None,
               events_per_block: int = 512) -> bytes:
    """events: tuples (ts, arg0, arg1, seq, pid, tid, type, src, cpu, flags)."""
    out = bytearray(HEADER.pack(FILE_MAGIC, 1, HEADER.size, platform, clock, EVENT.size, cycles_per_sec,
                                start_cycles, wall_ns, pid, 0, b"\0" * 16))
    seq = 0

    def block(btype: int, payload: bytes, count: int) -> None:
        nonlocal seq
        out.extend(BLOCK.pack(BLOCK_MAGIC, seq, btype, 0, len(payload), count, zlib.crc32(payload) & 0xFFFFFFFF))
        out.extend(payload)
        seq += 1

    block(BLOCK_META, json.dumps(meta).encode(), 0)
    for i in range(0, len(events), events_per_block):
        chunk = events[i:i + events_per_block]
        block(BLOCK_EVENTS, b"".join(EVENT.pack(*e) for e in chunk), len(chunk))
    if end is not None:
        block(BLOCK_END, json.dumps(end).encode(), 0)
    return bytes(out)
