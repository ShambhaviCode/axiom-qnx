import { useEffect, useMemo, useRef, useState } from "react";
import { PAGES, useWS } from "../hooks/useWorkspace";
import { downloadReport } from "../services/report";
import { NavIcon, Icon } from "./icons";

type Cmd = { group: string; label: string; hint?: string; run: () => void; icon?: React.ReactNode };

export function CommandPalette() {
  const ws = useWS();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const cmds = useMemo<Cmd[]>(() => {
    const out: Cmd[] = PAGES.map((p, i) => ({ group: "Navigate", label: p.label, hint: String(i + 1), run: () => ws.navigate(p.id), icon: <NavIcon id={p.id} /> }));
    ws.samples.forEach((s) => out.push({ group: "Load sample session", label: s.title, hint: s.subtitle, run: () => ws.loadSample(s.file) }));
    ws.sessions.forEach((e) => out.push({ group: "Switch session", label: e.ix.s.label, hint: e.ix.s.provenance.kind, run: () => ws.setActive(e.id) }));
    if (ws.active) {
      const a = ws.active;
      a.s.findings.forEach((f) => out.push({ group: "Findings", label: `${f.id} · ${f.title}`, hint: f.severity, run: () => (f.episodes.length ? ws.showFinding(f) : ws.navigate("intelligence")) }));
      out.push({ group: "Actions", label: "Export engineering report (.md)", run: () => downloadReport(a.s) });
      out.push({ group: "Actions", label: "Jump to first deadline miss", run: () => { const m = a.misses[0]; if (m) ws.focus({ t0: m.release, t1: m.end }, { page: "observatory", pad: 3 }); else ws.toast("This session has no deadline misses."); } });
      out.push({ group: "Actions", label: "Clear time selection", run: () => ws.setSelection(null) });
    }
    out.push({ group: "Actions", label: "Open session bundle from disk…", run: () => document.getElementById("axiom-file")?.click() });
    out.push({ group: "Actions", label: "Keyboard shortcuts", hint: "?", run: () => ws.setHelpOpen(true) });
    return out;
  }, [ws]);

  const filtered = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return cmds.filter((c) => terms.every((t) => (c.label + " " + c.group + " " + (c.hint ?? "")).toLowerCase().includes(t))).slice(0, 60);
  }, [q, cmds]);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => setSel(0), [q]);

  const close = () => ws.setPaletteOpen(false);
  const run = (c: Cmd) => { close(); c.run(); };

  let lastGroup = "";
  return (
    <div className="overlay" onMouseDown={close}>
      <div className="palette" role="dialog" aria-label="Command palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="row" style={{ paddingLeft: 18, borderBottom: "1px solid var(--line)" }}>
          <Icon name="search" size={15} />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a command, page, finding or sample…" style={{ borderBottom: 0 }}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(filtered.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter" && filtered[sel]) run(filtered[sel]);
            }} role="combobox" aria-expanded="true" aria-controls="palette-list" />
        </div>
        <div className="palette-list" id="palette-list" role="listbox">
          {filtered.length === 0 && <div className="empty">No matching command.</div>}
          {filtered.map((c, i) => {
            const head = c.group !== lastGroup ? <div className="palette-group overline" key={"g" + i}>{c.group}</div> : null;
            lastGroup = c.group;
            return (
              <div key={i}>
                {head}
                <div className="palette-item" role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={() => run(c)}>
                  <span style={{ width: 18, color: "var(--text-2)" }}>{c.icon}</span>
                  <span style={{ flex: 1 }}>{c.label}</span>
                  {c.hint && <span className="faint mono" style={{ fontSize: 11 }}>{c.hint}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ShortcutHelp() {
  const ws = useWS();
  const rows: [string, string][] = [
    ["⌘K / Ctrl K", "Command palette"], ["1 – 8", "Switch screen"], ["?", "This help"], ["Esc", "Close / clear selection"],
    ["Observatory · wheel", "Zoom at cursor"], ["Observatory · drag", "Pan"], ["Observatory · shift-drag", "Select a time range"],
    ["Observatory · + / −", "Zoom in / out"], ["Observatory · ← / →", "Pan"], ["Observatory · 0", "Fit whole capture"],
    ["Observatory · F", "Zoom to selection"], ["Observatory · [ / ]", "Previous / next deadline miss"],
    ["Observatory · , / .", "Previous / next finding episode"], ["Right-click", "Context menu on timeline items and rows"],
  ];
  return (
    <div className="overlay" onMouseDown={() => ws.setHelpOpen(false)}>
      <div className="palette" style={{ padding: 18 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <div className="row" style={{ marginBottom: 12 }}><Icon name="kbd" /><h3 style={{ margin: 0, fontSize: 15 }}>Keyboard shortcuts</h3><span className="spacer" /><button className="btn ghost sm" onClick={() => ws.setHelpOpen(false)}><Icon name="close" /></button></div>
        <table className="table"><tbody>{rows.map(([k, v]) => <tr key={k}><td><span className="kbd">{k}</span></td><td className="muted">{v}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}
