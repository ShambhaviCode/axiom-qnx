"""axiom — host command line.

  axiom verify   run.axt                         integrity check only
  axiom analyze  run.axt [--kernel k.txt] -o s.json [--report r.md]
  axiom compare  a.session.json b.session.json [-o cmp.json]
  axiom report   s.session.json -o report.md
  axiom simulate inversion -d 3 -o sim/              (SYNTHETIC fixtures)
  axiom narrate  s.session.json                     (optional LLM summary, number-guarded)
"""
from __future__ import annotations

import argparse
import json
import os
import sys

from .axt import AxtError, read_axt


def _dump(obj, path: str | None) -> None:
    text = json.dumps(obj, separators=(",", ":"), allow_nan=False, default=_nan)
    if path:
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        sys.stdout.write(text + "\n")


def _nan(o):
    raise TypeError(f"not serialisable: {type(o)}")


def _clean(o):
    """Replace NaN/inf with None so the JSON is strict."""
    if isinstance(o, float) and (o != o or o in (float("inf"), float("-inf"))):
        return None
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    return o


def cmd_verify(a) -> int:
    try:
        tr = read_axt(a.trace)
    except AxtError as e:
        print(f"NOT AN AXT TRACE: {e}", file=sys.stderr)
        return 2
    i = tr.integrity
    print(f"{a.trace}: {i['verdict'].upper()}  events={i['events']} blocks_ok={i['blocks_ok']} "
          f"blocks_bad={i['blocks_bad']} missing={i['missing_events']} unexplained={i['unexplained_missing']}")
    print(f"  platform={tr.platform} clock={tr.clock} cycles_per_sec={tr.cycles_per_sec}")
    for s in i["sources"]:
        print(f"  src {s['src']:>2}: received {s['received']:>7}  emitted {s['emitted']!s:>7}  missing {s['missing']}  "
              f"dropped(reported) {s['reported_dropped']}  order_violations {s['order_violations']}")
    for iss in i["issues"]:
        print(f"  [{iss['severity']}] {iss['kind']}: {iss['detail']}")
    return 0 if i["verdict"] == "intact" else 1


def cmd_analyze(a) -> int:
    from .report import render_report
    from .session import build_session
    s = _clean(build_session(a.trace, a.kernel, synthetic=a.synthetic, label=a.label))
    if a.narrate:
        from .narrate import narrate
        res = narrate(s)
        if res["accepted"]:
            s["ai_briefing"] = {k: v for k, v in res.items() if k != "rejected_text"}
        print(f"AI briefing: {res['reason']}", file=sys.stderr)
    _dump(s, a.output)
    if a.report:
        with open(a.report, "w", encoding="utf-8") as f:
            f.write(render_report(s))
    print(s["narrative"], file=sys.stderr)
    return 0


def cmd_compare(a) -> int:
    from .compare import compare_sessions
    with open(a.a) as f:
        sa = json.load(f)
    with open(a.b) as f:
        sb = json.load(f)
    c = _clean(compare_sessions(sa, sb, a.alpha))
    _dump(c, a.output)
    for r in c["rows"]:
        if r["metric"] == "deadline_misses":
            m = r["misses"]
            print(f"{r['task']:<10} deadline misses  {m['a']}/{m['jobs_a']} -> {m['b']}/{m['jobs_b']}", file=sys.stderr)
        elif r["metric"] == "response":
            t, tl = r["test"], r["tail"]
            print(f"{r['task']:<10} response p99 {r['p99']['a'] / 1e3:9.1f} -> {r['p99']['b'] / 1e3:9.1f} µs  "
                  f"max {r['max']['a'] / 1e3:9.1f} -> {r['max']['b'] / 1e3:9.1f} µs  bulk p={t['p']:.2e}"
                  f"{' *' if t['significant'] else ''}  tail {tl['pa'] * 100:.1f}% -> {tl['pb'] * 100:.1f}% p={tl['p']:.2e}"
                  f"{' *' if tl['significant'] else ''}", file=sys.stderr)
    return 0


def cmd_report(a) -> int:
    from .report import render_report
    with open(a.session) as f:
        s = json.load(f)
    text = render_report(s)
    if a.output:
        with open(a.output, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    return 0


def cmd_simulate(a) -> int:
    from .simulate import simulate
    os.makedirs(a.output, exist_ok=True)
    base = os.path.join(a.output, f"sim-{a.scenario}")
    r = simulate(a.scenario, a.duration, base + ".axt", base + ".kev.txt", a.seed)
    print(f"SYNTHETIC fixtures written: {base}.axt, {base}.kev.txt ({r['events']} probe events, "
          f"{r['kernel_lines']} kernel lines)", file=sys.stderr)
    return 0


def cmd_narrate(a) -> int:
    """Produce (via API) or verify (--text-file) an AI briefing; --embed stores an accepted one in the session."""
    from .narrate import narrate, verify_text
    with open(a.session) as f:
        s = json.load(f)
    if a.text_file:
        with open(a.text_file, encoding="utf-8") as f:
            res = verify_text(s, f.read(), a.author)
    else:
        res = narrate(s, model=a.model)
    print(json.dumps(res, indent=2, ensure_ascii=False))
    if res["accepted"] and a.embed:
        s["ai_briefing"] = {k: v for k, v in res.items() if k != "rejected_text"}
        _dump(_clean(s), a.session)
        print(f"embedded into {a.session}", file=sys.stderr)
    return 0 if res["accepted"] else 1


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="axiom", description="AXIOM host engine")
    sub = p.add_subparsers(dest="cmd", required=True)

    v = sub.add_parser("verify", help="check AXT integrity")
    v.add_argument("trace")
    v.set_defaults(fn=cmd_verify)

    an = sub.add_parser("analyze", help="build a session bundle")
    an.add_argument("trace")
    an.add_argument("--kernel", help="traceprinter output of the matching tracelogger capture")
    an.add_argument("-o", "--output", help="session JSON path (default stdout)")
    an.add_argument("--report", help="also write a Markdown report")
    an.add_argument("--label")
    an.add_argument("--synthetic", action="store_true", help="mark as synthetic")
    an.add_argument("--narrate", action="store_true", help="add a number-verified AI briefing (needs ANTHROPIC_API_KEY)")
    an.set_defaults(fn=cmd_analyze)

    c = sub.add_parser("compare", help="compare two session bundles")
    c.add_argument("a")
    c.add_argument("b")
    c.add_argument("-o", "--output")
    c.add_argument("--alpha", type=float, default=0.01)
    c.set_defaults(fn=cmd_compare)

    r = sub.add_parser("report", help="Markdown report from a session bundle")
    r.add_argument("session")
    r.add_argument("-o", "--output")
    r.set_defaults(fn=cmd_report)

    s = sub.add_parser("simulate", help="write SYNTHETIC probe + kernel fixtures")
    s.add_argument("scenario", choices=["baseline", "inversion", "inversion-pi"])
    s.add_argument("-d", "--duration", type=float, default=3.0)
    s.add_argument("-o", "--output", default=".")
    s.add_argument("--seed", type=int, default=7)
    s.set_defaults(fn=cmd_simulate)

    n = sub.add_parser("narrate", help="AI briefing, rejected if it cites any number not in the evidence")
    n.add_argument("session")
    n.add_argument("--model", default=os.environ.get("AXIOM_LLM_MODEL", "claude-sonnet-5-5"))
    n.add_argument("--text-file", help="verify a briefing written elsewhere instead of calling the API")
    n.add_argument("--author", default="unspecified", help="who/what wrote --text-file (shown in the UI)")
    n.add_argument("--embed", action="store_true", help="store an accepted briefing in the session bundle")
    n.set_defaults(fn=cmd_narrate)

    a = p.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    raise SystemExit(main())
