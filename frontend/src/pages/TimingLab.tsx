import { useMemo, useState } from "react";
import { Icon } from "../components/icons";
import { PageHeader, Panel, ProvenanceNotice, StatRow, STAT_HEAD, Swatch } from "../components/ui";
import { useWS } from "../hooks/useWorkspace";
import { fmtDur, fmtInt } from "../services/format";
import { describe, download, METRIC_HELP, METRIC_LABEL, metricSeries, type Metric, type SessionIndex } from "../services/session";
import { Cdf, Histogram, TimeScatter } from "../visualizations/Charts";

export function TimingLab({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const tasks = ix.s.timing.tasks;
  const [src, setSrc] = useState<number>(tasks[0]?.src ?? 0);
  const [metric, setMetric] = useState<Metric>("response");
  const [logY, setLogY] = useState(true);
  const [cmpOn, setCmpOn] = useState(true);
  const task = tasks.find((t) => t.src === src) ?? tasks[0];
  const series = useMemo(() => metricSeries(ix, src, metric), [ix, src, metric]);
  const values = useMemo(() => series.map((p) => p.v), [series]);
  const st = useMemo(() => describe(values), [values]);

  // Benchmark overlay: same task name in the compare session.
  const other = ws.compare && ws.compare.id !== ix.id ? ws.compare : null;
  const otherSrc = other?.sources.find((s) => s.name === task?.name);
  const otherVals = useMemo(() => (other && otherSrc ? metricSeries(other, otherSrc.src, metric).map((p) => p.v) : []), [other, otherSrc, metric]);
  const showCmp = cmpOn && otherVals.length > 0;
  const ost = useMemo(() => describe(otherVals), [otherVals]);

  const color = ix.color(src);
  const deadline = metric === "response" ? task?.deadline_ns : undefined;
  const markers = [
    { v: st.median ?? 0, label: `p50 ${fmtDur(st.median)}`, color: "#91A0B2", dash: true },
    { v: st.p99 ?? 0, label: `p99 ${fmtDur(st.p99)}`, color: "#FFB547", dash: true },
    { v: st.max ?? 0, label: `max obs. ${fmtDur(st.max)}`, color: "#F2F5FA", dash: true },
    ...(deadline ? [{ v: deadline, label: `deadline ${fmtDur(deadline)}`, color: "#FF5268" }] : []),
  ];
  const inv = ix.s.findings.find((f) => f.category === "inversion" && f.kind === "hypothesis");
  const hlRanges = inv && (inv.related as { waiter?: number })?.waiter === src ? inv.episodes.map((e) => ({ t0: e.t0, t1: e.t1 })) : [];

  const exportCsv = () => {
    const rows = ["task,job,release_ns,start_ns,end_ns,deadline_ns,wake_latency_ns,response_ns,span_ns,deadline_miss,seq_start,seq_end"];
    ix.sources.filter((s) => s.role === "periodic").forEach((s) => (ix.jobs.get(s.src) ?? []).forEach((j) =>
      rows.push([s.name, j.job, j.release, j.start, j.end, j.deadline, j.start - j.release, j.end - j.release, j.end - j.start, j.miss ? 1 : 0, j.seq0, j.seq1].join(","))));
    download(`axiom-jobs-${ix.s.meta.scenario}.csv`, rows.join("\n") + "\n", "text/csv");
  };

  return (
    <div className="page">
      <PageHeader id="timing" title="Timing Laboratory"
        desc="Latency distributions, jitter and deadlines per task. Percentiles use linear interpolation (type 7). Max observed is the largest value in this run, never a proven worst case."
        actions={<button className="btn" onClick={exportCsv}><Icon name="download" /> Export jobs CSV</button>} />
      <ProvenanceNotice s={ix.s} />

      <div className="row wrap" style={{ marginBottom: 12, gap: 8 }}>
        <span className="overline">Task</span>
        {tasks.map((t) => (
          <button key={t.src} className="chip" aria-pressed={t.src === src} onClick={() => setSrc(t.src)}>
            <span className="sw" style={{ background: ix.color(t.src) }} />{t.name}{t.deadline_misses > 0 && <span className="c-red mono" style={{ fontSize: 11 }}>{t.deadline_misses}</span>}
          </button>
        ))}
        <span style={{ width: 14 }} />
        <span className="overline">Metric</span>
        <div className="seg">{(Object.keys(METRIC_LABEL) as Metric[]).map((m) => <button key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>{METRIC_LABEL[m]}</button>)}</div>
        <span className="spacer" />
        <label className="row" style={{ gap: 6, fontSize: 12 }}>
          <span className="muted">compare with</span>
          <select className="select" value={ws.compareId ?? ""} onChange={(e) => ws.setCompare(e.target.value || null)}>
            <option value="">— none —</option>
            {ws.sessions.filter((e) => e.id !== ix.id).map((e) => <option key={e.id} value={e.id}>{e.ix.s.label}</option>)}
          </select>
        </label>
        {other && <button className="chip" aria-pressed={cmpOn} onClick={() => setCmpOn(!cmpOn)}>overlay</button>}
      </div>

      <div className="grid cols-6" style={{ marginBottom: 14 }}>
        {(["median", "p90", "p95", "p99", "max", "std"] as const).map((k) => (
          <div key={k} className="panel kpi">
            <div className="overline">{k === "max" ? "max observed" : k === "std" ? "std dev" : k}</div>
            <div className="kpi-v" style={{ fontSize: 22, color: k === "p99" ? "var(--amber)" : undefined }}>{fmtDur(st[k])}</div>
            {showCmp && <div className="kpi-s mono">vs {fmtDur(ost[k])}</div>}
          </div>
        ))}
      </div>

      <div className="grid cols-2" style={{ alignItems: "start" }}>
        <Panel title={`${METRIC_LABEL[metric]} distribution`} meta={`${fmtInt(st.n)} jobs · ${task?.name}`}
          actions={<div className="seg"><button aria-pressed={!logY} onClick={() => setLogY(false)}>linear</button><button aria-pressed={logY} onClick={() => setLogY(true)}>log count</button></div>}>
          <Histogram logY={logY} markers={markers}
            series={[{ values, color, label: ix.s.label }, ...(showCmp ? [{ values: otherVals, color: "#A78BFA", label: other!.s.label }] : [])]}
            onBinClick={(lo, hi) => { const hits = series.filter((p) => p.v >= lo && p.v < hi); if (hits[0]) { ws.inspect({ kind: "job", job: hits[0].job }); ws.focus({ t0: hits[0].job.release, t1: hits[0].job.end }, { page: "observatory", pad: 3 }); } }} />
          <div className="faint" style={{ fontSize: 11.5 }}>{METRIC_HELP[metric]} Click a bar to open its first job on the timeline.</div>
        </Panel>
        <Panel title="Cumulative distribution" meta="log time axis">
          <Cdf logX markers={deadline ? [{ v: deadline, label: "deadline", color: "#FF5268" }] : []}
            series={[{ values: values.map((v) => Math.max(v, 1)), color, label: ix.s.label }, ...(showCmp ? [{ values: otherVals.map((v) => Math.max(v, 1)), color: "#A78BFA", label: other!.s.label }] : [])]} />
          {showCmp && <div className="row" style={{ gap: 14, fontSize: 12 }}><span className="row" style={{ gap: 6 }}><Swatch color={color} />{ix.s.label}</span><span className="row" style={{ gap: 6 }}><Swatch color="#A78BFA" />{other!.s.label}</span></div>}
        </Panel>
      </div>

      <div style={{ height: 14 }} />
      <Panel title={`${METRIC_LABEL[metric]} over the capture`} meta={hlRanges.length ? `violet bands: ${inv!.id} episodes` : "one dot per job"}>
        <TimeScatter points={series.map((p) => ({ t: p.t, v: p.v, miss: p.job.miss }))} duration={ix.duration} color={color} threshold={deadline} highlightRanges={hlRanges}
          onPick={(i) => { const j = series[i].job; ws.inspect({ kind: "job", job: j }); ws.focus({ t0: j.release, t1: j.end }, { page: "observatory", pad: 3 }); }} />
      </Panel>

      <div style={{ height: 14 }} />
      <Panel title="All tasks" meta="response time · from the host engine">
        <table className="table">
          <thead>{STAT_HEAD}</thead>
          <tbody>{tasks.map((t) => <StatRow key={t.src} label={`${t.name} (prio ${t.prio})`} st={t.response} />)}</tbody>
        </table>
        <div className="hr" />
        <table className="table">
          <thead><tr><th>Task</th><th className="num">jobs</th><th className="num">deadline</th><th className="num">misses</th><th className="num">wake p99</th><th className="num">jitter σ</th><th className="num">jitter max</th><th className="num">instr. cost / job</th></tr></thead>
          <tbody>{tasks.map((t) => {
            const oc = ix.s.timing.instrumentation.per_task?.find((p) => p.src === t.src);
            return (
              <tr key={t.src}><td>{t.name}</td><td className="num">{fmtInt(t.jobs)}</td><td className="num">{fmtDur(t.deadline_ns, 0)}</td><td className={`num ${t.deadline_misses ? "c-red" : ""}`}>{t.deadline_misses}</td>
                <td className="num">{fmtDur(t.wake_latency.p99)}</td><td className="num">{fmtDur(t.period_jitter.std)}</td><td className="num">{fmtDur(t.period_jitter.max)}</td>
                <td className="num">{oc ? `${fmtDur(oc.ns_per_job)} (${oc.pct_of_work.toFixed(2)}%)` : "—"}</td></tr>
            );
          })}</tbody>
        </table>
      </Panel>
    </div>
  );
}
