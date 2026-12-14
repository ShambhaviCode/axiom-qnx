import { useWS, type Inspectable } from "../hooks/useWorkspace";
import { fmtDur, fmtTime } from "../services/format";
import { ARG0_MEANING, ARG1_MEANING, EVENT_NAMES, STATE_COLORS, type SessionIndex } from "../services/session";
import { Icon } from "./icons";
import { Swatch } from "./ui";

/** Detail panel for whatever is selected on any screen. */
export function Inspector({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const it = ws.inspected;
  if (!it) {
    return (
      <div className="stack" style={{ padding: 16 }}>
        <div className="overline">Inspector</div>
        <p className="muted" style={{ margin: 0 }}>
          Select a job, interval, kernel state or event to see its timestamp, source, type and payload. Shift-drag on the timeline to measure a range.
        </p>
        {ws.selection && <RangeCard ix={ix} />}
      </div>
    );
  }
  return (
    <div className="stack" style={{ padding: 16 }}>
      <div className="row"><div className="overline">Inspector</div><span className="spacer" /><button className="btn ghost sm" aria-label="Clear selection" onClick={() => ws.inspect(null)}><Icon name="close" /></button></div>
      <Body ix={ix} it={it} />
      {ws.selection && <RangeCard ix={ix} />}
    </div>
  );
}

function srcLabel(ix: SessionIndex, src: number) {
  const s = ix.srcById.get(src);
  return (
    <span className="row" style={{ gap: 6, display: "inline-flex" }}>
      <Swatch color={ix.color(src)} />{s?.name ?? `src ${src}`}{s && <span className="faint">prio {s.prio}</span>}
    </span>
  );
}

function Body({ ix, it }: { ix: SessionIndex; it: Inspectable }) {
  const ws = useWS();
  const zoom = (t0: number, t1: number) => ws.focus({ t0, t1 }, { page: "observatory", pad: 1 });
  const toTrace = (t0: number, t1: number) => { ws.setSelection({ t0, t1 }); ws.navigate("trace"); };
  const actions = (t0: number, t1: number) => (
    <div className="row wrap" style={{ marginTop: 6 }}>
      <button className="btn sm" onClick={() => zoom(t0, t1)}><Icon name="fit" /> Zoom to</button>
      <button className="btn sm" onClick={() => toTrace(t0, t1)}><Icon name="jump" /> Events in range</button>
    </div>
  );
  if (it.kind === "job") {
    const j = it.job;
    const src = ix.srcById.get(j.src);
    return (
      <>
        <h3 style={{ margin: "2px 0 0", fontSize: 16 }}>Job {j.job} {j.miss && <span className="badge crit" style={{ marginLeft: 6 }}>deadline miss</span>}</h3>
        <dl className="kv">
          <dt>source</dt><dd>{srcLabel(ix, j.src)}</dd>
          <dt>release</dt><dd>{fmtTime(j.release)}</dd>
          <dt>start</dt><dd>{fmtTime(j.start)}</dd>
          <dt>end</dt><dd>{fmtTime(j.end)}</dd>
          <dt>deadline</dt><dd>{fmtTime(j.deadline)}</dd>
          <dt>wake latency</dt><dd>{fmtDur(j.start - j.release)}</dd>
          <dt>response</dt><dd className={j.miss ? "c-red" : ""}>{fmtDur(j.end - j.release)}</dd>
          <dt>span</dt><dd>{fmtDur(j.end - j.start)} <span className="faint">(nominal work {fmtDur((src?.work_us ?? 0) * 1000)})</span></dd>
          <dt>slack</dt><dd className={j.miss ? "c-red" : "c-green"}>{fmtDur(j.deadline - j.end)}</dd>
          <dt>records</dt><dd>src {j.src} · seq {j.seq0}…{j.seq1}</dd>
        </dl>
        {actions(j.release, j.end)}
      </>
    );
  }
  if (it.kind === "interval") {
    const v = it.iv;
    const name: Record<string, string> = { lock_wait: "Lock wait", lock_hold: "Lock hold", hog: "CPU load burst", ipc_client: "MsgSend round trip", ipc_server: "Server receive → reply" };
    return (
      <>
        <h3 style={{ margin: "2px 0 0", fontSize: 16 }}>{name[v.kind] ?? v.kind}</h3>
        <dl className="kv">
          <dt>source</dt><dd>{srcLabel(ix, v.src)}</dd>
          <dt>begin</dt><dd>{fmtTime(v.t0)}</dd>
          <dt>end</dt><dd>{fmtTime(v.t1)}</dd>
          <dt>duration</dt><dd>{fmtDur(v.t1 - v.t0)}</dd>
          <dt>{v.kind.startsWith("lock") ? "lock id" : v.kind.startsWith("ipc") ? "message seq" : "burst"}</dt><dd>{v.key}</dd>
          <dt>records</dt><dd>src {v.src} · seq {v.seq0}…{v.seq1}</dd>
        </dl>
        {actions(v.t0, v.t1)}
      </>
    );
  }
  if (it.kind === "kseg") {
    const g = it.seg;
    const th = ix.kthreads[g.thr];
    return (
      <>
        <h3 style={{ margin: "2px 0 0", fontSize: 16 }} className="row"><Swatch color={STATE_COLORS[g.state] ?? "#888"} size={11} /> {g.state}</h3>
        <dl className="kv">
          <dt>thread</dt><dd>{th?.name ?? "?"} <span className="faint">pid {th?.pid} tid {th?.tid}</span></dd>
          <dt>CPU</dt><dd>{g.cpu}</dd>
          <dt>entered</dt><dd>{fmtTime(g.t0)}</dd>
          <dt>left</dt><dd>{fmtTime(g.t1)}</dd>
          <dt>duration</dt><dd>{fmtDur(g.t1 - g.t0)}</dd>
          <dt>source</dt><dd>kernel THREAD class (TH{g.state})</dd>
        </dl>
        {actions(g.t0, g.t1)}
      </>
    );
  }
  if (it.kind === "event") {
    const [t, type, src, seq, a0, a1, flags, cpu, tid] = it.row;
    const [m0, u0] = ARG0_MEANING[type] ?? ["arg0", "raw"];
    return (
      <>
        <h3 style={{ margin: "2px 0 0", fontSize: 16 }} className="mono">{EVENT_NAMES[type] ?? type}</h3>
        <dl className="kv">
          <dt>timestamp</dt><dd>{fmtTime(t)}</dd>
          <dt>source</dt><dd>{srcLabel(ix, src)}</dd>
          <dt>sequence</dt><dd>{seq}</dd>
          <dt>tid</dt><dd>{tid}</dd>
          <dt>{m0}</dt><dd>{u0 === "ns" ? fmtDur(a0) : u0 === "abs" ? fmtTime(a0) : a0}</dd>
          <dt>{ARG1_MEANING[type] ?? "arg1"}</dt><dd>{a1}</dd>
          <dt>flags</dt><dd>0x{flags.toString(16).padStart(4, "0")}{flags & 1 ? " DEADLINE_MISS" : ""}{flags & 2 ? " KTRACE_MARKED" : ""}</dd>
          <dt>CPU</dt><dd>{cpu < 0 ? "not observable from user space" : cpu}</dd>
        </dl>
        {actions(t - 50_000, t + 50_000)}
      </>
    );
  }
  const [t, cpu, cls, name, text] = it.row;
  return (
    <>
      <h3 style={{ margin: "2px 0 0", fontSize: 16 }} className="mono">{cls}:{name}</h3>
      <dl className="kv">
        <dt>timestamp</dt><dd>{fmtTime(t)}</dd>
        <dt>CPU</dt><dd>{cpu}</dd>
        <dt>payload</dt><dd>{text}</dd>
        <dt>source</dt><dd>QNX instrumented kernel (traceprinter)</dd>
      </dl>
      {actions(t - 50_000, t + 50_000)}
    </>
  );
}

function RangeCard({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const r = ws.selection!;
  const misses = ix.misses.filter((m) => m.end >= r.t0 && m.release <= r.t1).length;
  const evs = ix.s.events.rows.filter((e) => e[0] >= r.t0 && e[0] <= r.t1).length;
  return (
    <div className="panel flat" style={{ padding: 12 }}>
      <div className="row"><div className="overline">Selected range</div><span className="spacer" /><button className="btn ghost sm" onClick={() => ws.setSelection(null)}>clear</button></div>
      <dl className="kv" style={{ marginTop: 8 }}>
        <dt>from</dt><dd>{fmtTime(r.t0)}</dd>
        <dt>to</dt><dd>{fmtTime(r.t1)}</dd>
        <dt>Δt</dt><dd className="c-cyan">{fmtDur(r.t1 - r.t0, 2)}</dd>
        <dt>probe events</dt><dd>{evs}</dd>
        <dt>deadline misses</dt><dd>{misses}</dd>
      </dl>
    </div>
  );
}
