import { useMemo, useState } from "react";
import { Icon } from "../components/icons";
import { KindBadge, PageHeader, Panel, ProvenanceNotice, SevBadge } from "../components/ui";
import { useWS } from "../hooks/useWorkspace";
import { fmtTime, fmtValue } from "../services/format";
import { downloadReport } from "../services/report";
import type { SessionIndex } from "../services/session";
import type { Finding } from "../types/session";

const STATUS_CLS: Record<string, string> = { contradicted: "ok", supported: "crit", "not excluded": "warn" };

export function Intelligence({ ix }: { ix: SessionIndex }) {
  const s = ix.s;
  const [sev, setSev] = useState<Set<string>>(new Set(["critical", "warning", "info"]));
  const [kind, setKind] = useState<"all" | "observation" | "hypothesis">("all");
  const list = useMemo(() => s.findings.filter((f) => sev.has(f.severity) && (kind === "all" || f.kind === kind)), [s, sev, kind]);
  const [selId, setSelId] = useState<string | null>(list[0]?.id ?? null);
  const f = s.findings.find((x) => x.id === selId) ?? list[0];

  return (
    <div className="page">
      <PageHeader id="intelligence" title="Engineering Intelligence"
        desc={<>Diagnostics run on the host after capture, never in the timing path. Each finding is an <b>observation</b> (measured fact) or a <b>hypothesis</b> (an explanation with a stated confidence and the alternatives it ruled in or out). Every number links back to source records.</>}
        actions={<button className="btn" onClick={() => downloadReport(s)}><Icon name="download" /> Export report</button>} />
      <ProvenanceNotice s={s} />

      {s.ai_briefing?.accepted && (
        <section className="panel" style={{ padding: "16px 18px", marginBottom: 14, borderColor: "rgba(167,139,250,0.45)" }}>
          <div className="row wrap" style={{ marginBottom: 8, gap: 8 }}>
            <span className="badge hyp">AI briefing</span>
            <span className="badge ok">{s.ai_briefing.numbers_checked} numbers traced · {s.ai_briefing.untraceable.length} untraceable</span>
            <span className="badge plain">{s.ai_briefing.cited.length} findings cited</span>
            <span className="spacer" />
            <span className="faint" style={{ fontSize: 11.5 }}>{s.ai_briefing.author}</span>
          </div>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.65, color: "#D5DDE8" }}>
            {s.ai_briefing.text.split(/(\[F-\d{3}(?:,\s*F-\d{3})*\])/g).map((part, i) =>
              /^\[F-\d{3}/.test(part)
                ? <span key={i}>{part.slice(1, -1).split(/,\s*/).map((id) => (
                    <button key={id} className="chip mono" style={{ height: 20, fontSize: 10.5, margin: "0 2px", verticalAlign: "1px" }} onClick={() => setSelId(id)} title={s.findings.find((x) => x.id === id)?.title}>{id}</button>
                  ))}</span>
                : <span key={i}>{part}</span>)}
          </p>
          <div className="faint" style={{ fontSize: 11.5, marginTop: 10 }}>
            Guard: {s.ai_briefing.guard}. A briefing that cites any number not present in the evidence is rejected and never shown. The findings below stay authoritative.
          </div>
        </section>
      )}

      <div className="panel flat" style={{ padding: "14px 18px", marginBottom: 14 }}>
        <div className="overline" style={{ marginBottom: 6 }}>Engine summary (deterministic, generated from findings only)</div>
        <div className="serif" style={{ fontSize: 22, lineHeight: 1.3, color: "var(--text)" }}>
          {briefing(s.findings)}
        </div>
        {!s.ai_briefing && <div className="faint" style={{ fontSize: 11.5, marginTop: 8 }}>No AI briefing in this session. Add one with <span className="mono">axiom narrate session.json --embed</span>; every number it writes is checked against the evidence.</div>}
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(300px, 400px) minmax(0, 1fr)", alignItems: "start" }}>
        <section className="panel">
          <div className="panel-h" style={{ flexWrap: "wrap" }}>
            <div className="row" style={{ gap: 6 }}>
              {["critical", "warning", "info"].map((x) => (
                <button key={x} className="chip" aria-pressed={sev.has(x)} onClick={() => setSev((v) => { const n = new Set(v); n.has(x) ? n.delete(x) : n.add(x); return n; })}>
                  <span className="sw" style={{ background: x === "critical" ? "var(--red)" : x === "warning" ? "var(--amber)" : "var(--cyan)" }} />{x} {s.findings.filter((q) => q.severity === x).length}
                </button>
              ))}
            </div>
            <div className="seg">{(["all", "observation", "hypothesis"] as const).map((k) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{k}</button>)}</div>
          </div>
          <div role="listbox" aria-label="Findings">
            {list.map((x) => (
              <button key={x.id} role="option" aria-selected={x.id === f?.id} onClick={() => setSelId(x.id)} className="finding-row">
                <span className="mono faint" style={{ fontSize: 11 }}>{x.id}</span>
                <span style={{ flex: 1, textAlign: "left" }}>
                  <span style={{ display: "block", fontWeight: 500 }}>{x.title}</span>
                  <span className="row" style={{ gap: 6, marginTop: 5 }}><SevBadge sev={x.severity} /><KindBadge kind={x.kind} />{x.confidence && <span className="mono faint" style={{ fontSize: 11 }}>conf {x.confidence.score.toFixed(2)}</span>}</span>
                </span>
              </button>
            ))}
            {!list.length && <div className="empty">No findings match the filters.</div>}
          </div>
        </section>

        {f ? <FindingDetail f={f} ix={ix} /> : <Panel><div className="empty">No findings.</div></Panel>}
      </div>
    </div>
  );

  function briefing(fs: Finding[]) {
    const crit = fs.filter((x) => x.severity === "critical");
    const hyp = fs.find((x) => x.kind === "hypothesis" && x.severity === "critical");
    const miss = fs.find((x) => x.category === "deadline" && x.severity !== "info");
    if (!crit.length && !fs.some((x) => x.severity === "warning")) return "No critical or warning findings. The workload met its deadlines in this run, and the trace verified intact.";
    const parts: string[] = [];
    if (miss) parts.push(`${miss.title}.`);
    if (hyp) parts.push(`The leading explanation (${hyp.id}, confidence ${hyp.confidence?.label}) is ${hyp.title.toLowerCase().replace(/^priority inversion:/, "priority inversion:")}.`);
    if (!parts.length) parts.push(`${crit.length} critical and ${fs.filter((x) => x.severity === "warning").length} warning findings need review.`);
    return parts.join(" ");
  }
}

function FindingDetail({ f, ix }: { f: Finding; ix: SessionIndex }) {
  const ws = useWS();
  const goRef = (t0: number, t1: number) => ws.focus({ t0, t1 }, { page: "observatory", pad: 1.5 });
  return (
    <section className="panel">
      <div className="panel-b stack" style={{ gap: 14 }}>
        <div className="row wrap"><span className="mono faint">{f.id}</span><SevBadge sev={f.severity} /><KindBadge kind={f.kind} /><span className="badge plain">{f.category}</span><span className="badge plain">basis · {f.basis}</span></div>
        <h2 style={{ margin: 0, fontFamily: "var(--f-display)", fontWeight: 700, fontSize: 26, letterSpacing: "-0.02em" }}>{f.title}</h2>
        <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: "#D5DDE8" }}>{f.statement}</p>

        {f.confidence && (
          <div className="panel flat" style={{ padding: 14 }}>
            <div className="row"><div className="overline">Confidence</div><span className="spacer" /><span className="mono">{f.confidence.score.toFixed(2)} · {f.confidence.label}</span></div>
            <div className="meter" style={{ margin: "8px 0 10px", height: 8 }}><i style={{ width: `${f.confidence.score * 100}%`, background: "linear-gradient(90deg, #A78BFA, #00D9FF)" }} /></div>
            <ul style={{ margin: 0, paddingLeft: 18, color: "var(--text-2)" }}>{f.confidence.components.map((c, i) => <li key={i} style={{ marginBottom: 3 }}>{c}</li>)}</ul>
          </div>
        )}

        {f.evidence.length > 0 && (
          <div>
            <div className="overline" style={{ marginBottom: 6 }}>Evidence</div>
            <table className="table">
              <tbody>
                {f.evidence.map((e, i) => (
                  <tr key={i}>
                    <td className="muted">{e.label}</td>
                    <td className="num">{fmtValue(e.value, e.unit)}</td>
                    <td style={{ width: 1 }}>{e.ref && <button className="btn sm" onClick={() => goRef(e.ref!.t0, e.ref!.t1)} title={`src ${e.ref.src} seq ${e.ref.seq}${e.ref.seq_end !== undefined ? "…" + e.ref.seq_end : ""}`}><Icon name="link" /> src {e.ref.src} · seq {e.ref.seq}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {f.alternatives.length > 0 && (
          <div>
            <div className="overline" style={{ marginBottom: 6 }}>Alternative explanations considered</div>
            <div className="stack" style={{ gap: 6 }}>
              {f.alternatives.map((a, i) => (
                <div key={i} className="row" style={{ alignItems: "flex-start", gap: 10, padding: "8px 10px", border: "1px solid var(--line)", borderRadius: 4 }}>
                  <span className={`badge ${STATUS_CLS[a.status] ?? "plain"}`} style={{ minWidth: 104, justifyContent: "center" }}>{a.status}</span>
                  <div><div>{a.text}</div><div className="faint" style={{ fontSize: 12 }}>{a.reason}</div></div>
                </div>
              ))}
            </div>
          </div>
        )}

        {f.suggestions.length > 0 && (
          <div>
            <div className="overline" style={{ marginBottom: 6 }}>Suggested investigation</div>
            <ol style={{ margin: 0, paddingLeft: 18 }}>{f.suggestions.map((x, i) => <li key={i} style={{ marginBottom: 5 }}>{x}</li>)}</ol>
          </div>
        )}

        {f.episodes.length > 0 && (
          <div>
            <div className="row" style={{ marginBottom: 6 }}>
              <div className="overline">Supporting episodes · {f.episodes.length}</div><span className="spacer" />
              <button className="btn sm primary" onClick={() => ws.showFinding(f, 0)}>Step through on timeline <Icon name="chev" /></button>
            </div>
            <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid var(--line)", borderRadius: 4 }}>
              <table className="table mono" style={{ fontSize: 11.5 }}>
                <tbody>{f.episodes.slice(0, 200).map((e, i) => (
                  <tr key={i} className="clickable" onClick={() => ws.showFinding(f, i)}>
                    <td className="faint">#{i + 1}</td><td>{fmtTime(e.t0)}</td><td>{ix.srcById.get(e.src)?.name}</td><td>seq {e.seq}</td><td>{e.label}</td><td className="faint">›</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        )}
        {f.kind === "hypothesis" && <div className="faint" style={{ fontSize: 11.5 }}>A hypothesis is the best-supported explanation of the observations, not a proof. Its confidence comes from the listed components; any evidence that is missing lowers it rather than being assumed.</div>}
      </div>
    </section>
  );
}
