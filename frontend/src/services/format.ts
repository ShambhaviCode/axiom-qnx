// Number and time formatting. Durations are integer nanoseconds everywhere.

export function fmtDur(ns: number | null | undefined, digits = 1): string {
  if (ns === null || ns === undefined || Number.isNaN(ns)) return "—";
  const a = Math.abs(ns);
  if (a >= 1e9) return `${(ns / 1e9).toFixed(digits + 1)} s`;
  if (a >= 1e6) return `${(ns / 1e6).toFixed(digits + 1)} ms`;
  if (a >= 1e3) return `${(ns / 1e3).toFixed(digits)} µs`;
  return `${Math.round(ns)} ns`;
}

/** Timeline position, e.g. 1.234 567 s with grouped digits for readability. */
export function fmtTime(ns: number, span?: number): string {
  const s = ns / 1e9;
  const decimals = span === undefined ? 6 : span < 2e4 ? 9 : span < 2e6 ? 6 : span < 2e8 ? 4 : 3;
  const fixed = s.toFixed(decimals);
  const [i, f = ""] = fixed.split(".");
  const grouped = f.replace(/(\d{3})(?=\d)/g, "$1 ");
  return `${i}.${grouped} s`;
}

export function fmtAxis(ns: number, step: number): string {
  if (step >= 1e9) return `${(ns / 1e9).toFixed(0)} s`;
  if (step >= 1e8) return `${(ns / 1e9).toFixed(1)} s`;
  if (step >= 1e7) return `${(ns / 1e9).toFixed(2)} s`;
  if (step >= 1e6) return `${(ns / 1e6).toFixed(0)} ms`;
  if (step >= 1e5) return `${(ns / 1e6).toFixed(1)} ms`;
  if (step >= 1e4) return `${(ns / 1e6).toFixed(2)} ms`;
  if (step >= 1e3) return `${(ns / 1e3).toFixed(0)} µs`;
  return `${(ns / 1e3).toFixed(1)} µs`;
}

export function niceStep(range: number, target: number): number {
  const raw = range / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const n = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10;
  return n * p;
}

export function fmtInt(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return n.toLocaleString("en-US");
}

export function fmtPct(x: number | null | undefined, digits = 1): string {
  if (x === null || x === undefined || Number.isNaN(x)) return "—";
  return `${x.toFixed(digits)}%`;
}

export function fmtValue(v: string | number | null, unit: string): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  if (unit === "ns") return fmtDur(v);
  if (unit === "%") return `${v}%`;
  if (Number.isInteger(v)) return fmtInt(v);
  return `${+v.toFixed(3)}${unit ? " " + unit : ""}`;
}

export function fmtBytes(b: number): string {
  if (b >= 1 << 20) return `${(b / (1 << 20)).toFixed(2)} MiB`;
  if (b >= 1 << 10) return `${(b / (1 << 10)).toFixed(1)} KiB`;
  return `${b} B`;
}
