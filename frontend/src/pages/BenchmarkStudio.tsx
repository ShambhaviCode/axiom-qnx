import { useMemo, useState } from "react";
import { Icon } from "../components/icons";
import { Empty, PageHeader, Panel, Swatch } from "../components/ui";
import { useWS } from "../hooks/useWorkspace";
import { fmtDur, fmtInt } from "../services/format";
import { copyText, describe, mannWhitney, METRIC_LABEL, metricSeries, tailTest, type Metric, type SessionIndex } from "../services/session";
import { Cdf } from "../visualizations/Charts";

const METRICS: Metric[] = ["response", "wake_latency", "span", "period_jitter"];

export function BenchmarkStudio({ ix }: { ix: SessionIndex | null }) {
  const ws = useWS();
  const ids = ws.sessions.map((e) => e.id);
  // Explicit user choices win; otherwise follow the active / compare sessions as they load.
  const [aSel, setA] = useState<string | null>(null);
  const [bSel, setB] = useState<string | null>(null);
  const aId = (aSel && ids.includes(aSel) ? aSel : null) ?? ix?.id ?? ids[0] ?? null;
  const bId = (bSel && ids.includes(bSel) ? bSel : null) ?? (ws.compareId && ws.compareId !== aId ? ws.compareId : null) ?? ids.find((i) => i !== aId) ?? null;
  const A = ws.sessions.find((e) => e.id === aId)?.ix ?? null;
  const B = ws.sessions.find((e) => e.id === bId)?.ix ?? null;
  const [metric, setMetric] = useState<Metric>("response");
  const [alpha, setAlpha] = useState(0.01);

  const rows = useMemo(() => {
    if (!A || !B) return [];
    const names = A.s.timing.tasks.map((t) => t.name).filter((n) => B.s.timing.tasks.some((t) => t.name === n));
    return names.map((name) => {
      const sa = A.sources.find((s) => s.name === name)!, sb = B.sources.find((s) => s.name === name)!;
      const va = metricSeries(A, sa.src, metric).map((p) => p.v), vb = metricSeries(B, sb.src, metric).map((p) => p.v);
      const ta = A.s.timing.tasks.find((t) => t.name === name)!, tb = B.s.timing.tasks.find((t) => t.name === name)!;
      return { name, src: sa.src, a: describe(va), b: describe(vb), va, vb, test: mannWhitney(va, vb), tail: tailTest(va, vb), ma: ta.deadline_misses, mb: tb.deadline_misses, ja: ta.jobs, jb: tb.jobs };
    });
  }, [A, B, metric]);

  // Workload configuration -> reproducible commands
  const [scen, setScen] = useState("inversion");
  const [dur, setDur] = useState(10);
  const [mask, setMask] = useState("0x1");
  const [ring, setRing] = useState(16384);
  const [arch, setArch] = useState("aarch64le");
  const cmd = `# host: build for QNX OS 8.0 (source qnxsdp-env first)
make -C target qnx qnx-kev ARCH=${arch}
scp target/build/qnx-${arch}/axiom-probe target/build/qnx-${arch}/axiom-kev \\
    target/scripts/axiom-capture.sh root@<target>:/tmp/

# target (root): capture kernel + probe trace
cd /tmp && ./axiom-capture.sh ${scen} ${dur} /tmp/axiom
#   live, from another shell:  cat /dev/axiom      stop early:  echo stop > /dev/axiom${mask !== "0x1" || ring !== 16384 ? `
#   (capture script uses defaults; for custom runmask/ring run the probe directly:)
#   ./axiom-probe -s ${scen} -d ${dur} -c ${mask} -r ${ring} -o /tmp/axiom/${scen}.axt` : ""}

# host: fetch, verify, analyse
scp root@<target>:/tmp/axiom/${scen}.axt root@<target>:/tmp/axiom/${scen}.kev.txt .
axiom verify ${scen}.axt
axiom analyze ${scen}.axt --kernel ${scen}.kev.txt -o ${scen}.session.json --report ${scen}.md`;

  return (
    <div className="page">
      <PageHeader id="benchmark" desc="Reproducible benchmark workflow: configure a workload, generate the exact capture commands, then compare runs statistically, judging differences in distribution rather than in summary numbers alone." />

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1.15fr)", alignItems: "start" }}>
        <Panel title="Workload configuration" meta="axiom-probe">
          <div className="grid cols-2">
            <label className="field">Scenario
              <select className="select" value={scen} onChange={(e) => setScen(e.target.value)}>
                <option value="baseline">baseline: 3 periodic tasks + IPC server</option>
                <option value="inversion">inversion: shared mutex PRIO_NONE + hog</option>
                <option value="inversion-pi">inversion-pi: same, PTHREAD_PRIO_INHERIT</option>
              </select>
            </label>
            <label className="field">Target architecture
              <select className="select" value={arch} onChange={(e) => setArch(e.target.value)}>
                <option value="aarch64le">aarch64le (Raspberry Pi)</option>
                <option value="x86_64">x86_64 (QEMU / VMware)</option>
              </select>
            </label>
            <label className="field">Duration (s)<input className="input" type="number" min={1} max={3600} value={dur} onChange={(e) => setDur(Math.max(1, +e.target.value || 1))} /></label>
            <label className="field">Workload CPU runmask<input className="input mono" value={mask} onChange={(e) => setMask(e.target.value)} /></label>
            <label className="field">Ring capacity per thread
              <select className="select" value={ring} onChange={(e) => setRing(+e.target.value)}>{[1024, 4096, 16384, 65536].map((r) => <option key={r} value={r}>{fmtInt(r)} events</option>)}</select>
            </label>
          </div>
          <div className="hr" />
          <div className="row"><div className="overline">Commands</div><span className="spacer" /><button className="btn sm" onClick={() => { copyText(cmd).then((ok) => ws.toast(ok ? "Commands copied" : "Copying was blocked by the browser; select the text instead", ok ? "info" : "warn")); }}><Icon name="copy" /> Copy</button></div>
          <pre className="code" style={{ marginTop: 8, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{cmd}</pre>
          <div className="faint" style={{ fontSize: 11.5, marginTop: 8 }}>Benchmarks run on the target. The workstation never executes code on it; this panel produces the exact, reproducible command sequence instead.</div>
        </Panel>

        <Panel title="Measurement overhead" meta={A ? A.s.label : "no session"}>
          {A ? (
            <div className="stack">
              <dl className="kv">
                <dt>cost per instrumentation point</dt><dd>{A.s.timing.instrumentation.ns_per_event ? `${A.s.timing.instrumentation.ns_per_event.toFixed(2)} ns` : "not measured"}</dd>
                <dt>method</dt><dd>200 000 × (clock read + ring push) at start-up, on the target</dd>
                <dt>kernel trace marker</dt><dd>{A.s.meta.ktrace_markers ? `one TraceEvent() string per 250 ms (${A.s.syncs.length} anchors)` : "off"}</dd>
              </dl>
              <table className="table">
                <thead><tr><th>Task</th><th className="num">points / job</th><th className="num">ns / job</th><th className="num">% of nominal work</th></tr></thead>
                <tbody>{(A.s.timing.instrumentation.per_task ?? []).map((p) => <tr key={p.src}><td>{p.name}</td><td className="num">{p.points_per_job}</td><td className="num">{fmtDur(p.ns_per_job)}</td><td className="num">{p.pct_of_work.toFixed(3)}%</td></tr>)}</tbody>
              </table>
              <div className="faint" style={{ fontSize: 11.5 }}>The probe never blocks or allocates on the timing path; the collector drains at the lowest priority on CPUs outside the workload runmask when the target has any.</div>
            </div>
          ) : <Empty title="Load a session to see overhead" />}
        </Panel>
      </div>

      <div style={{ height: 14 }} />
      <Panel title="Run comparison" meta="A = baseline · B = candidate"
        actions={<>
          <select className="select" value={aId ?? ""} onChange={(e) => setA(e.target.value)} aria-label="Run A">{ws.sessions.map((e) => <option key={e.id} value={e.id}>A · {e.ix.s.label}</option>)}</select>
          <select className="select" value={bId ?? ""} onChange={(e) => { setB(e.target.value); ws.setCompare(e.target.value); }} aria-label="Run B"><option value="">B · choose…</option>{ws.sessions.map((e) => <option key={e.id} value={e.id}>B · {e.ix.s.label}</option>)}</select>
        </>}>
        {!A || !B ? (
          <Empty title="Load two sessions to compare" action={
            <div className="row wrap" style={{ justifyContent: "center" }}>
              {ws.samples.filter((s) => s.file.includes("inversion")).map((s) => <button key={s.file} className="btn sm" onClick={() => ws.loadSample(s.file)}>Load {s.title} <span className="faint">({s.kind === "synthetic" ? "synthetic" : "measured"})</span></button>)}
            </div>}>
            For example, compare <span className="mono">inversion</span> against <span className="mono">inversion-pi</span> to measure the effect of priority inheritance.
          </Empty>
        ) : (
          <div className="stack" style={{ gap: 14 }}>
            {A.s.provenance.kind !== B.s.provenance.kind && <div className="notice warn">These runs have different provenance ({A.s.provenance.kind} vs {B.s.provenance.kind}), so differences may come from the platform rather than the change.</div>}
            <div className="row wrap">
              <div className="seg">{METRICS.map((m) => <button key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>{METRIC_LABEL[m]}</button>)}</div>
              <span className="spacer" />
              <label className="row" style={{ gap: 6, fontSize: 12 }}><span className="muted">significance α</span>
                <select className="select" value={alpha} onChange={(e) => setAlpha(+e.target.value)}>{[0.05, 0.01, 0.001].map((a) => <option key={a} value={a}>{a}</option>)}</select>
              </label>
            </div>
            <table className="table">
              <thead><tr><th>Task</th><th className="num">median A → B</th><th className="num">p99 A → B</th><th className="num">max obs. A → B</th><th className="num">Δ p99</th><th className="num">misses A → B</th><th className="num" title="Mann–Whitney U, two-sided">bulk p</th><th className="num" title="share of jobs above the pooled p95, two-proportion z-test">tail &gt; p95 A → B</th><th>verdict</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const d = (r.b.p99 ?? 0) - (r.a.p99 ?? 0);
                  const sig = r.test.p < alpha;
                  const tailSig = r.tail.p < alpha;
                  const better = d < 0;
                  const tailWorse = r.tail.pb > r.tail.pa;
                  return (
                    <tr key={r.name}>
                      <td><span className="row" style={{ gap: 6 }}><Swatch color={A.color(r.src)} />{r.name}</span></td>
                      <td className="num">{fmtDur(r.a.median)} → {fmtDur(r.b.median)}</td>
                      <td className="num">{fmtDur(r.a.p99)} → {fmtDur(r.b.p99)}</td>
                      <td className="num">{fmtDur(r.a.max)} → {fmtDur(r.b.max)}</td>
                      <td className={`num ${better ? "c-green" : d > 0 ? "c-amber" : ""}`}>{d > 0 ? "+" : ""}{fmtDur(d)}</td>
                      <td className="num"><span className={r.ma ? "c-red" : ""}>{r.ma}</span> → <span className={r.mb ? "c-red" : "c-green"}>{r.mb}</span></td>
                      <td className="num">{Number.isFinite(r.test.p) ? r.test.p.toExponential(2) : "—"}</td>
                      <td className="num" title={`threshold ${fmtDur(r.tail.threshold)} · p=${r.tail.p.toExponential(2)}`}>{(r.tail.pa * 100).toFixed(1)}% → <span className={tailSig ? (tailWorse ? "c-red" : "c-green") : ""}>{(r.tail.pb * 100).toFixed(1)}%</span></td>
                      <td className="row" style={{ gap: 6 }}>
                        {tailSig && <span className={`badge ${tailWorse ? "crit" : "ok"}`}>tail {tailWorse ? "heavier" : "lighter"} in B</span>}
                        {sig ? <span className={`badge ${(r.b.median ?? 0) <= (r.a.median ?? 0) ? "ok" : "warn"}`}>bulk shifted</span> : <span className="badge plain">bulk same</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="grid cols-2">
              {rows.map((r) => (
                <div key={r.name} className="panel flat" style={{ padding: 12 }}>
                  <div className="row" style={{ marginBottom: 4 }}><b>{r.name}</b><span className="faint">· {METRIC_LABEL[metric]} CDF</span><span className="spacer" /><span className="row" style={{ gap: 10, fontSize: 11.5 }}><span className="row" style={{ gap: 5 }}><Swatch color="#91A0B2" />A</span><span className="row" style={{ gap: 5 }}><Swatch color="#00D9FF" />B</span></span></div>
                  <Cdf logX height={170} series={[{ values: r.va.map((v) => Math.max(1, v)), color: "#91A0B2", label: "A" }, { values: r.vb.map((v) => Math.max(1, v)), color: "#00D9FF", label: "B" }]} />
                </div>
              ))}
            </div>
            <div className="faint" style={{ fontSize: 11.5 }}>Method, as in <span className="mono">axiom compare</span>: the <b>bulk</b> test is two-sided Mann–Whitney U (normal approximation, tie-corrected). The <b>tail</b> test is a two-proportion z-test on the share of jobs above the pooled p95, because real-time regressions often hide in the slowest few percent, where a bulk test cannot see them. Percentiles are type 7. With thousands of jobs, tiny differences can still be significant, so read the Δ alongside p.</div>
          </div>
        )}
      </Panel>
    </div>
  );
}
