import { useMemo, useRef, useState } from "react";
import { Icon } from "../components/icons";
import { PageHeader, Panel, ProvenanceNotice, Swatch, useContextMenu } from "../components/ui";
import { useWS } from "../hooks/useWorkspace";
import { fmtBytes, fmtDur, fmtInt, fmtTime } from "../services/format";
import { ARG0_MEANING, ARG1_MEANING, EVENT_NAMES, copyText, download, type SessionIndex } from "../services/session";

type SortKey = "t" | "type" | "src" | "seq";
const ROW_H = 28;

export function TraceExplorer({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const s = ix.s;
  const [tab, setTab] = useState<"probe" | "kernel">("probe");
  const [q, setQ] = useState("");
  const [types, setTypes] = useState<Set<number>>(() => new Set(Object.keys(EVENT_NAMES).map(Number)));
  const [srcs, setSrcs] = useState<Set<number>>(() => new Set(s.sources.map((x) => x.src)));
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "t", dir: 1 });
  const [useRange, setUseRange] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [selIdx, setSelIdx] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const menu = useContextMenu();
  const range = useRange ? ws.selection : null;

  const probeRows = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    let rows = s.events.rows.filter((r) => types.has(r[1]) && srcs.has(r[2]) && (!range || (r[0] >= range.t0 && r[0] <= range.t1)));
    if (terms.length) rows = rows.filter((r) => {
      const hay = `${EVENT_NAMES[r[1]]} ${ix.srcById.get(r[2])?.name} seq${r[3]} ${r[3]} job${r[5]} ${r[6] & 1 ? "miss deadline" : ""}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    const idx = { t: 0, type: 1, src: 2, seq: 3 }[sort.k];
    if (sort.k !== "t" || sort.dir !== 1) rows = [...rows].sort((a, b) => (a[idx] - b[idx] || a[0] - b[0]) * sort.dir);
    return rows;
  }, [s, types, srcs, range, q, sort, ix]);

  const kernelRows = useMemo(() => {
    const ev = s.kernel.events ?? [];
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return ev.filter((r) => (!range || (r[0] >= range.t0 && r[0] <= range.t1)) && (!terms.length || terms.every((t) => `${r[2]} ${r[3]} ${r[4]}`.toLowerCase().includes(t))));
  }, [s, range, q]);

  const rows = tab === "probe" ? probeRows : kernelRows;
  const viewH = 560;
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 10);
  const last = Math.min(rows.length, first + Math.ceil(viewH / ROW_H) + 20);

  const toggleType = (t: number) => setTypes((v) => { const n = new Set(v); n.has(t) ? n.delete(t) : n.add(t); return n; });
  const head = (k: SortKey, label: string, num = false) => (
    <th className={num ? "num" : ""} style={{ cursor: "pointer" }} onClick={() => setSort((x) => ({ k, dir: x.k === k ? (-x.dir as 1 | -1) : 1 }))} aria-sort={sort.k === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      {label}{sort.k === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
    </th>
  );
  const fmtA0 = (r: number[]) => { const [label, u] = ARG0_MEANING[r[1]] ?? ["arg0", "raw"]; return u === "ns" ? `${label} ${fmtDur(r[4])}` : u === "abs" ? `${label} ${fmtTime(r[4])}` : label === "—" ? "" : `${label} ${r[4]}`; };

  const exportRows = (fmt: "csv" | "json") => {
    if (tab === "probe") {
      if (fmt === "json") download("axiom-events.json", JSON.stringify({ columns: s.events.columns, rows: probeRows }), "application/json");
      else download("axiom-events.csv", ["t_ns,type,source,seq,arg0,arg1,flags,cpu,tid", ...probeRows.map((r) => [r[0], EVENT_NAMES[r[1]], ix.srcById.get(r[2])?.name, r[3], r[4], r[5], r[6], r[7], r[8]].join(","))].join("\n"), "text/csv");
    } else {
      if (fmt === "json") download("axiom-kernel-events.json", JSON.stringify(kernelRows), "application/json");
      else download("axiom-kernel-events.csv", ["t_ns,cpu,class,event,payload", ...kernelRows.map((r) => [r[0], r[1], r[2], r[3], JSON.stringify(r[4])].join(","))].join("\n"), "text/csv");
    }
    ws.toast(`${fmtInt(rows.length)} rows ready to export`);
  };

  const integ = s.integrity;
  return (
    <div className="page">
      <PageHeader id="trace" desc="Every decoded record, with its sequence number and payload. Search, filter, sort, and narrow to the timeline selection; then verify integrity and export exactly what you see."
        actions={<><button className="btn" onClick={() => exportRows("csv")}><Icon name="download" /> CSV</button><button className="btn" onClick={() => exportRows("json")}><Icon name="download" /> JSON</button></>} />
      <ProvenanceNotice s={s} />

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) 340px", alignItems: "start" }}>
        <section className="panel">
          <div className="panel-h" style={{ flexWrap: "wrap" }}>
            <div className="seg">
              <button aria-pressed={tab === "probe"} onClick={() => { setTab("probe"); setScrollTop(0); box.current?.scrollTo({ top: 0 }); }}>Probe events <span className="faint mono">{fmtInt(probeRows.length)}</span></button>
              <button aria-pressed={tab === "kernel"} disabled={!s.kernel.available} onClick={() => { setTab("kernel"); setScrollTop(0); box.current?.scrollTo({ top: 0 }); }}>Kernel events <span className="faint mono">{s.kernel.available ? fmtInt(kernelRows.length) : "n/a"}</span></button>
            </div>
            <div className="row" style={{ flex: 1, minWidth: 240 }}>
              <div className="row" style={{ flex: 1, position: "relative" }}>
                <span style={{ position: "absolute", left: 9, top: 8, color: "var(--text-3)" }}><Icon name="search" /></span>
                <input className="input" style={{ width: "100%", paddingLeft: 30 }} placeholder={tab === "probe" ? "Search: type, thread, seq, 'miss'…" : "Search class, event or payload…"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search events" />
              </div>
              {ws.selection && (
                <button className="chip" aria-pressed={useRange} onClick={() => setUseRange(!useRange)} title="Limit to the time range selected on the timeline">
                  in selection · {fmtDur(ws.selection.t1 - ws.selection.t0, 2)}
                </button>
              )}
            </div>
          </div>
          {tab === "probe" && (
            <div className="row wrap" style={{ padding: "10px 14px", gap: 6, borderBottom: "1px solid var(--line)" }}>
              {Object.entries(EVENT_NAMES).map(([k, v]) => <button key={k} className="chip mono" style={{ fontSize: 11 }} aria-pressed={types.has(+k)} onClick={() => toggleType(+k)}>{v}</button>)}
              <span style={{ width: 10 }} />
              {s.sources.map((x) => <button key={x.src} className="chip" aria-pressed={srcs.has(x.src)} onClick={() => setSrcs((v) => { const n = new Set(v); n.has(x.src) ? n.delete(x.src) : n.add(x.src); return n; })}><span className="sw" style={{ background: x.role === "collector" ? "#334155" : ix.color(x.src) }} />{x.name}</button>)}
            </div>
          )}
          <div ref={box} style={{ height: viewH, overflow: "auto", position: "relative" }} onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}>
            <table className="table mono" style={{ fontSize: 11.5 }}>
              <thead>
                {tab === "probe"
                  ? <tr>{head("t", "timestamp")}{head("type", "type")}{head("src", "source")}{head("seq", "seq", true)}<th>arg0</th><th>arg1</th><th>flags</th></tr>
                  : <tr><th>timestamp</th><th>CPU</th><th>class</th><th>event</th><th>payload</th></tr>}
              </thead>
              <tbody>
                <tr style={{ height: first * ROW_H }} aria-hidden />
                {tab === "probe" && probeRows.slice(first, last).map((r, i) => {
                  const k = first + i;
                  return (
                    <tr key={k} style={{ height: ROW_H }} className={`clickable ${selIdx === k ? "sel" : ""}`}
                      onClick={() => { setSelIdx(k); ws.inspect({ kind: "event", row: r }); }}
                      onDoubleClick={() => ws.focus({ t0: r[0] - 300_000, t1: r[0] + 300_000 }, { page: "observatory", pad: 0 })}
                      onContextMenu={(e) => { e.preventDefault(); menu.open(e.clientX, e.clientY, [
                        { label: "Show on timeline", onClick: () => ws.focus({ t0: r[0] - 300_000, t1: r[0] + 300_000 }, { page: "observatory", pad: 0 }) },
                        { label: "Inspect", onClick: () => ws.inspect({ kind: "event", row: r }) },
                        { label: "Filter to this thread", onClick: () => setSrcs(new Set([r[2]])) },
                        { label: "Filter to this type", onClick: () => setTypes(new Set([r[1]])) },
                        { label: "Copy record", onClick: () => { copyText(`${EVENT_NAMES[r[1]]} src=${r[2]} seq=${r[3]} t=${r[0]}ns arg0=${r[4]} arg1=${r[5]} flags=${r[6]}`).then((ok) => ws.toast(ok ? "Record copied" : "Copying was blocked by the browser", ok ? "info" : "warn")); } },
                      ]); }}>
                      <td className="faint">{fmtTime(r[0])}</td>
                      <td style={{ color: r[6] & 1 ? "var(--red)" : undefined }}>{EVENT_NAMES[r[1]]}</td>
                      <td><span className="row" style={{ gap: 6 }}><Swatch color={ix.color(r[2])} size={7} />{ix.srcById.get(r[2])?.name}</span></td>
                      <td className="num">{r[3]}</td>
                      <td>{fmtA0(r)}</td>
                      <td className="faint">{ARG1_MEANING[r[1]]} {r[5]}</td>
                      <td>{r[6] & 1 ? <span className="badge crit">miss</span> : r[6] & 2 ? <span className="badge info">ktrace</span> : ""}</td>
                    </tr>
                  );
                })}
                {tab === "kernel" && kernelRows.slice(first, last).map((r, i) => (
                  <tr key={first + i} style={{ height: ROW_H }} className="clickable" onClick={() => ws.inspect({ kind: "kevent", row: r })}>
                    <td className="faint">{fmtTime(r[0])}</td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]}</td><td className="muted" style={{ maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis" }}>{r[4]}</td>
                  </tr>
                ))}
                <tr style={{ height: Math.max(0, (rows.length - last) * ROW_H) }} aria-hidden />
              </tbody>
            </table>
            {rows.length === 0 && <div className="empty"><h4>No events match</h4>Clear the search, re-enable filters or widen the time selection.</div>}
          </div>
          {tab === "kernel" && s.kernel.events_truncated && <div className="notice" style={{ margin: 10 }}>Kernel event list truncated for the UI. The full trace is in the .kev.txt file.</div>}
        </section>

        <div className="grid">
          <Panel title="Integrity verification" meta="AXT decoder">
            <div className="row" style={{ marginBottom: 10 }}>
              <span className={`badge ${integ.verdict === "intact" ? "ok" : integ.verdict === "degraded" ? "warn" : "crit"}`}>{integ.verdict}</span>
              <span className="muted" style={{ fontSize: 12 }}>{fmtBytes(integ.bytes)} · {fmtInt(integ.blocks_ok)} blocks CRC-32 OK</span>
            </div>
            <dl className="kv">
              <dt>blocks failed</dt><dd className={integ.blocks_bad ? "c-red" : ""}>{integ.blocks_bad}</dd>
              <dt>events decoded</dt><dd>{fmtInt(integ.events)}</dd>
              <dt>missing (seq gaps)</dt><dd className={integ.missing_events ? "c-amber" : ""}>{integ.missing_events}</dd>
              <dt>unexplained</dt><dd className={integ.unexplained_missing ? "c-red" : ""}>{integ.unexplained_missing}</dd>
              <dt>order violations</dt><dd className={integ.order_violations ? "c-red" : ""}>{integ.order_violations}</dd>
            </dl>
            <div className="hr" />
            <table className="table mono" style={{ fontSize: 11 }}>
              <thead><tr><th>src</th><th className="num">received</th><th className="num">emitted</th><th className="num">dropped</th></tr></thead>
              <tbody>{integ.sources.map((x) => <tr key={x.src}><td>{ix.srcById.get(x.src)?.name ?? x.src}</td><td className="num">{fmtInt(x.received)}</td><td className="num">{x.emitted ?? "—"}</td><td className="num">{x.reported_dropped}</td></tr>)}</tbody>
            </table>
            {integ.issues.length > 0 && <div className="stack" style={{ marginTop: 10, gap: 6 }}>{integ.issues.map((i, k) => <div key={k} className={`notice ${i.severity === "error" ? "crit" : "warn"}`} style={{ padding: 8 }}><span className="mono">{i.kind}</span> {i.detail}</div>)}</div>}
          </Panel>
          {s.kernel.available && (
            <Panel title="Kernel trace" meta="traceprinter">
              <dl className="kv">
                <dt>alignment</dt><dd>{s.kernel.alignment.status}</dd>
                <dt>anchors</dt><dd>{s.kernel.alignment.anchors_agreeing}/{s.kernel.alignment.anchors} agree</dd>
                {s.kernel.alignment.residual_ns && <><dt>residual</dt><dd>{fmtDur(s.kernel.alignment.residual_ns.min)} – {fmtDur(s.kernel.alignment.residual_ns.max)}</dd></>}
                <dt>events</dt><dd>{fmtInt(s.kernel.stats?.events)}</dd>
                <dt>32-bit wraps</dt><dd>{s.kernel.stats?.wraps}</dd>
                <dt>unparsed lines</dt><dd>{s.kernel.stats?.unparsed}</dd>
                <dt>cycles/s</dt><dd>{s.kernel.header?.TRACE_CYCLES_PER_SEC}</dd>
                <dt>system</dt><dd>{s.kernel.header?.TRACE_SYSNAME}</dd>
              </dl>
            </Panel>
          )}
        </div>
      </div>
      {menu.node}
    </div>
  );
}
