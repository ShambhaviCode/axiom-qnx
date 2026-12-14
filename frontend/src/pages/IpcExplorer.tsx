import { useMemo, useState } from "react";
import { PageHeader, Panel, ProvenanceNotice, StatRow, STAT_HEAD, Empty, Swatch } from "../components/ui";
import { useWS } from "../hooks/useWorkspace";
import { fmtDur, fmtInt, fmtTime } from "../services/format";
import type { SessionIndex } from "../services/session";
import { Histogram } from "../visualizations/Charts";

type Sel = { kind: "node"; id: string } | { kind: "edge"; i: number } | null;

export function IpcExplorer({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const ipc = ix.s.ipc;
  const [sel, setSel] = useState<Sel>(null);
  const [filter, setFilter] = useState<"all" | "slow">("all");

  const msgs = useMemo(() => ipc.messages.map((m) => ({ msg: m[0]!, client: m[1]!, send: m[2]!, done: m[3]!, server: m[4], recv: m[5], reply: m[6] })), [ipc]);
  const rttSorted = useMemo(() => msgs.map((m) => m.done - m.send).sort((a, b) => a - b), [msgs]);
  const p99 = rttSorted[Math.floor(rttSorted.length * 0.99)] ?? 0;
  const shown = useMemo(() => (filter === "slow" ? msgs.filter((m) => m.done - m.send >= p99) : msgs).slice(0, 400), [msgs, filter, p99]);

  if (!ipc.nodes.length) return <div className="page"><PageHeader id="ipc" desc="QNX message-passing structure and latency." /><Empty title="No message passing observed in this session" /></div>;

  // Layout: clients left, channel centre, servers right.
  const W = 780, H = 250;
  const clients = ipc.nodes.filter((n) => n.kind === "thread" && n.role === "client");
  const servers = ipc.nodes.filter((n) => n.kind === "thread" && n.role === "server");
  const chans = ipc.nodes.filter((n) => n.kind === "channel");
  const pos = new Map<string, { x: number; y: number }>();
  const place = (arr: typeof clients, x: number) => arr.forEach((n, i) => pos.set(n.id, { x, y: (H / (arr.length + 1)) * (i + 1) }));
  place(clients, 76); place(chans, W / 2); place(servers, W - 76);
  const maxMsgs = Math.max(1, ...ipc.edges.map((e) => e.messages));

  const selEdge = sel?.kind === "edge" ? ipc.edges[sel.i] : null;
  const selNode = sel?.kind === "node" ? ipc.nodes.find((n) => n.id === sel.id) : null;
  const edgeValues = (e: typeof ipc.edges[number]) => {
    if (e.kind === "send") { const src = Number(e.from.slice(1)); return msgs.filter((m) => m.client === src).map((m) => m.done - m.send); }
    const src = Number(e.to.slice(1)); return msgs.filter((m) => m.server === src && m.recv !== null && m.reply !== null).map((m) => (m.reply as number) - (m.recv as number));
  };

  return (
    <div className="page">
      <PageHeader id="ipc" desc={<>Synchronous message passing as the probe observed it: every <span className="mono">MsgSend()</span> bracketed in the client, every receive and reply in the server, matched by message sequence. Mechanism: <span className="mono">{ipc.mechanism}</span>.</>} />
      <ProvenanceNotice s={ix.s} />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.25fr) minmax(0,1fr)", alignItems: "start" }}>
        <Panel title="Communication graph" meta="click a node or edge">
          <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="IPC graph">
            <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#91A0B2" /></marker></defs>
            {ipc.edges.map((e, i) => {
              const a = pos.get(e.from)!, b = pos.get(e.to)!;
              const st = e.kind === "send" ? e.rtt! : e.service!;
              const active = sel?.kind === "edge" && sel.i === i;
              const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
              return (
                <g key={i} style={{ cursor: "pointer" }} onClick={() => setSel({ kind: "edge", i })}>
                  <path d={`M${a.x + 64} ${a.y} C ${mx} ${a.y}, ${mx} ${b.y}, ${b.x - 64} ${b.y}`} fill="none" stroke={active ? "#00D9FF" : "rgba(145,160,178,0.55)"} strokeWidth={1 + 5 * (e.messages / maxMsgs)} markerEnd="url(#arr)" />
                  <path d={`M${a.x + 64} ${a.y} C ${mx} ${a.y}, ${mx} ${b.y}, ${b.x - 64} ${b.y}`} fill="none" stroke="transparent" strokeWidth={18} />
                  <rect x={mx - 84} y={my - 50} width={168} height={32} rx={2} fill="#0B1019" stroke="rgba(145,160,178,0.22)" />
                  <text x={mx} y={my - 37} textAnchor="middle" className="axis-t" style={{ fill: "#91A0B2" }}>{e.kind === "send" ? "round trip" : "service"} · {fmtInt(e.messages)} msgs</text>
                  <text x={mx} y={my - 24} textAnchor="middle" style={{ fill: "#F2F5FA", fontFamily: "var(--f-mono)", fontSize: 11 }}>p50 {fmtDur(st.median)} · p99 {fmtDur(st.p99)}</text>
                </g>
              );
            })}
            {ipc.nodes.map((n) => {
              const p = pos.get(n.id)!;
              const active = sel?.kind === "node" && sel.id === n.id;
              const color = n.src !== undefined ? ix.color(n.src) : "#A78BFA";
              return (
                <g key={n.id} transform={`translate(${p.x - 64} ${p.y - 22})`} style={{ cursor: "pointer" }} onClick={() => setSel({ kind: "node", id: n.id })}>
                  {n.kind === "channel"
                    ? <rect width={128} height={44} fill="#151E2A" stroke={active ? "#00D9FF" : "#A78BFA"} strokeDasharray="4 3" />
                    : <rect width={128} height={44} rx={3} fill="#151E2A" stroke={active ? "#00D9FF" : "rgba(145,160,178,0.35)"} />}
                  {n.kind !== "channel" && <rect width={3} height={44} fill={color} />}
                  <text x={12} y={18} style={{ fill: "#F2F5FA", fontSize: 12.5, fontFamily: "var(--f-ui)" }}>{n.label}</text>
                  <text x={12} y={33} className="axis-t">{n.kind === "channel" ? "channel" : `${n.role} · prio ${n.prio}`}</text>
                </g>
              );
            })}
          </svg>
          {ix.s.kernel.available && ipc.kernel.comm_event_counts && (
            <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
              <span className="overline">Kernel COMM events</span>
              {Object.entries(ipc.kernel.comm_event_counts as Record<string, number>).map(([k, v]) => <span key={k} className="badge plain">{k} {fmtInt(v)}</span>)}
            </div>
          )}
        </Panel>

        <Panel title={selEdge ? `${selEdge.kind === "send" ? "Round trip" : "Server service time"}` : selNode ? selNode.label : "Selection"} meta={selEdge ? `${fmtInt(selEdge.messages)} messages` : undefined}>
          {selEdge ? (
            <div className="stack">
              <Histogram series={[{ values: edgeValues(selEdge), color: "#00D9FF", label: "messages" }]} height={200} />
              <div style={{ overflowX: "auto" }}><table className="table" style={{ fontSize: 11.5 }}><thead>{STAT_HEAD}</thead><tbody>
                {selEdge.rtt && <StatRow label="round trip" st={selEdge.rtt} />}
                {selEdge.send_to_receive && <StatRow label="send → receive" st={selEdge.send_to_receive} />}
                {selEdge.service && <StatRow label="service" st={selEdge.service} />}
              </tbody></table></div>
            </div>
          ) : selNode ? (
            <dl className="kv">
              <dt>kind</dt><dd>{selNode.kind}</dd>
              {selNode.chid !== undefined && <><dt>chid</dt><dd>{selNode.chid}</dd></>}
              {selNode.prio !== undefined && <><dt>priority</dt><dd>{selNode.prio}</dd></>}
              {selNode.role && <><dt>role</dt><dd>{selNode.role}</dd></>}
              {(ipc.kernel.blocked as { src: number; blocked_ns: Record<string, number> }[] | undefined)?.filter((b) => `t${b.src}` === selNode.id)
                .flatMap((b) => Object.entries(b.blocked_ns).flatMap(([k, v]) => [<dt key={k + "t"}>{k}-blocked (kernel)</dt>, <dd key={k + "d"}>{fmtDur(v)}</dd>]))}
            </dl>
          ) : (
            <div className="muted">Select an edge for its latency distribution, or a node for its details. Edge width scales with message count.</div>
          )}
          <div className="hr" />
          <div style={{ overflowX: "auto" }}><table className="table" style={{ fontSize: 11.5 }}><thead>{STAT_HEAD}</thead><tbody>
            <StatRow label="all round trips" st={ix.s.timing.ipc.rtt} />
            <StatRow label="server service" st={ix.s.timing.ipc.service} />
            <StatRow label="rtt − service" st={ix.s.timing.ipc.overhead} />
          </tbody></table></div>
          <div className="faint" style={{ fontSize: 11.5, marginTop: 6 }}><span className="mono">rtt − service</span> is the round trip minus the time the server spent on the work: kernel message-passing overhead plus any queueing or preemption.</div>
        </Panel>
      </div>

      <div style={{ height: 14 }} />
      <Panel title="Message flow" meta={`${fmtInt(msgs.length)} messages · showing ${shown.length}`}
        actions={<div className="seg"><button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>all</button><button aria-pressed={filter === "slow"} onClick={() => setFilter("slow")}>slowest 1% (≥ {fmtDur(p99)})</button></div>} bodyClass="tight">
        <div style={{ maxHeight: 360, overflow: "auto" }}>
          <table className="table">
            <thead><tr><th className="num">msg</th><th>client</th><th>sent</th><th className="num">send → recv</th><th className="num">service</th><th className="num">recv → done</th><th className="num">round trip</th><th></th></tr></thead>
            <tbody>
              {shown.map((m) => {
                const rtt = m.done - m.send;
                return (
                  <tr key={m.msg} className="clickable" onClick={() => ws.focus({ t0: m.send, t1: m.done }, { page: "observatory", pad: 3 })}>
                    <td className="num">{m.msg}</td>
                    <td><span className="row" style={{ gap: 6 }}><Swatch color={ix.color(m.client)} />{ix.srcById.get(m.client)?.name}</span></td>
                    <td className="mono faint">{fmtTime(m.send)}</td>
                    <td className="num">{m.recv !== null ? fmtDur((m.recv as number) - m.send) : "—"}</td>
                    <td className="num">{m.reply !== null && m.recv !== null ? fmtDur((m.reply as number) - (m.recv as number)) : "—"}</td>
                    <td className="num">{m.reply !== null ? fmtDur(m.done - (m.reply as number)) : "—"}</td>
                    <td className={`num ${rtt >= p99 ? "c-amber" : ""}`}>{fmtDur(rtt)}</td>
                    <td className="faint">timeline ›</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
