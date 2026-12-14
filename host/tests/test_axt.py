"""AXT decoding and integrity: every corruption mode must be detected and reported."""
import struct

import pytest

from axiom.axt import BLOCK, EVENT, HEADER, AxtError, encode_axt, parse_axt

META = {"format": "axiom.axt.meta/1", "sources": [{"src": 0, "name": "a", "role": "periodic", "prio": 10}]}


def make(n=100, per_block=10, end=True, seq_fn=lambda i: i, drops=None):
    evs = [(1000 + i * 10, i, i, seq_fn(i), 1, 2, 12, 0, 0xFFFF, 0) for i in range(n)]
    if drops:
        evs.append((1000 + n * 10, drops, 0, 0, 1, 3, 13, 1, 0xFFFF, 0))
    endj = {"sources": [{"src": 0, "emitted": seq_fn(n - 1) + 1}] + ([{"src": 1, "emitted": 1}] if drops else [])}
    return encode_axt(platform=1, clock=1, cycles_per_sec=1_000_000, start_cycles=1000, wall_ns=0, pid=1,
                      meta=META, events=evs, end=endj if end else None, events_per_block=per_block)


def test_roundtrip_intact():
    tr = parse_axt(make())
    assert tr.integrity["verdict"] == "intact"
    assert len(tr.events) == 100
    assert tr.events[5].arg0 == 5 and tr.platform == "qnx"
    assert tr.to_ns(1000 + 1) == 1000          # 1 tick at 1 MHz = 1 µs


def test_bad_magic_rejected():
    with pytest.raises(AxtError):
        parse_axt(b"NOTATRACE" + b"\0" * 100)


def test_crc_failure_discards_block_and_reports_gap():
    data = bytearray(make())
    # flip a byte inside the 3rd events block payload
    off = HEADER.size
    for _ in range(3):                         # skip META + 2 event blocks
        plen = struct.unpack_from("<I", data, off + 12)[0]
        off += BLOCK.size + plen
    data[off + BLOCK.size + 5] ^= 0xFF
    tr = parse_axt(bytes(data))
    kinds = {i.kind for i in tr.issues}
    assert "crc" in kinds and "seq_gap" in kinds
    assert tr.integrity["verdict"] == "corrupt"
    assert len(tr.events) == 90
    assert tr.integrity["unexplained_missing"] == 10


def test_truncation_detected():
    data = make()
    tr = parse_axt(data[:-37])
    kinds = {i.kind for i in tr.issues}
    assert "truncated" in kinds or "missing_end" in kinds
    assert tr.integrity["verdict"] == "corrupt"


def test_garbage_resync_recovers_later_blocks():
    data = bytearray(make())
    off = HEADER.size
    plen = struct.unpack_from("<I", data, off + 12)[0]
    off += BLOCK.size + plen                    # first EVENTS block
    data[off:off + 4] = b"JUNK"                 # destroy its magic
    tr = parse_axt(bytes(data))
    assert any(i.kind == "resync" for i in tr.issues)
    assert len(tr.events) == 90                 # the damaged block is lost, the rest recovered


def test_seq_gap_accounted_by_drop_reports_is_degraded_not_corrupt():
    # skip seq 50..54 and report 5 drops for src 0
    data = make(n=100, seq_fn=lambda i: i if i < 50 else i + 5, drops=5)
    tr = parse_axt(data)
    s0 = next(s for s in tr.integrity["sources"] if s["src"] == 0)
    assert s0["missing"] == 5 and s0["reported_dropped"] == 5 and s0["unexplained"] == 0
    assert tr.integrity["verdict"] == "degraded"


def test_timestamp_regression_flagged():
    evs = [(1000 + (10 if i == 3 else i * 100), 0, 0, i, 1, 2, 12, 0, 0xFFFF, 0) for i in range(6)]
    data = encode_axt(platform=1, clock=1, cycles_per_sec=1_000_000, start_cycles=1000, wall_ns=0, pid=1,
                      meta=META, events=evs, end={"sources": [{"src": 0, "emitted": 6}]})
    tr = parse_axt(data)
    assert tr.integrity["order_violations"] == 1


def test_record_sizes_match_c_header():
    assert HEADER.size == 64 and BLOCK.size == 24 and EVENT.size == 40
