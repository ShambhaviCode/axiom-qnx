import { useMemo, useState } from "react";
import { Icon } from "../components/icons";
import { PageHeader, Panel, ProvenanceNotice, StatRow, STAT_HEAD, Swatch, Empty } from "../components/ui";
import { useWS } from "../hooks/useWorkspace";
import { fmtDur, fmtInt, fmtPct } from "../services/format";
import { STATE_COLORS, type SessionIndex } from "../services/session";
import { StackBar, Legend } from "../visualizations/Charts";

export function SchedulerLab({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const s = ix.s;
  const inv = s.findings.find((f) => f.category === "inversion" && f.kind === "hypothesis");
  const rel = (inv?.related ?? {}) as { waiter?: number; holder?: number; interferers?: number[] };
  const [kSel, setKSel] = useState<number | null>(null);

  // Priority ladder geometry
  const srcs = ix.sources;
  const prios = srcs.map((x) => x.prio);
  const pMax = Math.max(...prios, 10) + 6, pMin = Math.max(0, Math.min(...prios) - 6);
  const H = 300, W = 520, padT = 18, padB = 22;
  const Y = (p: number) => padT + ((pMax - p) / (pMax - pMin)) * (H - padT - padB);

  const workloadThreads = useMemo(() => s.scheduler.threads?.filter((t) => t.is_probe) ?? [], [s]);
  const sysThreads = useMemo(() => (s.scheduler.threads ?? []).filter((t) => !t.is_probe).sort((a, b) => b.run_ns - a.run_ns).slice(0, 8), [s]);
  const stateKeys = ["RUNNING", "READY", "MUTEX", "SEND", "REPLY", "RECEIVE", "NANOSLEEP"];

  return (
    <div className="page">
      <PageHeader id="scheduler" desc="Who ran, who waited, and why. Priorities and policies as actually applied, where each job's response time went, and kernel thread-state residency when a kernel trace is present." />
      <ProvenanceNotice s={s} />

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 560px) minmax(0, 1fr)", alignItems: "start" }}>
        <Panel title="Priority ladder" meta={`policy as applied · mutex ${s.meta.lock_protocol}`}>
          <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Thread priorities">
            {[...new Set([pMin, ...prios, pMax])].sort((a, b) => a - b).map((p) => (
              <g key={p}><line x1={60} x2={W - 10} y1={Y(p)} y2={Y(p)} stroke="rgba(145,160,178,0.07)" /><text x={50} y={Y(p) + 3} textAnchor="end" className="axis-t">{p}</text></g>
            ))}
            <line x1={60} x2={60} y1={padT} y2={H - padB} stroke="rgba(145,160,178,0.3)" />
            <text x={14} y={padT - 4} className="axis-t">prio</text>
            {inv && rel.waiter !== undefined && rel.holder !== undefined && (() => {
              const yw = Y(ix.srcById.get(rel.waiter)!.prio), yh = Y(ix.srcById.get(rel.holder)!.prio);
              return (
                <g>
                  <rect x={64} y={yw} width={W - 74} height={yh - yw} fill="rgba(167,139,250,0.07)" stroke="rgba(167,139,250,0.35)" strokeDasharray="3 3" />
                  <text x={W - 16} y={yw + 14} textAnchor="end" className="axis-t" style={{ fill: "#A78BFA" }}>inversion band · {inv.id}</text>
                </g>
              );
            })()}
            {srcs.map((x, i) => {
              const y = Y(x.prio);
              const x0 = 90 + (i % 2) * 190;
              const isInterferer = rel.interferers?.includes(x.src);
              const isWaiter = rel.waiter === x.src, isHolder = rel.holder === x.src;
              return (
                <g key={x.src}>
                  <rect x={x0} y={y - 11} width={176} height={22} rx={2} fill="#101722" stroke={isInterferer ? "#FFB547" : isWaiter || isHolder ? "#A78BFA" : "rgba(145,160,178,0.3)"} />
                  <rect x={x0} y={y - 11} width={3} height={22} fill={ix.color(x.src)} />
                  <text x={x0 + 10} y={y + 4} style={{ fill: "#F2F5FA", fontSize: 12, fontFamily: "var(--f-ui)" }}>{x.name}</text>
                  <text x={x0 + 170} y={y + 4} textAnchor="end" className="axis-t">{isWaiter ? "waiter" : isHolder ? "lock holder" : isInterferer ? "interferer" : x.role}</text>
                </g>
              );
            })}
            {srcs.filter((x) => x.lock_every).length >= 2 && (() => {
              const ls = srcs.filter((x) => x.lock_every);
              const ys = ls.map((x) => Y(x.prio));
              return <g><line x1={74} x2={74} y1={Math.min(...ys)} y2={Math.max(...ys)} stroke="#A78BFA" strokeWidth={1.5} />{ys.map((y, i) => <circle key={i} cx={74} cy={y} r={3} fill="#A78BFA" />)}<text x={70} y={(Math.min(...ys) + Math.max(...ys)) / 2} textAnchor="end" className="axis-t" style={{ fill: "#A78BFA" }} transform={`rotate(-90 70 ${(Math.min(...ys) + Math.max(...ys)) / 2})`}>lock 1</text></g>;
            })()}
          </svg>
          <div className="faint" style={{ fontSize: 11.5, marginTop: 6 }}>The violet rail joins threads that share a mutex. With PTHREAD_PRIO_NONE, any thread whose priority falls inside the band can delay the waiter for as long as it runs.</div>
        </Panel>

        <Panel title="Priority investigation" meta={inv ? inv.id : "no inversion pattern"}>
          {inv ? (
            <div className="stack">
              <div className="row"><span className="badge hyp">Hypothesis</span><span className="badge crit">{inv.confidence?.label} · {inv.confidence?.score.toFixed(2)}</span><span className="muted" style={{ fontSize: 12 }}>basis: {inv.basis}</span></div>
              <h3 style={{ margin: 0, fontSize: 17 }}>{inv.title}</h3>
              <p className="muted" style={{ margin: 0 }}>{inv.statement}</p>
              <div className="grid cols-3">
                {inv.evidence.slice(0, 6).map((e) => (
                  <div key={e.label} className="panel flat" style={{ padding: 10 }}>
                    <div className="faint" style={{ fontSize: 11 }}>{e.label}</div>
                    <div className="mono" style={{ fontSize: 15, marginTop: 4 }}>{e.unit === "ns" ? fmtDur(e.value as number) : e.unit === "%" ? `${e.value}%` : String(e.value)}</div>
                  </div>
                ))}
              </div>
              <div className="row">
                <button className="btn primary" onClick={() => ws.showFinding(inv)}>Step through {inv.episodes.length} episodes <Icon name="chev" /></button>
                <button className="btn" onClick={() => ws.navigate("intelligence")}>Full evidence</button>
              </div>
            </div>
          ) : (
            <Empty title="No priority-inversion pattern found">
              {s.meta.lock_protocol === "PTHREAD_PRIO_INHERIT"
                ? "The mutex uses PTHREAD_PRIO_INHERIT, and every lock wait stayed within twice the configured critical section."
                : "Lock waits, if any, stayed within the expected bound of the critical section."}
            </Empty>
          )}
        </Panel>
      </div>

      <div style={{ height: 14 }} />
      <Panel title="Where response time went" meta="probe tier · per task">
        <div className="stack" style={{ gap: 16 }}>
          <Legend items={[{ color: "#00D9FF", label: "own nominal work" }, { color: "#FFB547", label: "lock wait (measured)" }, { color: "#64748B", label: "higher-priority activity overlap (upper bound)" }, { color: "#334155", label: "unattributed" }]} />
          {s.scheduler.tasks.map((t) => {
            const worst = t.worst_jobs[0];
            const meanWork = (ix.srcById.get(t.src)?.work_us ?? 0) * 1000;
            return (
              <div key={t.src} className="grid" style={{ gridTemplateColumns: "160px 1fr 1fr", alignItems: "center" }}>
                <div className="row"><Swatch color={ix.color(t.src)} /><b>{t.name}</b><span className="faint mono" style={{ fontSize: 11 }}>prio {t.prio}</span></div>
                <div>
                  <div className="faint" style={{ fontSize: 11, marginBottom: 4 }}>typical job · span median {fmtDur((t.interference.median ?? 0) + meanWork)}</div>
                  <StackBar parts={[{ v: meanWork, color: "#00D9FF", label: "work" }, { v: t.hp_activity.median ?? 0, color: "#64748B", label: "higher-priority" }, { v: Math.max(0, (t.interference.median ?? 0) - (t.hp_activity.median ?? 0)), color: "#334155", label: "unattributed" }]} />
                </div>
                <div>
                  {worst && <>
                    <div className="faint" style={{ fontSize: 11, marginBottom: 4 }}>worst job {worst.job} · span {fmtDur(worst.span)}</div>
                    <StackBar total={worst.span} parts={[{ v: worst.work, color: "#00D9FF", label: "work" }, { v: worst.lock_wait, color: "#FFB547", label: "lock wait" }, { v: worst.hp_activity, color: "#64748B", label: "higher-priority" }, { v: Math.max(0, worst.residual), color: "#334155", label: "unattributed" }]} />
                  </>}
                </div>
              </div>
            );
          })}
          <div className="faint" style={{ fontSize: 11.5 }}>Higher-priority overlap counts time when an instrumented higher-priority thread's window was open during the job. It is an upper bound on preemption. Exact preemption comes from kernel READY time below.</div>
        </div>
      </Panel>

      <div style={{ height: 14 }} />
      <div className="grid cols-2" style={{ alignItems: "start" }}>
        <Panel title="Lock behaviour" meta="probe tier">
          {s.timing.locks.length ? (
            <table className="table">
              <thead>{STAT_HEAD}</thead>
              <tbody>{s.timing.locks.map((l) => <StatRow key={l.src + l.kind} label={`${l.name} · ${l.kind.replace("_", " ")}`} st={l.stats} />)}</tbody>
            </table>
          ) : <Empty title="No shared locks in this scenario" />}
        </Panel>
        <Panel title="Scheduling interference per job" meta="span − nominal work">
          <table className="table">
            <thead>{STAT_HEAD}</thead>
            <tbody>{s.scheduler.tasks.map((t) => <StatRow key={t.src} label={t.name} st={t.interference} />)}</tbody>
          </table>
        </Panel>
      </div>

      <div style={{ height: 14 }} />
      <Panel title="Kernel thread-state residency" meta={s.kernel.available ? `QNX THREAD class · ${s.kernel.alignment.status}` : "requires kernel trace"}>
        {s.kernel.available ? (
          <div className="stack" style={{ gap: 10 }}>
            <Legend items={stateKeys.map((k) => ({ color: STATE_COLORS[k], label: k }))} />
            <table className="table">
              <thead><tr><th>Thread</th><th style={{ width: "38%" }}>residency over capture</th><th className="num">RUNNING</th><th className="num">READY</th><th className="num">MUTEX</th><th className="num">preemptions</th><th className="num">ready→run p99</th><th className="num">max obs.</th></tr></thead>
              <tbody>
                {[...workloadThreads, ...sysThreads].map((t) => (
                  <tr key={t.index} className={`clickable ${kSel === t.index ? "sel" : ""}`} onClick={() => setKSel(t.index)}>
                    <td><span className="row" style={{ gap: 8 }}><Swatch color={t.probe_src !== null ? ix.color(t.probe_src) : "#475569"} />{t.name}<span className="faint mono" style={{ fontSize: 10.5 }}>{t.pid}/{t.tid}</span></span></td>
                    <td><StackBar total={s.duration_ns} parts={stateKeys.map((k) => ({ v: t.residency[k] ?? 0, color: STATE_COLORS[k], label: k }))} /></td>
                    <td className="num">{fmtPct((100 * (t.residency.RUNNING ?? 0)) / s.duration_ns)}</td>
                    <td className="num">{fmtDur(t.residency.READY ?? 0)}</td>
                    <td className="num">{fmtDur(t.residency.MUTEX ?? 0)}</td>
                    <td className="num">{fmtInt(t.preemptions)}</td>
                    <td className="num">{fmtDur(t.ready_latency.p99)}</td>
                    <td className="num">{fmtDur(t.ready_latency.max)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="Kernel scheduling data not captured">
            Thread states (RUNNING, READY, MUTEX, SEND/REPLY…) come from the QNX instrumented kernel. Capture with <span className="mono">axiom-capture.sh</span> and pass <span className="mono">--kernel</span> to <span className="mono">axiom analyze</span>.
          </Empty>
        )}
      </Panel>
    </div>
  );
}
