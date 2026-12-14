import { useEffect, useState, type ReactNode } from "react";
import { CommandPalette, ShortcutHelp } from "../components/CommandPalette";
import { ExportDialog } from "../components/ExportDialog";
import { Icon, Logo, NavIcon } from "../components/icons";
import { ProvenanceBadge, Toasts } from "../components/ui";
import { PAGES, useWS } from "../hooks/useWorkspace";
import { fmtDur, fmtTime } from "../services/format";

const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘ " : "Ctrl ";

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

export function Shell({ children }: { children: ReactNode }) {
  const ws = useWS();
  const [drop, setDrop] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ws.setPaletteOpen(!ws.paletteOpen); return; }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "?") { ws.setHelpOpen(true); return; }
      if (e.key === "Escape") { ws.setPaletteOpen(false); ws.setHelpOpen(false); return; }
      const n = Number(e.key);
      if (n >= 1 && n <= 8) ws.navigate(PAGES[n - 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ws]);

  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setDrop(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDrop(false); };
    const dropH = (e: DragEvent) => { e.preventDefault(); setDrop(false); if (e.dataTransfer?.files.length) ws.loadFiles(e.dataTransfer.files); };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", dropH);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", dropH); };
  }, [ws]);

  const a = ws.active;
  return (
    <div className={`shell ${drop ? "drop-active" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <Logo size={28} />
          <div>
            <div className="brand-name">AXIOM</div>
            <div className="brand-sub">ENGINEER THE INSTANT</div>
          </div>
        </div>
        <nav className="nav" aria-label="Screens">
          {PAGES.map((p, i) => (
            <button key={p.id} className="nav-item" aria-current={ws.page === p.id ? "page" : undefined} onClick={() => ws.navigate(p.id)}>
              <span className="nav-n">{p.n}</span>
              <NavIcon id={p.id} />
              <span>{p.short}</span>
              <span className="nav-key">{i + 1}</span>
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <div className="overline">Sessions</div>
          {ws.sessions.length === 0 && <div className="faint" style={{ fontSize: 12 }}>None loaded</div>}
          {ws.sessions.map((e) => (
            <button key={e.id} className="nav-item" style={{ gridTemplateColumns: "10px 1fr", height: "auto", padding: "6px 8px" }}
              aria-current={e.id === ws.activeId ? "page" : undefined} onClick={() => ws.setActive(e.id)} title={e.ix.s.provenance.label}>
              <span style={{ width: 6, height: 6, borderRadius: 3, background: e.ix.s.provenance.kind === "synthetic" ? "var(--violet)" : e.ix.s.provenance.kind === "measured-qnx" ? "var(--green)" : "var(--amber)" }} />
              <span style={{ fontSize: 12, lineHeight: 1.3 }}>{e.ix.s.label}</span>
            </button>
          ))}
          <button className="btn sm" onClick={() => document.getElementById("axiom-file")?.click()}><Icon name="upload" /> Open bundle…</button>
          <input id="axiom-file" type="file" accept=".json,application/json" multiple hidden onChange={(e) => { if (e.target.files) ws.loadFiles(e.target.files); e.target.value = ""; }} />
        </div>
      </aside>

      <header className="topbar">
        {a ? (
          <>
            <div style={{ minWidth: 0 }}>
              <div className="overline" style={{ fontSize: 9.5 }}>Active session</div>
              <div style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.s.label}</div>
            </div>
            <ProvenanceBadge s={a.s} />
            <span className="badge plain" title="Capture state: AXIOM analyses recorded sessions; there is no live target link in this build">Recorded · offline</span>
            {a.s.kernel.available && <span className={`badge ${a.s.kernel.alignment.status === "aligned" ? "info" : "warn"}`}>kernel {a.s.kernel.alignment.status}</span>}
          </>
        ) : (
          <span className="muted">No session loaded</span>
        )}
        <span className="spacer" />
        {a && ws.selection && (
          <span className="mono" style={{ fontSize: 12, color: "var(--text-2)" }} title="Current time selection">
            <span className="c-cyan">Δ {fmtDur(ws.selection.t1 - ws.selection.t0, 2)}</span>&nbsp; {fmtTime(ws.selection.t0)}
          </span>
        )}
        {ws.loading && <span className="badge info">loading {ws.loading}</span>}
        <button className="btn" onClick={() => ws.setPaletteOpen(true)} aria-label="Open command palette">
          <Icon name="search" /> <span className="muted">Command</span> <span className="kbd" style={{ fontFamily: "var(--f-ui)" }}>{MOD}K</span>
        </button>
      </header>

      <main className="main" id="main">{children}</main>
      {ws.paletteOpen && <CommandPalette />}
      {ws.helpOpen && <ShortcutHelp />}
      <ExportDialog />
      <Toasts />
    </div>
  );
}
