import { useEffect } from "react";
import { WorkspaceProvider, useWS } from "./hooks/useWorkspace";
import { Shell } from "./layouts/Shell";
import { BenchmarkStudio } from "./pages/BenchmarkStudio";
import { CommandCenter } from "./pages/CommandCenter";
import { Intelligence } from "./pages/Intelligence";
import { IpcExplorer } from "./pages/IpcExplorer";
import { Landing } from "./pages/Landing";
import { Observatory } from "./pages/Observatory";
import { SchedulerLab } from "./pages/SchedulerLab";
import { TimingLab } from "./pages/TimingLab";
import { TraceExplorer } from "./pages/TraceExplorer";

function Router() {
  const ws = useWS();
  const ix = ws.active;
  useEffect(() => { document.getElementById("main")?.scrollTo({ top: 0 }); }, [ws.page]);
  // Deep link: ?sample=<file> loads a bundled sample (local dev and demos).
  useEffect(() => {
    let m: string | null = null;
    try { m = new URLSearchParams(location.search).get("sample"); } catch { m = null; }
    if (m) ws.loadSample(m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!ix) return ws.page === "benchmark" ? <BenchmarkStudio ix={null} /> : <Landing />;
  switch (ws.page) {
    case "observatory": return <Observatory key={ix.id} ix={ix} />;
    case "scheduler": return <SchedulerLab ix={ix} />;
    case "ipc": return <IpcExplorer ix={ix} />;
    case "timing": return <TimingLab ix={ix} />;
    case "trace": return <TraceExplorer ix={ix} />;
    case "benchmark": return <BenchmarkStudio ix={ix} />;
    case "intelligence": return <Intelligence ix={ix} />;
    default: return <CommandCenter ix={ix} />;
  }
}

export function App() {
  return (
    <WorkspaceProvider>
      <Shell><Router /></Shell>
    </WorkspaceProvider>
  );
}
