import { Kpi, PageHeader, Panel, ProvenanceNotice, SevBadge, KindBadge, Swatch, Meter } from "../components/ui";
import { Icon } from "../components/icons";
import { useWS } from "../hooks/useWorkspace";
import { fmtBytes, fmtDur, fmtInt, fmtPct, fmtTime } from "../services/format";
import { EVENT_NAMES, type SessionIndex } from "../services/session";
import { downloadReport } from "../services/report";

export function CommandCenter({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const s = ix.s;
  const tasks = s.timing.tasks;
  const misses = tasks.reduce((a, t) => a + t.deadline_misses, 0);
  const jobs = tasks.reduce((a, t) => a + t.jobs, 0);
  const crit = s.findings.filter((f) => f.severity === "critical");
  const recent = s.events.rows.slice(-14).reverse();
  const integ = s.integrity;
  const cpuMask = s.meta.cpu_mask as number;

  return (
    <div className="page">
      <PageHeader id="command" title={s.meta.scenario ? `Scenario · ${s.meta.scenario}` : "Command Center"}
        desc={s.meta.description}
        actions={<>
          <button className="btn" onClick={() => downloadReport(s)}><Icon name="download" /> Report</button>
          <button className="btn primary" onClick={() => ws.navigate("observatory")}>Open Observatory <Icon name="chev" /></button>
        </>} />
      <ProvenanceNotice s={s} />

      <div className="grid cols-6" style={{ marginBottom: 14 }}>
        <Kpi label="Capture" value={fmtDur(s.duration_ns, 1)} sub={`${fmtInt(integ.events)} probe events`} />
        <Kpi label="Jobs observed" value={fmtInt(jobs)} sub={`${tasks.length} periodic tasks`} />
        <Kpi label="Deadline misses" value={fmtInt(misses)} tone={misses ? "red" : "green"} sub={misses ? fmtPct((100 * misses) / Math.max(1, jobs), 2) + " of jobs" : "none observed"} />
        <Kpi label="Integrity" value={integ.verdict} tone={integ.verdict === "intact" ? "green" : integ.verdict === "degraded" ? "amber" : "red"} sub={`${integ.blocks_ok} blocks · CRC-32`} />
        <Kpi label="Kernel trace" value={s.kernel.available ? s.kernel.alignment.status : "absent"} tone={s.kernel.available ? (s.kernel.alignment.status === "aligned" ? "cyan" : "amber") : undefined}
          sub={s.kernel.available ? `${s.kernel.alignment.anchors} SYNC anchors` : "probe tier only"} />
        <Kpi label="Findings" value={s.findings.length} tone={crit.length ? "red" : undefined} sub={`${crit.length} critical`} />
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.35fr) minmax(0,1fr)", alignItems: "start" }}>
        <div className="grid">
          <Panel title="Deadline monitor" meta="response time vs deadline, per task">
            <table className="table">
              <thead><tr><th>Task</th><th className="num">prio</th><th className="num">period</th><th className="num">deadline</th><th className="num">p99 resp.</th><th className="num">max obs.</th><th style={{ width: "26%" }}>p99 / deadline</th><th className="num">misses</th></tr></thead>
              <tbody>
                {tasks.map((t) => {
                  const ratio = (t.response.p99 ?? 0) / (t.deadline_ns || 1);
                  return (
                    <tr key={t.src} className="clickable" onClick={() => ws.navigate("timing")}>
                      <td><span className="row" style={{ gap: 8 }}><Swatch color={ix.color(t.src)} />{t.name}</span></td>
                      <td className="num">{t.prio}</td>
                      <td className="num">{fmtDur(t.period_ns, 0)}</td>
                      <td className="num">{fmtDur(t.deadline_ns, 0)}</td>
                      <td className="num">{fmtDur(t.response.p99)}</td>
                      <td className="num">{fmtDur(t.response.max)}</td>
                      <td><Meter value={Math.min(ratio, 1)} max={1} color={ratio >= 1 ? "var(--red)" : ratio > 0.7 ? "var(--amber)" : "var(--green)"} /></td>
                      <td className={`num ${t.deadline_misses ? "c-red" : ""}`}>{t.deadline_misses}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>

          <Panel title="Threads" meta={`pid ${s.sources[0]?.pid ?? "?"}`}>
            <table className="table">
              <thead><tr><th>Thread</th><th>Role</th><th className="num">tid</th><th className="num">prio</th><th>Policy (effective)</th><th>Kernel lane</th></tr></thead>
              <tbody>
                {s.sources.map((x) => {
                  const k = ix.kthreads.find((t) => t.probe_src === x.src);
                  return (
                    <tr key={x.src}>
                      <td><span className="row" style={{ gap: 8 }}><Swatch color={x.role === "collector" ? "#334155" : ix.color(x.src)} />{x.name}</span></td>
                      <td className="muted">{x.role}</td>
                      <td className="num">{x.tid}</td>
                      <td className="num">{x.prio}</td>
                      <td className={x.policy === "SCHED_FIFO" ? "" : "c-amber"}>{x.policy}</td>
                      <td>{k ? <span className="badge info">matched</span> : <span className="faint">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>

          <Panel title="Recent execution events" meta="last records of the capture" actions={<button className="btn sm" onClick={() => ws.navigate("trace")}>Trace Explorer <Icon name="chev" /></button>}>
            <table className="table mono" style={{ fontSize: 11.5 }}>
              <tbody>
                {recent.map((r, i) => (
                  <tr key={i} className="clickable" onClick={() => { ws.inspect({ kind: "event", row: r }); ws.focus({ t0: r[0] - 200_000, t1: r[0] + 200_000 }, { page: "observatory", pad: 0 }); }}>
                    <td className="faint">{fmtTime(r[0])}</td>
                    <td><span style={{ color: ix.color(r[2]) }}>{ix.srcById.get(r[2])?.name}</span></td>
                    <td>{EVENT_NAMES[r[1]]}</td>
                    <td className="faint">seq {r[3]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>

        <div className="grid">
          <Panel title="Target" meta="recorded session">
            <dl className="kv">
              <dt>connection</dt><dd><span className="badge plain">offline · recorded capture</span></dd>
              <dt>platform</dt><dd>{s.meta.platform}</dd>
              <dt>clock</dt><dd>{s.provenance.clock}</dd>
              <dt>tick rate</dt><dd>{fmtInt(s.provenance.cycles_per_sec)} /s</dd>
              <dt>CPUs</dt><dd>{s.meta.num_cpus} · workload runmask 0x{(cpuMask ?? 0).toString(16)}</dd>
              <dt>IPC</dt><dd>{s.meta.ipc_mechanism}</dd>
              <dt>mutex protocol</dt><dd>{s.meta.lock_protocol}</dd>
              <dt>probe</dt><dd>axiom-probe {s.meta.probe_version}</dd>
              <dt>instr. cost</dt><dd>{s.timing.instrumentation.ns_per_event ? `${s.timing.instrumentation.ns_per_event.toFixed(1)} ns / event` : "—"}</dd>
              {s.provenance.wall_start_ns > 0 && <><dt>captured</dt><dd>{new Date(s.provenance.wall_start_ns / 1e6).toISOString().replace("T", " ").slice(0, 19)} UTC</dd></>}
            </dl>
          </Panel>

          <Panel title="CPU activity" meta={s.kernel.available ? "kernel RUNNING time" : ""}>
            {s.scheduler.cpus?.length ? (
              <div className="stack">
                {s.scheduler.cpus.map((c) => (
                  <div key={c.cpu}>
                    <div className="row"><span className="mono">CPU {c.cpu}</span><span className="spacer" /><span className="mono muted">{fmtInt(c.switches)} dispatches</span></div>
                    <Meter value={c.busy_ns} max={s.duration_ns} color="var(--cyan)" />
                  </div>
                ))}
                <div className="faint" style={{ fontSize: 11.5 }}>Includes the idle thread. Per-thread residency is in the Scheduler Lab.</div>
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 12.5 }}>CPU activity comes from the kernel trace, and none was supplied for this session. Run <span className="mono">axiom-capture.sh</span> on the target to record one.</div>
            )}
          </Panel>

          <Panel title="Diagnostics" meta={`${s.findings.length} findings`} actions={<button className="btn sm" onClick={() => ws.navigate("intelligence")}>Open <Icon name="chev" /></button>}>
            <div className="stack" style={{ gap: 8 }}>
              {s.findings.slice(0, 6).map((f) => (
                <button key={f.id} className="sample" style={{ padding: "9px 12px" }} onClick={() => (f.episodes.length ? ws.showFinding(f) : ws.navigate("intelligence"))}>
                  <span className="mono faint" style={{ fontSize: 11 }}>{f.id}</span>
                  <span style={{ flex: 1, textAlign: "left", fontSize: 12.5 }}>{f.title}</span>
                  <KindBadge kind={f.kind} /><SevBadge sev={f.severity} />
                </button>
              ))}
            </div>
          </Panel>

          <Panel title="Evidence files">
            <div className="stack" style={{ gap: 6 }}>
              {s.provenance.files.map((f) => (
                <div key={f.name} className="mono" style={{ fontSize: 11.5 }}>
                  <div>{f.name} <span className="faint">· {f.role} · {fmtBytes(f.bytes)}</span></div>
                  <div className="faint" style={{ overflowWrap: "anywhere" }}>sha256 {f.sha256}</div>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
