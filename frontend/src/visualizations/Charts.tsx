// Lightweight SVG charts tuned for latency data (ns).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fmtAxis, fmtDur, niceStep } from "../services/format";
import { percentile } from "../services/session";

function useWidth(initial = 600): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => setW(Math.max(200, Math.floor(e[0].contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

type Marker = { v: number; label: string; color: string; dash?: boolean };

function ticks(lo: number, hi: number, n: number) {
  const st = niceStep(hi - lo || 1, n);
  const out: number[] = [];
  for (let t = Math.ceil(lo / st) * st; t <= hi + 1e-9; t += st) out.push(t);
  return { st, out };
}

export function Histogram({ series, markers = [], height = 220, logY = false, bins = 60, onBinClick }: {
  series: { values: number[]; color: string; label: string }[];
  markers?: Marker[];
  height?: number;
  logY?: boolean;
  bins?: number;
  onBinClick?: (lo: number, hi: number) => void;
}) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const M = { l: 48, r: 14, t: 14, b: 28 };
  const all = series.flatMap((s) => s.values);
  const { lo, hi, counts, step } = useMemo(() => {
    if (!all.length) return { lo: 0, hi: 1, counts: [] as number[][], step: 1 };
    const sorted = [...all].sort((a, b) => a - b);
    let lo = sorted[0], hi = sorted[sorted.length - 1];
    markers.forEach((m) => { hi = Math.max(hi, m.v); lo = Math.min(lo, m.v); });
    if (hi === lo) hi = lo + 1;
    const pad = (hi - lo) * 0.02;
    lo -= pad; hi += pad;
    const step = (hi - lo) / bins;
    const counts = series.map((s) => { const c = new Array(bins).fill(0); s.values.forEach((v) => { c[Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / step)))]++; }); return c; });
    return { lo, hi, counts, step };
  }, [series, markers, bins]); // eslint-disable-line
  const ymax = Math.max(1, ...counts.flat());
  const pw = W - M.l - M.r, ph = height - M.t - M.b;
  const X = (v: number) => M.l + ((v - lo) / (hi - lo)) * pw;
  const Y = (c: number) => M.t + ph - (logY ? (Math.log10(1 + c) / Math.log10(1 + ymax)) * ph : (c / ymax) * ph);
  const xt = ticks(lo, hi, pw / 90);
  const yt = logY ? [1, 10, 100, 1000, 10000].filter((v) => v <= ymax) : ticks(0, ymax, 4).out;
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <svg width={W} height={height} role="img" aria-label="Latency histogram">
        {yt.map((v) => <g key={v}><line x1={M.l} x2={W - M.r} y1={Y(v)} y2={Y(v)} stroke="rgba(145,160,178,0.09)" /><text x={M.l - 6} y={Y(v) + 3} textAnchor="end" className="axis-t">{v}</text></g>)}
        {xt.out.map((v) => <text key={v} x={X(v)} y={height - 9} textAnchor="middle" className="axis-t">{fmtAxis(v, xt.st)}</text>)}
        {counts.map((c, si) => c.map((n, i) => n > 0 && (
          <rect key={si + "-" + i} x={X(lo + i * step) + 0.5} y={Y(n)} width={Math.max(1, pw / bins - 1)} height={M.t + ph - Y(n)}
            fill={series[si].color} opacity={series.length > 1 ? 0.55 : hover === i ? 1 : 0.82}
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} style={{ cursor: onBinClick ? "pointer" : "default" }}
            onClick={() => onBinClick?.(lo + i * step, lo + (i + 1) * step)} />
        )))}
        <line x1={M.l} x2={W - M.r} y1={M.t + ph + 0.5} y2={M.t + ph + 0.5} stroke="rgba(145,160,178,0.3)" />
        {markers.map((m, i) => (
          <g key={i}>
            <line x1={X(m.v)} x2={X(m.v)} y1={M.t} y2={M.t + ph} stroke={m.color} strokeDasharray={m.dash ? "3 3" : undefined} strokeWidth={1.2} />
            <text x={X(m.v) + 4} y={M.t + 10 + (i % 3) * 12} className="axis-t" fill={m.color} style={{ fill: m.color }}>{m.label}</text>
          </g>
        ))}
      </svg>
      {hover !== null && counts[0] && (
        <div className="tooltip" style={{ position: "absolute", left: Math.min(W - 200, X(lo + hover * step) + 10), top: 10 }}>
          <div className="mono">{fmtDur(lo + hover * step)} – {fmtDur(lo + (hover + 1) * step)}</div>
          {series.map((s, si) => <div key={si} className="mono muted">{s.label}: {counts[si][hover]}</div>)}
        </div>
      )}
    </div>
  );
}

export function Cdf({ series, markers = [], height = 220, logX = false }: { series: { values: number[]; color: string; label: string }[]; markers?: Marker[]; height?: number; logX?: boolean }) {
  const [ref, W] = useWidth();
  const M = { l: 48, r: 14, t: 14, b: 28 };
  const pw = W - M.l - M.r, ph = height - M.t - M.b;
  const sorted = useMemo(() => series.map((s) => [...s.values].sort((a, b) => a - b)), [series]);
  const all = sorted.flat();
  let lo = Math.min(...all, ...markers.map((m) => m.v)), hi = Math.max(...all, ...markers.map((m) => m.v));
  if (!isFinite(lo)) { lo = 0; hi = 1; }
  if (logX) lo = Math.max(lo, 100);
  const tx = (v: number) => (logX ? Math.log10(Math.max(v, lo)) : v);
  const X = (v: number) => M.l + ((tx(v) - tx(lo)) / (tx(hi) - tx(lo) || 1)) * pw;
  const Y = (p: number) => M.t + ph - p * ph;
  const xt = logX ? [1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8].filter((v) => v >= lo && v <= hi) : ticks(lo, hi, pw / 90).out;
  const st = logX ? 1e3 : niceStep(hi - lo || 1, pw / 90);
  return (
    <div ref={ref}>
      <svg width={W} height={height} role="img" aria-label="Cumulative distribution">
        {(height >= 200 ? [0, 0.5, 0.9, 0.99] : [0, 0.5, 0.9]).map((p) => <g key={p}><line x1={M.l} x2={W - M.r} y1={Y(p)} y2={Y(p)} stroke="rgba(145,160,178,0.09)" strokeDasharray={p === 0.99 ? "2 3" : undefined} /><text x={M.l - 6} y={Y(p) + (p === 0.99 ? 8 : 3)} textAnchor="end" className="axis-t">{p}</text></g>)}
        {xt.map((v) => <text key={v} x={X(v)} y={height - 9} textAnchor="middle" className="axis-t">{logX ? fmtDur(v, 0) : fmtAxis(v, st)}</text>)}
        {sorted.map((v, si) => {
          if (!v.length) return null;
          const n = v.length;
          const stepN = Math.max(1, Math.floor(n / 600));
          let d = `M${X(v[0])},${Y(0)}`;
          for (let i = 0; i < n; i += stepN) d += `L${X(v[i])},${Y((i + 1) / n)}`;
          d += `L${X(v[n - 1])},${Y(1)}`;
          return <path key={si} d={d} fill="none" stroke={series[si].color} strokeWidth={1.6} />;
        })}
        {markers.map((m, i) => <g key={i}><line x1={X(m.v)} x2={X(m.v)} y1={M.t} y2={M.t + ph} stroke={m.color} strokeDasharray="3 3" /><text x={X(m.v) + 4} y={M.t + ph - 6 - i * 12} className="axis-t" style={{ fill: m.color }}>{m.label}</text></g>)}
      </svg>
    </div>
  );
}

/** Value over capture time; one dot per job. Reveals periodic interference at a glance. */
export function TimeScatter({ points, duration, color, threshold, height = 220, onPick, highlightRanges = [] }: {
  points: { t: number; v: number; miss?: boolean }[]; duration: number; color: string; threshold?: number; height?: number;
  onPick?: (i: number) => void; highlightRanges?: { t0: number; t1: number }[];
}) {
  const [ref, W] = useWidth();
  const M = { l: 56, r: 14, t: 12, b: 28 };
  const pw = W - M.l - M.r, ph = height - M.t - M.b;
  const vs = points.map((p) => p.v);
  const lo = Math.min(0, ...vs);
  const hi = Math.max(...vs, threshold ?? 0) * 1.06 || 1;
  const X = (t: number) => M.l + (t / (duration || 1)) * pw;
  const Y = (v: number) => M.t + ph - ((v - lo) / (hi - lo)) * ph;
  const xt = ticks(0, duration, pw / 100);
  const yt = ticks(lo, hi, 4);
  return (
    <div ref={ref}>
      <svg width={W} height={height} role="img" aria-label="Values over time">
        {highlightRanges.map((r, i) => <rect key={i} x={X(r.t0)} width={Math.max(1, X(r.t1) - X(r.t0))} y={M.t} height={ph} fill="rgba(167,139,250,0.10)" />)}
        {yt.out.map((v) => <g key={v}><line x1={M.l} x2={W - M.r} y1={Y(v)} y2={Y(v)} stroke="rgba(145,160,178,0.09)" /><text x={M.l - 6} y={Y(v) + 3} textAnchor="end" className="axis-t">{fmtAxis(v, yt.st)}</text></g>)}
        {xt.out.map((v) => <text key={v} x={X(v)} y={height - 9} textAnchor="middle" className="axis-t">{fmtAxis(v, xt.st)}</text>)}
        {threshold !== undefined && <g><line x1={M.l} x2={W - M.r} y1={Y(threshold)} y2={Y(threshold)} stroke="#FF5268" strokeDasharray="4 3" /><text x={W - M.r - 4} y={Y(threshold) - 5} textAnchor="end" className="axis-t" style={{ fill: "#FF5268" }}>deadline</text></g>}
        {points.map((p, i) => <circle key={i} cx={X(p.t)} cy={Y(p.v)} r={p.miss ? 2.6 : 1.6} fill={p.miss ? "#FF5268" : color} opacity={p.miss ? 1 : 0.7}
          onClick={() => onPick?.(i)} style={{ cursor: onPick ? "pointer" : "default" }} />)}
      </svg>
    </div>
  );
}

export function quantiles(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  return { p50: percentile(s, 50), p90: percentile(s, 90), p99: percentile(s, 99), max: s[s.length - 1] };
}

/** Horizontal stacked bar with legend-friendly segments. */
export function StackBar({ parts, total, height = 14 }: { parts: { v: number; color: string; label: string }[]; total?: number; height?: number }) {
  const T = total ?? parts.reduce((a, b) => a + b.v, 0);
  return (
    <div style={{ display: "flex", height, borderRadius: 2, overflow: "hidden", background: "var(--bg-0)", border: "1px solid var(--line)" }}>
      {parts.map((p, i) => p.v > 0 && <div key={i} title={`${p.label}: ${fmtDur(p.v)}`} style={{ width: `${(100 * p.v) / (T || 1)}%`, background: p.color }} />)}
    </div>
  );
}

export function Legend({ items }: { items: { color: string; label: ReactNode; shape?: "bar" | "line" }[] }) {
  return (
    <div className="tl-legend">
      {items.map((it, i) => <span key={i}><i style={{ display: "inline-block", width: it.shape === "line" ? 14 : 9, height: it.shape === "line" ? 2 : 9, background: it.color, borderRadius: 1 }} />{it.label}</span>)}
    </div>
  );
}
