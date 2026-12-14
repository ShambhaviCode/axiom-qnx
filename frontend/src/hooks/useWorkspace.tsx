import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { indexSession, loadSessionFile, loadSessionUrl, type IntervalRow, type JobRow, type KSeg, type SessionIndex } from "../services/session";
import type { Finding } from "../types/session";

export type PageId = "command" | "observatory" | "scheduler" | "ipc" | "timing" | "trace" | "benchmark" | "intelligence";
export const PAGES: { id: PageId; n: string; label: string; short: string }[] = [
  { id: "command", n: "01", label: "Command Center", short: "Command" },
  { id: "observatory", n: "02", label: "Execution Observatory", short: "Observatory" },
  { id: "scheduler", n: "03", label: "Scheduler Lab", short: "Scheduler" },
  { id: "ipc", n: "04", label: "IPC Explorer", short: "IPC" },
  { id: "timing", n: "05", label: "Timing Laboratory", short: "Timing" },
  { id: "trace", n: "06", label: "Trace Explorer", short: "Trace" },
  { id: "benchmark", n: "07", label: "Benchmark Studio", short: "Benchmark" },
  { id: "intelligence", n: "08", label: "Engineering Intelligence", short: "Intelligence" },
];

export type Inspectable =
  | { kind: "job"; job: JobRow }
  | { kind: "interval"; iv: IntervalRow }
  | { kind: "kseg"; seg: KSeg }
  | { kind: "event"; row: number[] }
  | { kind: "kevent"; row: [number, number, string, string, string] };

export type Range = { t0: number; t1: number };
export type Highlight = { finding: Finding; index: number } | null;
export type Toast = { id: number; text: string; tone: "info" | "warn" | "error" };

type Entry = { id: string; ix: SessionIndex; origin: string };

type WS = {
  sessions: Entry[];
  active: SessionIndex | null;
  activeId: string | null;
  compareId: string | null;
  compare: SessionIndex | null;
  page: PageId;
  view: Range | null;
  selection: Range | null;
  inspected: Inspectable | null;
  highlight: Highlight;
  loading: string | null;
  toasts: Toast[];
  samples: { file: string; title: string; subtitle: string; kind: string }[];
  navigate: (p: PageId) => void;
  setActive: (id: string) => void;
  setCompare: (id: string | null) => void;
  loadSample: (file: string) => Promise<void>;
  loadFiles: (files: FileList | File[]) => Promise<void>;
  setView: (r: Range | null) => void;
  setSelection: (r: Range | null) => void;
  inspect: (i: Inspectable | null) => void;
  focus: (r: Range, opts?: { page?: PageId; pad?: number }) => void;
  showFinding: (f: Finding, index?: number) => void;
  clearHighlight: () => void;
  toast: (text: string, tone?: Toast["tone"]) => void;
  paletteOpen: boolean;
  setPaletteOpen: (b: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (b: boolean) => void;
};

const Ctx = createContext<WS | null>(null);

function pageFromHash(): PageId {
  const h = location.hash.replace(/^#\/?/, "").split("?")[0];
  return (PAGES.find((p) => p.id === h)?.id ?? "command") as PageId;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState<Entry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [page, setPage] = useState<PageId>(pageFromHash());
  const [view, setView] = useState<Range | null>(null);
  const [selection, setSelection] = useState<Range | null>(null);
  const [inspected, inspect] = useState<Inspectable | null>(null);
  const [highlight, setHighlight] = useState<Highlight>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [samples, setSamples] = useState<WS["samples"]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const tid = useRef(0);

  useEffect(() => {
    fetch("samples/index.json").then((r) => (r.ok ? r.json() : [])).then(setSamples).catch(() => setSamples([]));
    const onHash = () => setPage(pageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const toast = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = ++tid.current;
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 9000 : 4200);
  }, []);

  const navigate = useCallback((p: PageId) => {
    if (location.hash !== `#${p}`) location.hash = `#${p}`;
    setPage(p);
  }, []);

  const add = useCallback((ix: SessionIndex, origin: string) => {
    setSessions((ss) => [...ss.filter((e) => e.id !== ix.id), { id: ix.id, ix, origin }]);
    setActiveId(ix.id);
    setView(null);
    setSelection(null);
    inspect(null);
    setHighlight(null);
  }, []);

  const loadSample = useCallback(async (file: string) => {
    const existing = sessions.find((e) => e.id === `sample:${file}`);
    if (existing) { setActiveId(existing.id); return; }
    setLoading(file);
    try {
      const s = await loadSessionUrl(`samples/${file}`, (n) => setLoading(`${file} · ${(n / 1048576).toFixed(1)} MB`));
      add(indexSession(s, `sample:${file}`), "sample");
    } catch (e) {
      toast(String((e as Error).message), "error");
    } finally {
      setLoading(null);
    }
  }, [sessions, add, toast]);

  const loadFiles = useCallback(async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      setLoading(f.name);
      try {
        const s = await loadSessionFile(f);
        add(indexSession(s, `file:${f.name}:${f.size}`), f.name);
        toast(`Loaded ${f.name}`);
      } catch (e) {
        toast(String((e as Error).message), "error");
      } finally {
        setLoading(null);
      }
    }
  }, [add, toast]);

  const active = useMemo(() => sessions.find((e) => e.id === activeId)?.ix ?? null, [sessions, activeId]);
  const compare = useMemo(() => sessions.find((e) => e.id === compareId)?.ix ?? null, [sessions, compareId]);

  const focus = useCallback((r: Range, opts?: { page?: PageId; pad?: number }) => {
    const span = Math.max(r.t1 - r.t0, 20_000);
    const pad = opts?.pad ?? 0.6;
    setView({ t0: r.t0 - span * pad, t1: r.t1 + span * pad });
    setSelection({ t0: r.t0, t1: r.t1 });
    if (opts?.page) navigate(opts.page);
  }, [navigate]);

  const showFinding = useCallback((f: Finding, index = 0) => {
    setHighlight({ finding: f, index });
    const ep = f.episodes[index];
    if (ep) focus({ t0: ep.t0, t1: ep.t1 }, { page: "observatory", pad: 1.5 });
    else navigate("observatory");
  }, [focus, navigate]);

  const value: WS = {
    sessions, active, activeId, compareId, compare, page, view, selection, inspected, highlight, loading, toasts, samples,
    navigate, setActive: (id) => { setActiveId(id); setView(null); setSelection(null); inspect(null); setHighlight(null); },
    setCompare: setCompareId, loadSample, loadFiles, setView, setSelection, inspect, focus, showFinding,
    clearHighlight: () => setHighlight(null), toast, paletteOpen, setPaletteOpen, helpOpen, setHelpOpen,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWS(): WS {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWS outside provider");
  return c;
}
