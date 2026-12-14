import { Icon, Wordmark } from "../components/icons";
import { useWS } from "../hooks/useWorkspace";

/** Shown when no session is loaded. */
export function Landing() {
  const ws = useWS();
  const measured = ws.samples.filter((s) => s.kind !== "synthetic");
  const synthetic = ws.samples.filter((s) => s.kind === "synthetic");
  return (
    <div className="landing">
      <div className="landing-grid" aria-hidden />
      <div className="page" style={{ position: "relative", paddingTop: 64 }}>
        <div className="overline" style={{ color: "var(--cyan)" }}>Deterministic Systems Engineering Platform · QNX OS 8.0</div>
        <div style={{ margin: "26px 0 8px" }}><Wordmark height={54} /></div>
        <h1 className="display hero">Engineer<br />the instant.</h1>
        <p className="lede">
          AXIOM records what a real-time workload actually did on QNX: every release, lock, message and thread state on one verified
          clock. It then explains <span className="serif" style={{ fontSize: "1.18em", color: "var(--text)" }}>why</span> deadlines slipped, citing evidence you can check.
        </p>

        <div className="pipeline">
          {[
            ["CAPTURE", "axiom-probe on the target: per-thread lock-free rings, ClockCycles() timestamps, CRC-framed AXT trace"],
            ["KERNEL", "tracelogger on the instrumented procnto; SYNC anchors put kernel and probe on one timeline"],
            ["ANALYSE", "host engine: integrity, timing statistics, scheduler and IPC analysis"],
            ["EXPLAIN", "evidence-linked findings, with observations kept separate from hypotheses"],
          ].map(([k, v], i) => (
            <div key={k} className="pipe-step">
              <div className="mono faint" style={{ fontSize: 10.5 }}>0{i + 1}</div>
              <div className="pipe-k">{k}</div>
              <div className="muted" style={{ fontSize: 12.5 }}>{v}</div>
            </div>
          ))}
        </div>

        <div className="grid cols-2" style={{ marginTop: 34, alignItems: "start" }}>
          <section>
            <div className="overline" style={{ marginBottom: 10 }}>Open a sample session</div>
            <div className="stack" style={{ gap: 8 }}>
              {measured.map((s) => <SampleCard key={s.file} {...s} />)}
              {synthetic.length > 0 && <div className="overline" style={{ margin: "10px 0 0" }}>Synthetic: kernel-lane fixtures</div>}
              {synthetic.map((s) => <SampleCard key={s.file} {...s} />)}
              {ws.samples.length === 0 && <div className="notice">No bundled samples found. Open a session bundle from disk.</div>}
            </div>
          </section>
          <section className="panel" style={{ padding: 20 }}>
            <div className="overline">Your capture</div>
            <h3 style={{ margin: "8px 0 10px", fontFamily: "var(--f-display)", fontSize: 22 }}>From target to insight</h3>
            <pre className="code">{`# on the QNX 8.0 target (root)
./axiom-capture.sh inversion 10 /tmp/axiom
cat /dev/axiom          # live, while it runs

# on the host
axiom analyze inversion.axt \\
      --kernel inversion.kev.txt \\
      -o inversion.session.json`}</pre>
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn primary" onClick={() => document.getElementById("axiom-file")?.click()}><Icon name="upload" /> Open session bundle</button>
              <span className="faint" style={{ fontSize: 12 }}>or drop a <span className="mono">.json</span> anywhere</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function SampleCard({ file, title, subtitle, kind }: { file: string; title: string; subtitle: string; kind: string }) {
  const ws = useWS();
  return (
    <button className="sample" onClick={() => ws.loadSample(file)} disabled={ws.loading === file}>
      <span className={`badge ${kind === "synthetic" ? "hyp" : "warn"}`} style={{ width: 92, justifyContent: "center" }}>{kind === "synthetic" ? "synthetic" : "measured"}</span>
      <span style={{ flex: 1, textAlign: "left" }}>
        <span style={{ display: "block", fontWeight: 600 }}>{title}</span>
        <span className="faint" style={{ fontSize: 12 }}>{subtitle}</span>
      </span>
      <Icon name="chev" />
    </button>
  );
}
