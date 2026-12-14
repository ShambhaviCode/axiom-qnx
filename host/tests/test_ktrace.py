"""traceprinter parsing, 32-bit unwrap and anchor alignment."""
from axiom.ktrace import align, build_threads, parse_traceprinter

DOC_SAMPLE = """\
TRACEPRINTER version 0.94
  TRACE_CYCLES_PER_SEC:: 400181900
         TRACE_CPU_NUM:: 4
t:0x4f854140 CPU:00 THREAD  :THRUNNING     pid:1511472 tid:1
t:0x4f854910 CPU:00 KER_EXIT:TRACE_EVENT/01 ret_val:0x00000000 empty:0x00000000
t:0x4f8598b9 CPU:00 THREAD  :THDEAD        pid:1511472 tid:1
t:0x4f859c4c CPU:00 THREAD  :THRUNNING     pid:1 tid:1
t:0x4f85c6e3 CPU:00 COMM    :SND_PULSE_EXE scoid:0x40000002 pid:1
"""


def test_parses_documented_sample():
    kt = parse_traceprinter(DOC_SAMPLE.splitlines())
    assert kt.cycles_per_sec == 400181900
    assert len(kt.events) == 5
    e = kt.events[0]
    assert (e.cls, e.name, e.args["pid"], e.args["tid"], e.cpu) == ("THREAD", "THRUNNING", "1511472", "1", 0)
    assert kt.events[1].name == "TRACE_EVENT/01"
    threads, segs = build_threads(kt)
    assert (1511472, 1) in threads
    assert segs[0][1] == "RUNNING" and segs[0][2] == 0x4f854140 and segs[0][3] == 0x4f8598b9


def test_unwrap_and_align_with_anchor():
    probe_t = (3 << 32) + 0xFFFFFF00
    lines = [
        "  TRACE_CYCLES_PER_SEC:: 1000000000",
        f"t:0x{(probe_t + 50) & 0xFFFFFFFF:08x} CPU:00 USREVENT:EVENT:7 AXIOM:SYNC id=0 t=0x{probe_t:016x}",
        "t:0xffffff80 CPU:00 THREAD  :THREADY pid:5 tid:2",
        "t:0x00000010 CPU:00 THREAD  :THRUNNING pid:5 tid:2",     # wrapped
        f"t:0x{(probe_t + 400 + 50) & 0xFFFFFFFF:08x} CPU:00 USREVENT:EVENT:7 AXIOM:SYNC id=1 t=0x{probe_t + 400:016x}",
    ]
    kt = parse_traceprinter(lines)
    assert kt.wraps == 1
    align(kt, 1_000_000_000)
    assert kt.alignment["status"] == "aligned"
    assert kt.alignment["anchors_agreeing"] == 2
    assert abs(kt.alignment["residual_ns"]["max"] - 50) < 1e-6
    # the wrapped event lands after the one before the wrap on the absolute timeline
    assert kt.events[2].ts > kt.events[1].ts
    assert kt.events[2].ts == (4 << 32) + 0x10


def test_disagreeing_anchors_marked_suspect():
    lines = [
        "t:0x00000100 CPU:00 USREVENT:EVENT:7 AXIOM:SYNC id=0 t=0x0000000100000000",
        "t:0x00000200 CPU:00 USREVENT:EVENT:7 AXIOM:SYNC id=1 t=0x0000000900000000",
    ]
    kt = parse_traceprinter(lines)
    align(kt, 1_000_000_000)
    assert kt.alignment["status"] == "suspect"


def test_no_anchors_reported():
    kt = parse_traceprinter(DOC_SAMPLE.splitlines())
    align(kt, 400181900)
    assert kt.alignment["status"] == "unaligned"
    assert "no AXIOM:SYNC" in kt.alignment["reason"]


def test_cps_mismatch_flagged():
    kt = parse_traceprinter(DOC_SAMPLE.splitlines())
    align(kt, 19_200_000)
    assert "cps_mismatch" in kt.alignment


def test_parses_axiom_kev_output():
    """axiom-kev (libtraceparser) writes traceprinter-compatible lines; the parser must accept them."""
    probe_t = (2 << 32) + 0x10
    lines = [
        "TRACEPRINTER-COMPATIBLE OUTPUT FROM axiom-kev (libtraceparser)",
        "           TRACE_FILE_NAME:: /tmp/axiom/inversion.kev",
        "      TRACE_CYCLES_PER_SEC:: 54000000",
        " -- KERNEL EVENTS -- ",
        f"t:0x{(probe_t + 60) & 0xFFFFFFFF:08x} CPU:00 USREVENT:EVENT:7 AXIOM:SYNC id=0 t=0x{probe_t:016x}",
        f"t:0x{(probe_t + 100) & 0xFFFFFFFF:08x} CPU:00 THREAD  :THRUNNING      pid:4242 tid:2",
        f"t:0x{(probe_t + 900) & 0xFFFFFFFF:08x} CPU:00 THREAD  :THMUTEX        pid:4242 tid:2",
    ]
    kt = parse_traceprinter(lines)
    assert kt.cycles_per_sec == 54_000_000
    align(kt, 54_000_000)
    assert kt.alignment["status"] == "aligned"
    threads, segs = build_threads(kt)
    assert (4242, 2) in threads
    assert segs[0][1] == "RUNNING" and segs[0][3] - segs[0][2] == 800
