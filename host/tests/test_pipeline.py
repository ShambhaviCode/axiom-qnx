"""End-to-end: simulator oracle -> decoder -> analysers -> findings.

The simulator's behaviour is fully known, so the diagnostics must reach the
right conclusions with the right evidence tier.
"""
import json
import os
import shutil
import subprocess

import pytest

from axiom.compare import compare_sessions
from axiom.narrate import _evidence_numbers, check_numbers
from axiom.report import render_report
from axiom.session import build_session
from axiom.simulate import simulate


@pytest.fixture(scope="module")
def sims(tmp_path_factory):
    d = tmp_path_factory.mktemp("sim")
    out = {}
    for s in ("baseline", "inversion", "inversion-pi"):
        a, k = str(d / f"{s}.axt"), str(d / f"{s}.kev.txt")
        simulate(s, 2.0, a, k)
        out[s] = build_session(a, k)
    return out


def _cat(sess, cat):
    return [f for f in sess["findings"] if f["category"] == cat]


def test_synthetic_is_labelled(sims):
    for s in sims.values():
        assert s["provenance"]["kind"] == "synthetic"
        assert s["integrity"]["verdict"] == "intact"
        assert s["kernel"]["alignment"]["status"] == "aligned"


def test_inversion_detected_with_kernel_evidence(sims):
    inv = [f for f in _cat(sims["inversion"], "inversion") if f["kind"] == "hypothesis"]
    assert len(inv) == 1
    f = inv[0]
    assert f["basis"] == "kernel+probe"
    assert f["confidence"]["score"] >= 0.9
    assert f["related"]["holder"] == 2 and f["related"]["waiter"] == 0
    statuses = {a["text"].split(" ")[0]: a["status"] for a in f["alternatives"]}
    assert all(st == "contradicted" for st in statuses.values())
    # every evidence ref points at real records
    for e in f["evidence"]:
        if "ref" in e:
            assert e["ref"]["seq"] >= 0 and e["ref"]["t1"] >= e["ref"]["t0"]


def test_priority_inheritance_removes_inversion(sims):
    pi = sims["inversion-pi"]
    assert not [f for f in _cat(pi, "inversion") if f["kind"] == "hypothesis"]
    sensor = next(t for t in pi["timing"]["tasks"] if t["name"] == "sensor")
    assert sensor["deadline_misses"] == 0
    inv_sensor = next(t for t in sims["inversion"]["timing"]["tasks"] if t["name"] == "sensor")
    assert inv_sensor["deadline_misses"] > 0


def test_baseline_clean(sims):
    b = sims["baseline"]
    assert all(t["deadline_misses"] == 0 for t in b["timing"]["tasks"])
    assert not _cat(b, "inversion")


def test_compare_detects_fix(sims):
    c = compare_sessions(sims["inversion"], sims["inversion-pi"])
    row = next(r for r in c["rows"] if r["task"] == "sensor" and r["metric"] == "response")
    assert row["p99"]["b"] < row["p99"]["a"]
    m = next(r for r in c["rows"] if r["task"] == "sensor" and r["metric"] == "deadline_misses")
    assert m["misses"]["b"] == 0 < m["misses"]["a"]


def test_kernel_segments_consistent(sims):
    k = sims["inversion"]["kernel"]
    assert k["available"] and k["segments"]
    for thr, st, a, b, cpu in k["segments"][:5000]:
        assert b >= a and 0 <= st < len(k["states"])


def test_report_and_json_roundtrip(sims):
    s = sims["inversion"]
    text = render_report(s)
    assert "Priority inversion" in text and "not a proven worst-case" in text
    json.dumps(s)


def test_narration_number_guard(sims):
    s = sims["inversion"]
    allowed = _evidence_numbers(s)
    f = next(f for f in s["findings"] if f["category"] == "inversion")
    good = f"sensor waited a median {f['evidence'][1]['value'] / 1e6:.2f} ms [F-001]"
    assert check_numbers(good, allowed) == []
    assert check_numbers("sensor waited 17.93 ms in 4242 episodes", allowed) != []


@pytest.mark.skipif(shutil.which("cc") is None, reason="no C compiler")
def test_real_probe_integration(tmp_path):
    """Build the POSIX probe, run it briefly, decode it: must be intact."""
    root = os.path.join(os.path.dirname(__file__), "..", "..", "target")
    subprocess.run(["make", "-C", root, "posix"], check=True, capture_output=True)
    exe = os.path.join(root, "build", "posix", "axiom-probe")
    out = tmp_path / "it.axt"
    subprocess.run([exe, "-s", "inversion", "-d", "1", "-o", str(out)], check=True, capture_output=True, timeout=30)
    s = build_session(str(out))
    assert s["integrity"]["verdict"] == "intact"
    assert s["provenance"]["kind"] in ("measured-devhost", "measured-qnx")
    names = {t["name"] for t in s["timing"]["tasks"]}
    assert {"sensor", "control", "telemetry"} <= names
    assert sum(t["jobs"] for t in s["timing"]["tasks"]) > 500
