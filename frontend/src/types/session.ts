// Mirrors host/axiom/session.py (schema axiom.session/1).

export type Stats = {
  n: number;
  mean: number | null;
  median: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  min: number | null;
  max: number | null;
  std: number | null;
};

export type Source = {
  src: number;
  name: string;
  role: "periodic" | "server" | "load" | "collector" | string;
  prio: number;
  policy: string;
  period_us: number;
  work_us: number;
  deadline_us: number;
  offset_us: number;
  lock_every: number;
  lock_hold_us: number;
  ipc: boolean;
  pid: number;
  tid: number;
  ring_capacity: number;
};

export type EvidenceRef = { kind: string; src: number; seq: number; seq_end?: number; t0: number; t1: number };
export type Evidence = { label: string; value: string | number | null; unit: string; ref?: EvidenceRef };
export type Alternative = { text: string; status: "contradicted" | "supported" | "not excluded" | string; reason: string };
export type Episode = { t0: number; t1: number; src: number; seq: number; label: string };

export type Finding = {
  id: string;
  severity: "critical" | "warning" | "info";
  category: string;
  kind: "observation" | "hypothesis";
  basis: string;
  title: string;
  statement: string;
  confidence: { score: number; label: string; components: string[] } | null;
  evidence: Evidence[];
  alternatives: Alternative[];
  suggestions: string[];
  episodes: Episode[];
  related?: Record<string, unknown>;
};

export type TaskTiming = {
  src: number;
  name: string;
  prio: number;
  period_ns: number;
  deadline_ns: number;
  nominal_work_ns: number;
  jobs: number;
  deadline_misses: number;
  miss_ratio: number | null;
  wake_latency: Stats;
  response: Stats;
  span: Stats;
  period_jitter: Stats;
  worst_job: number | null;
};

export type KernelThread = {
  pid: number;
  tid: number;
  name: string | null;
  process: string | null;
  probe_src: number | null;
  is_probe: boolean;
  run_ns: number;
};

export type Session = {
  schema: string;
  label: string;
  generated_by: string;
  generated_at: string;
  provenance: {
    kind: "measured-qnx" | "measured-devhost" | "synthetic" | string;
    label: string;
    platform: string;
    platform_name: string;
    clock: string;
    cycles_per_sec: number;
    wall_start_ns: number;
    kernel_trace: boolean;
    files: { role: string; name: string; sha256: string; bytes: number }[];
  };
  meta: Record<string, any> & { sources: Source[] };
  end: Record<string, any> | null;
  duration_ns: number;
  sources: Source[];
  event_types: Record<string, string>;
  events: { columns: string[]; rows: number[][] };
  jobs: { columns: string[]; by_src: Record<string, number[][]> };
  intervals: { columns: string[]; rows: [string, number, number, number, number, number, number][] };
  syncs: { id: number; t: number; seq: number; kernel_marked: boolean }[];
  integrity: {
    verdict: "intact" | "degraded" | "corrupt";
    blocks_ok: number;
    blocks_bad: number;
    events: number;
    missing_events: number;
    unexplained_missing: number;
    order_violations: number;
    bytes: number;
    sources: { src: number; received: number; emitted: number | null; missing: number; reported_dropped: number; unexplained: number; order_violations: number }[];
    issues: { kind: string; severity: string; detail: string }[];
  };
  kernel: {
    available: boolean;
    alignment: Record<string, any>;
    states?: string[];
    threads?: KernelThread[];
    segments?: [number, number, number, number, number][];
    header?: Record<string, string>;
    stats?: Record<string, any>;
    events?: [number, number, string, string, string][];
    events_truncated?: boolean;
  };
  timing: {
    tasks: TaskTiming[];
    ipc: { rtt: Stats; service: Stats; overhead: Stats; messages: number };
    locks: { src: number; name: string; kind: string; stats: Stats }[];
    instrumentation: { ns_per_event: number | null; per_task: { src: number; name: string; points_per_job: number; ns_per_job: number; pct_of_work: number }[] | null };
  };
  scheduler: {
    tier: string;
    tasks: {
      src: number;
      name: string;
      prio: number;
      policy: string;
      interference: Stats;
      lock_wait: Stats;
      hp_activity: Stats;
      worst_jobs: { job: number; span: number; work: number; lock_wait: number; hp_activity: number; residual: number }[];
    }[];
    threads: (KernelThread & { index: number; residency: Record<string, number>; ready_latency: Stats; preemptions: number; segments: number })[];
    cpus?: { cpu: number; switches: number; busy_ns: number }[];
  };
  ipc: {
    mechanism: string;
    chid?: number;
    nodes: { id: string; kind: string; label: string; src?: number; prio?: number; role?: string; chid?: number }[];
    edges: { from: string; to: string; kind: string; messages: number; rtt?: Stats; send_to_receive?: Stats; service?: Stats }[];
    messages_columns?: string[];
    messages: (number | null)[][];
    kernel: Record<string, any>;
  };
  findings: Finding[];
  narrative: string;
  ai_briefing?: {
    accepted: boolean;
    author: string;
    model?: string;
    text: string;
    cited: string[];
    numbers_checked: number;
    untraceable: string[];
    unknown_ids: string[];
    guard: string;
    reason: string;
  };
};
