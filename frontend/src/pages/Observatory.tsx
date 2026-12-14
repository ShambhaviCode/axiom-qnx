import { useMemo, useState } from "react";
import { Inspector } from "../components/Inspector";
import { Icon } from "../components/icons";
import { PageHeader, ProvenanceNotice, useSplitter } from "../components/ui";
import { useWS } from "../hooks/useWorkspace";
import { fmtDur } from "../services/format";
import { LOAD_COLOR, STATE_COLORS, type SessionIndex } from "../services/session";
import { Legend } from "../visualizations/Charts";
import { Overview, Timeline, type Layers } from "../visualizations/Timeline";

export function Observatory({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const [visible, setVisible] = useState<Set<number>>(() => new Set(ix.sources.map((s) => s.src)));
  const [layers, setLayers] = useState<Layers>({ jobs: true, locks: true, ipc: true, kernel: true, releases: true });
  const [scope, setScope] = useState<"probe" | "all">("probe");
  const split = useSplitter(330, 260, 560);
  const hl = ws.highlight;
  const view = ws.view;
  const span = view ? view.t1 - view.t0 : ix.duration;

  const toggleSrc = (src: number) => setVisible((v) => { const n = new Set(v); n.has(src) ? n.delete(src) : n.add(src); return n; });
  const toggle = (k: keyof Layers) => setLayers((l) => ({ ...l, [k]: !l[k] }));
  const zoom = (f: number) => {
    const v = view ?? { t0: 0, t1: ix.duration };
    const c = (v.t0 + v.t1) / 2, h = ((v.t1 - v.t0) * f) / 2;
    ws.setView({ t0: c - h, t1: c + h });
  };
  const nextMiss = () => {
    const mid = view ? (view.t0 + view.t1) / 2 : -1;
    const m = ix.misses.find((x) => x.release > mid + 1) ?? ix.misses[0];
    if (!m) return ws.toast("No deadline misses in this session.");
    ws.focus({ t0: m.release, t1: m.end }, { pad: 4 });
    ws.inspect({ kind: "job", job: m });
  };

  const legend = useMemo(() => {
    const items = [
      { color: "#00D9FF", label: "job execution (start → end)" },
      { color: "#FF5268", label: "deadline miss" },
      { color: "#FFB547", label: "lock wait" },
      { color: "#A78BFA", label: "lock held" },
      { color: LOAD_COLOR, label: "CPU load burst" },
    ];
    if (ix.s.kernel.available) items.push({ color: STATE_COLORS.RUNNING, label: "kernel RUNNING" }, { color: STATE_COLORS.READY, label: "READY (preempted)" }, { color: STATE_COLORS.MUTEX, label: "MUTEX-blocked" }, { color: STATE_COLORS.REPLY, label: "SEND/REPLY-blocked" });
    return items;
  }, [ix]);

  return (
    <div className="page" style={{ maxWidth: "none" }}>
      <PageHeader id="observatory"
        desc={<>One synchronized timeline of what every instrumented thread did{ix.s.kernel.available ? ", aligned with kernel thread states" : ""}. Wheel to zoom, drag to pan, shift-drag to measure. Click anything to inspect it.</>}
        actions={<>
          <button className="btn" onClick={() => zoom(0.5)} aria-label="Zoom in"><Icon name="zoomin" /></button>
          <button className="btn" onClick={() => zoom(2)} aria-label="Zoom out"><Icon name="zoomout" /></button>
          <button className="btn" onClick={() => ws.setView(null)}><Icon name="fit" /> Fit</button>
          <button className="btn" onClick={nextMiss} disabled={!ix.misses.length}>Next miss <span className="kbd">]</span></button>
        </>} />
      <ProvenanceNotice s={ix.s} />

      {hl && (
        <div className="notice synth" style={{ marginBottom: 12, alignItems: "center" }}>
          <span className="badge hyp">{hl.finding.id}</span>
          <div style={{ flex: 1 }}><b>{hl.finding.title}</b> <span className="muted">· episode {hl.index + 1} of {hl.finding.episodes.length} · {hl.finding.episodes[hl.index]?.label}</span></div>
          <button className="btn sm" onClick={() => ws.showFinding(hl.finding, (hl.index - 1 + hl.finding.episodes.length) % hl.finding.episodes.length)}>Prev <span className="kbd">,</span></button>
          <button className="btn sm" onClick={() => ws.showFinding(hl.finding, (hl.index + 1) % hl.finding.episodes.length)}>Next <span className="kbd">.</span></button>
          <button className="btn sm ghost" onClick={() => ws.navigate("intelligence")}>Evidence</button>
          <button className="btn sm ghost" aria-label="Clear highlight" onClick={ws.clearHighlight}><Icon name="close" /></button>
        </div>
      )}

      <div className="row wrap" style={{ marginBottom: 12, gap: 6 }}>
        <span className="overline" style={{ marginRight: 4 }}>Threads</span>
        {ix.sources.map((s) => (
          <button key={s.src} className="chip" aria-pressed={visible.has(s.src)} onClick={() => toggleSrc(s.src)}>
            <span className="sw" style={{ background: ix.color(s.src) }} />{s.name}
          </button>
        ))}
        <span style={{ width: 16 }} />
        <span className="overline" style={{ marginRight: 4 }}>Layers</span>
        {(["jobs", "releases", "locks", "ipc"] as const).map((k) => <button key={k} className="chip" aria-pressed={layers[k]} onClick={() => toggle(k)}>{k}</button>)}
        {ix.s.kernel.available && (
          <>
            <button className="chip" aria-pressed={layers.kernel} onClick={() => toggle("kernel")}>kernel</button>
            <div className="seg" style={{ marginLeft: 4 }}>
              <button aria-pressed={scope === "probe"} onClick={() => setScope("probe")}>workload threads</button>
              <button aria-pressed={scope === "all"} onClick={() => setScope("all")}>+ system</button>
            </div>
          </>
        )}
      </div>

      <div className="split" style={{ gridTemplateColumns: `minmax(0,1fr) 7px ${split.width}px` }}>
        <section className="panel" style={{ overflow: "hidden" }}>
          <div style={{ padding: "10px 12px 6px", borderBottom: "1px solid var(--line)" }}>
            <div className="row" style={{ marginBottom: 6 }}>
              <span className="overline">Overview</span><span className="spacer" />
              <span className="mono faint" style={{ fontSize: 11 }}>window {fmtDur(span, 2)} · {ix.misses.length} misses (red ticks)</span>
            </div>
            <Overview ix={ix} />
          </div>
          <Timeline ix={ix} visibleSrc={visible} kernelScope={scope} layers={layers} />
          <div style={{ padding: "10px 14px", borderTop: "1px solid var(--line)" }}><Legend items={legend} /></div>
        </section>
        {split.handle}
        <aside className="panel" style={{ alignSelf: "start", position: "sticky", top: 0 }}>
          <Inspector ix={ix} />
        </aside>
      </div>
    </div>
  );
}
