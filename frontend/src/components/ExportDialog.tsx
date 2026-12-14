import { useEffect, useState } from "react";
import { copyText, saveFile, type ExportRequest } from "../services/session";
import { fmtBytes } from "../services/format";
import { Icon } from "./icons";

/** Every export goes through here: Copy always works where clipboard writes are
 *  allowed; Download works when AXIOM runs locally (hosted sandboxes block it). */
export function ExportDialog() {
  const [req, setReq] = useState<ExportRequest | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => { setReq((e as CustomEvent<ExportRequest>).detail); setStatus(null); };
    window.addEventListener("axiom-export", on);
    return () => window.removeEventListener("axiom-export", on);
  }, []);
  useEffect(() => {
    if (!req) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setReq(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [req]);
  if (!req) return null;
  const bytes = new Blob([req.text]).size;
  const preview = req.text.length > 6000 ? req.text.slice(0, 6000) + "\n… (preview truncated; Copy and Download include everything)" : req.text;
  return (
    <div className="overlay" onMouseDown={() => setReq(null)}>
      <div className="palette" style={{ width: "min(760px, 94vw)", padding: 18 }} role="dialog" aria-label={`Export ${req.name}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 10 }}>
          <Icon name="download" />
          <h3 style={{ margin: 0, fontSize: 15 }} className="mono">{req.name}</h3>
          <span className="faint mono" style={{ fontSize: 11.5 }}>{fmtBytes(bytes)}</span>
          <span className="spacer" />
          <button className="btn ghost sm" aria-label="Close" onClick={() => setReq(null)}><Icon name="close" /></button>
        </div>
        <textarea readOnly value={preview} className="code" style={{ width: "100%", height: 300, resize: "vertical" }} aria-label="Export preview" />
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" onClick={() => copyText(req.text).then((ok) => setStatus(ok ? `Copied ${fmtBytes(bytes)} to the clipboard.` : "The browser blocked clipboard access. Select the preview text and copy it manually."))}>
            <Icon name="copy" /> Copy all
          </button>
          <button className="btn" onClick={() => { saveFile(req); setStatus("Download started. If nothing arrives, this view blocks downloads, so use Copy all instead."); }}>
            <Icon name="download" /> Download
          </button>
          <span className="muted" style={{ fontSize: 12.5 }}>{status}</span>
        </div>
      </div>
    </div>
  );
}
