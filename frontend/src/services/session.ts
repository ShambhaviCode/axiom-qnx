// Session loading and derived, render-ready indices.
import type { Session, Source, Stats } from "../types/session";

export const EVENT_NAMES: Record<number, string> = {
  1: "JOB_START", 2: "JOB_END", 3: "LOCK_REQ", 4: "LOCK_ACQ", 5: "LOCK_REL",
  6: "IPC_SEND", 7: "IPC_DONE", 8: "IPC_RECV", 9: "IPC_REPLY",
  10: "HOG_START", 11: "HOG_END", 12: "SYNC", 13: "DROP",
};
/** arg0 meaning per event type, so the UI never guesses. */
export const ARG0_MEANING: Record<number, [string, "ns" | "abs" | "raw"]> = {
  1: ["intended release", "abs"], 2: ["absolute deadline", "abs"], 3: ["—", "raw"], 4: ["wait", "ns"],
  5: ["hold", "ns"], 6: ["channel id", "raw"], 7: ["round trip", "ns"], 8: ["channel id", "raw"],
  9: ["service", "ns"], 10: ["—", "raw"], 11: ["burst", "ns"], 12: ["anchor time", "abs"], 13: ["events lost", "raw"],
};
export const ARG1_MEANING: Record<number, string> = {
  1: "job", 2: "job", 3: "lock", 4: "lock", 5: "lock", 6: "msg", 7: "msg", 8: "msg", 9: "msg",
  10: "burst", 11: "burst", 12: "anchor", 13: "victim src",
};

// Identity colours for threads. Semantic colours (red/amber/green) are
// reserved for state and never used to identify a thread.
const IDENTITY = ["#00D9FF", "#A78BFA", "#7DD3FC", "#5EEAD4", "#C4B5FD", "#93C5FD", "#67E8F9", "#D8B4FE"];
export const LOAD_COLOR = "#64748B";

export const STATE_COLORS: Record<string, string> = {
  RUNNING: "#00D9FF", READY: "#FFB547", MUTEX: "#A78BFA", SEND: "#7C8DB5", REPLY: "#5C6F99",
  RECEIVE: "#2F3D57", NANOSLEEP: "#1B2534", SEM: "#8B7FD6", CONDVAR: "#6E62B8", JOIN: "#475569",
  INTERRUPT: "#F472B6", STOPPED: "#334155", DEAD: "#0F172A",
};

export type JobRow = { job: number; release: number; start: number; end: number; deadline: number; miss: boolean; seq0: number; seq1: number; src: number };
export type IntervalRow = { kind: string; src: number; t0: number; t1: number; key: number; seq0: number; seq1: number };
export type KSeg = { thr: number; state: string; t0: number; t1: number; cpu: number };

export type SessionIndex = {
  s: Session;
  id: string;
  sources: Source[];
  srcById: Map<number, Source>;
  color: (src: number) => string;
  jobs: Map<number, JobRow[]>;
  intervals: IntervalRow[];
  intervalsBySrc: Map<number, IntervalRow[]>;
  misses: JobRow[];
  ksegsByThread: Map<number, KSeg[]>;
  kthreads: NonNullable<Session["kernel"]["threads"]>;
  duration: number;
};

export function indexSession(s: Session, id: string): SessionIndex {
  const sources = (s.sources || []).filter((x) => x.role !== "collector");
  const srcById = new Map<number, Source>();
  (s.sources || []).forEach((x) => srcById.set(x.src, x));
  const order = [...sources].sort((a, b) => b.prio - a.prio);
  const colors = new Map<number, string>();
  let k = 0;
  order.forEach((x) => colors.set(x.src, x.role === "load" ? LOAD_COLOR : IDENTITY[k++ % IDENTITY.length]));

  const jobs = new Map<number, JobRow[]>();
  const misses: JobRow[] = [];
  for (const [src, rows] of Object.entries(s.jobs.by_src)) {
    const list = rows.map((r) => ({ job: r[0], release: r[1], start: r[2], end: r[3], deadline: r[4], miss: r[5] === 1, seq0: r[6], seq1: r[7], src: +src }));
    jobs.set(+src, list);
    list.forEach((j) => j.miss && misses.push(j));
  }
  misses.sort((a, b) => a.release - b.release);
  const intervals = s.intervals.rows.map((r) => ({ kind: r[0], src: r[1], t0: r[2], t1: r[3], key: r[4], seq0: r[5], seq1: r[6] }));
  const intervalsBySrc = new Map<number, IntervalRow[]>();
  intervals.forEach((i) => {
    if (!intervalsBySrc.has(i.src)) intervalsBySrc.set(i.src, []);
    intervalsBySrc.get(i.src)!.push(i);
  });
  intervalsBySrc.forEach((l) => l.sort((a, b) => a.t0 - b.t0));

  const ksegsByThread = new Map<number, KSeg[]>();
  if (s.kernel.available && s.kernel.segments && s.kernel.states) {
    const st = s.kernel.states;
    for (const [thr, si, a, b, cpu] of s.kernel.segments) {
      if (!ksegsByThread.has(thr)) ksegsByThread.set(thr, []);
      ksegsByThread.get(thr)!.push({ thr, state: st[si], t0: a, t1: b, cpu });
    }
    ksegsByThread.forEach((l) => l.sort((a, b) => a.t0 - b.t0));
  }
  return {
    s, id, sources, srcById,
    color: (src) => colors.get(src) ?? "#91A0B2",
    jobs, intervals, intervalsBySrc, misses, ksegsByThread,
    kthreads: s.kernel.threads ?? [],
    duration: s.duration_ns,
  };
}

export async function loadSessionUrl(url: string, onBytes?: (n: number) => void): Promise<Session> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} loading ${url}`);
  if (!r.body || !onBytes) return validate(await r.json());
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
    onBytes(n);
  }
  const buf = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return validate(JSON.parse(new TextDecoder().decode(buf)));
}

export async function loadSessionFile(f: File): Promise<Session> {
  const text = await f.text();
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`${f.name} is not JSON. Load a session bundle produced by 'axiom analyze' (not a raw .axt trace).`);
  }
  return validate(j);
}

function validate(j: any): Session {
  if (!j || typeof j !== "object" || j.schema !== "axiom.session/1")
    throw new Error("Not an AXIOM session bundle (expected schema axiom.session/1). Run 'axiom analyze run.axt -o run.session.json'.");
  return j as Session;
}

/** First index whose value is >= x, for arrays sorted by key. */
export function lowerBound<T>(arr: T[], x: number, key: (t: T) => number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (key(arr[m]) < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

// ---- statistics (mirror of host/axiom/stats.py, used for client-side views) --
export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  if (sorted.length === 1) return sorted[0];
  const h = ((sorted.length - 1) * p) / 100;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

export function describe(values: number[]): Stats {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { n: 0, mean: null, median: null, p90: null, p95: null, p99: null, min: null, max: null, std: null };
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  return { n, mean, median: percentile(v, 50), p90: percentile(v, 90), p95: percentile(v, 95), p99: percentile(v, 99), min: v[0], max: v[n - 1], std: Math.sqrt(variance) };
}

function erfc(x: number): number {
  // Numerical Recipes erfc approximation (fractional error < 1.2e-7).
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}

export function mannWhitney(a: number[], b: number[]): { u: number; z: number; p: number; effect: number } {
  const n1 = a.length, n2 = b.length;
  if (!n1 || !n2) return { u: NaN, z: NaN, p: NaN, effect: NaN };
  const all = [...a.map((x) => [x, 0] as const), ...b.map((x) => [x, 1] as const)].sort((p, q) => p[0] - q[0]);
  const ranks = new Array(all.length).fill(0);
  let ties = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1][0] === all[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = r;
    const t = j - i + 1;
    ties += t ** 3 - t;
    i = j + 1;
  }
  let r1 = 0;
  all.forEach((e, i) => { if (e[1] === 0) r1 += ranks[i]; });
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const u2 = n1 * n2 - u1;
  const mu = (n1 * n2) / 2;
  const nt = n1 + n2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (nt + 1 - ties / (nt * (nt - 1))));
  if (!sigma) return { u: Math.min(u1, u2), z: 0, p: 1, effect: u2 / (n1 * n2) };
  const z = u1 === mu ? 0 : (u1 - mu - Math.sign(u1 - mu) * 0.5) / sigma;
  return { u: Math.min(u1, u2), z, p: erfc(Math.abs(z) / Math.SQRT2), effect: u2 / (n1 * n2) };
}

/** Two-proportion z-test on exceedances above the pooled p-th percentile (see host stats.tail_exceedance). */
export function tailTest(a: number[], b: number[], q = 95) {
  if (!a.length || !b.length) return { threshold: NaN, pa: NaN, pb: NaN, z: NaN, p: NaN };
  const tau = percentile([...a, ...b].sort((x, y) => x - y), q);
  const ka = a.filter((x) => x > tau).length, kb = b.filter((x) => x > tau).length;
  const pa = ka / a.length, pb = kb / b.length, pool = (ka + kb) / (a.length + b.length);
  const se = Math.sqrt(pool * (1 - pool) * (1 / a.length + 1 / b.length));
  if (!se) return { threshold: tau, pa, pb, z: 0, p: 1 };
  const z = (pb - pa) / se;
  return { threshold: tau, pa, pb, z, p: erfc(Math.abs(z) / Math.SQRT2) };
}

export type Metric = "response" | "wake_latency" | "span" | "period_jitter";
export const METRIC_LABEL: Record<Metric, string> = {
  response: "Response time", wake_latency: "Wake-up latency", span: "Execution span", period_jitter: "Period jitter",
};
export const METRIC_HELP: Record<Metric, string> = {
  response: "end − intended release. This is what the deadline is checked against.",
  wake_latency: "start − intended release: timer expiry plus scheduling delay.",
  span: "end − start: own work plus any preemption or blocking inside the job.",
  period_jitter: "(start[k] − start[k−1]) − period.",
};

export function metricSeries(ix: SessionIndex, src: number, m: Metric): { t: number; v: number; job: JobRow }[] {
  const jobs = ix.jobs.get(src) ?? [];
  const per = (ix.srcById.get(src)?.period_us ?? 0) * 1000;
  if (m === "period_jitter") return jobs.slice(1).map((j, i) => ({ t: j.release, v: j.start - jobs[i].start - per, job: j }));
  return jobs.map((j) => ({ t: j.release, v: m === "response" ? j.end - j.release : m === "wake_latency" ? j.start - j.release : j.end - j.start, job: j }));
}

export type ExportRequest = { name: string; text: string; type: string };

/** Opens the export dialog (Copy + Download). Hosted, sandboxed views block
 *  script-started downloads, so copying is always offered. */
export function download(name: string, text: string, type = "text/plain") {
  window.dispatchEvent(new CustomEvent<ExportRequest>("axiom-export", { detail: { name, text, type } }));
}

export function saveFile(req: ExportRequest) {
  const blob = new Blob([req.text], { type: req.type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = req.name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}

/** Clipboard write from a click handler; resolves false when refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
