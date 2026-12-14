// AXIOM Execution Observatory timeline: canvas, level-of-detail, synchronized
// probe and kernel lanes. Times are ns relative to capture start.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useContextMenu, useTooltip } from "../components/ui";
import { copyText } from "../services/session";
import { useWS, type Inspectable, type Range } from "../hooks/useWorkspace";
import { fmtAxis, fmtDur, fmtTime, niceStep } from "../services/format";
import { LOAD_COLOR, STATE_COLORS, lowerBound, type IntervalRow, type JobRow, type KSeg, type SessionIndex } from "../services/session";

export type Layers = { jobs: boolean; locks: boolean; ipc: boolean; kernel: boolean; releases: boolean };

type Lane =
  | { kind: "header"; label: string; h: number }
  | { kind: "periodic" | "server" | "load"; src: number; h: number; label: string; sub: string; maxDur: number }
  | { kind: "kthread"; thr: number; h: number; label: string; sub: string; maxDur: number };

const GUTTER = 176;
const AXIS = 30;
const RED = "#FF5268", AMBER = "#FFB547", VIOLET = "#A78BFA", CYAN = "#00D9FF";

type Props = {
  ix: SessionIndex;
  visibleSrc: Set<number>;
  kernelScope: "probe" | "all";
  layers: Layers;
  height?: number;
};

export function Timeline({ ix, visibleSrc, kernelScope, layers }: Props) {
  const ws = useWS();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(900);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; t0: number; t1: number; mode: "pan" | "select"; moved: boolean; anchor: number } | null>(null);
  const tip = useTooltip();
  const menu = useContextMenu();
  const full: Range = useMemo(() => ({ t0: -ix.duration * 0.01, t1: ix.duration * 1.01 }), [ix]);
  const view = ws.view ?? full;

  // ---------------- lanes ----------------
  const lanes = useMemo<Lane[]>(() => {
    const out: Lane[] = [{ kind: "header", label: "PROBE · instrumented threads", h: 22 }];
    const srcs = ix.sources.filter((s) => visibleSrc.has(s.src)).sort((a, b) => b.prio - a.prio);
    for (const s of srcs) {
      const kind = s.role === "server" ? "server" : s.role === "load" ? "load" : "periodic";
      let maxDur = 0;
      (ix.jobs.get(s.src) ?? []).forEach((j) => (maxDur = Math.max(maxDur, j.end - j.release)));
      (ix.intervalsBySrc.get(s.src) ?? []).forEach((i) => (maxDur = Math.max(maxDur, i.t1 - i.t0)));
      out.push({ kind, src: s.src, h: kind === "periodic" ? 42 : 36, label: s.name, sub: `prio ${s.prio} · ${s.role}${s.period_us ? " · " + fmtDur(s.period_us * 1000, 0) : ""}`, maxDur });
    }
    if (layers.kernel && ix.s.kernel.available) {
      out.push({ kind: "header", label: `KERNEL · thread states (${ix.s.kernel.alignment.status})`, h: 26 });
      const order = ix.kthreads.map((t, i) => ({ t, i })).filter(({ t }) => (kernelScope === "all" ? true : t.is_probe));
      order.sort((a, b) => {
        const pa = a.t.probe_src !== null ? ix.srcById.get(a.t.probe_src)?.prio ?? 0 : -1;
        const pb = b.t.probe_src !== null ? ix.srcById.get(b.t.probe_src)?.prio ?? 0 : -1;
        return pb - pa || b.t.run_ns - a.t.run_ns;
      });
      for (const { t, i } of order) {
        if (t.probe_src !== null && !visibleSrc.has(t.probe_src)) continue;
        let maxDur = 0;
        (ix.ksegsByThread.get(i) ?? []).forEach((g) => (maxDur = Math.max(maxDur, g.t1 - g.t0)));
        out.push({ kind: "kthread", thr: i, h: 20, label: t.name ?? `tid ${t.tid}`, sub: `pid ${t.pid} · tid ${t.tid}`, maxDur });
      }
    }
    return out;
  }, [ix, visibleSrc, layers.kernel, kernelScope]);
  const laneY = useMemo(() => { const ys: number[] = []; let y = AXIS; lanes.forEach((l) => { ys.push(y); y += l.h; }); return ys; }, [lanes]);
  const totalH = laneY.length ? laneY[laneY.length - 1] + lanes[lanes.length - 1].h + 8 : AXIS + 40;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => setWidth(Math.max(400, Math.floor(e[0].contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const plotW = width - GUTTER;
  const xOf = useCallback((t: number) => GUTTER + ((t - view.t0) / (view.t1 - view.t0)) * plotW, [view, plotW]);
  const tOf = useCallback((x: number) => view.t0 + ((x - GUTTER) / plotW) * (view.t1 - view.t0), [view, plotW]);

  // ---------------- drawing ----------------
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => { document.fonts?.ready.then(() => setFontsReady(true)); }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.floor(width * dpr);
    c.height = Math.floor(totalH * dpr);
    c.style.width = `${width}px`;
    c.style.height = `${totalH}px`;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, totalH);
    const span = view.t1 - view.t0;
    const nsPerPx = span / plotW;

    // axis + grid
    const step = niceStep(span, plotW / 110);
    g.font = "10.5px 'IBM Plex Mono', monospace";
    g.textBaseline = "middle";
    const first = Math.ceil(view.t0 / step) * step;
    for (let t = first; t <= view.t1; t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      g.strokeStyle = "rgba(145,160,178,0.07)";
      g.beginPath(); g.moveTo(x, AXIS); g.lineTo(x, totalH); g.stroke();
      g.strokeStyle = "rgba(145,160,178,0.35)";
      g.beginPath(); g.moveTo(x, AXIS - 6); g.lineTo(x, AXIS); g.stroke();
      g.fillStyle = "#91A0B2";
      g.fillText(fmtAxis(t, step), x + 4, AXIS - 13);
    }
    g.strokeStyle = "rgba(145,160,178,0.24)";
    g.beginPath(); g.moveTo(GUTTER, AXIS + 0.5); g.lineTo(width, AXIS + 0.5); g.stroke();
    // capture bounds
    for (const t of [0, ix.duration]) {
      const x = xOf(t);
      if (x > GUTTER && x < width) { g.strokeStyle = "rgba(242,245,250,0.25)"; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(x, AXIS); g.lineTo(x, totalH); g.stroke(); g.setLineDash([]); }
    }

    // finding episodes
    const hl = ws.highlight;
    if (hl) {
      hl.finding.episodes.forEach((ep, i) => {
        if (ep.t1 < view.t0 || ep.t0 > view.t1) return;
        const x0 = Math.max(GUTTER, xOf(ep.t0)), x1 = Math.min(width, xOf(ep.t1));
        g.fillStyle = i === hl.index ? "rgba(167,139,250,0.16)" : "rgba(167,139,250,0.07)";
        g.fillRect(x0, AXIS, Math.max(1, x1 - x0), totalH - AXIS);
        if (i === hl.index) { g.strokeStyle = "rgba(167,139,250,0.7)"; g.strokeRect(x0 + 0.5, AXIS + 0.5, Math.max(1, x1 - x0) - 1, totalH - AXIS - 1); }
      });
    }

    g.save();
    g.beginPath(); g.rect(GUTTER, AXIS, plotW, totalH - AXIS); g.clip();
    lanes.forEach((ln, li) => {
      const y = laneY[li];
      if (ln.kind === "header") return;
      if (li % 2 === 0) { g.fillStyle = "rgba(255,255,255,0.012)"; g.fillRect(GUTTER, y, plotW, ln.h); }
      if (ln.kind === "kthread") {
        drawKernel(g, ix.ksegsByThread.get(ln.thr) ?? [], y, ln.h, ln.maxDur);
        return;
      }
      const color = ix.color(ln.src);
      if (ln.kind === "periodic" && layers.jobs) drawJobs(g, ix.jobs.get(ln.src) ?? [], y, color, ln.maxDur);
      const ivs = ix.intervalsBySrc.get(ln.src) ?? [];
      drawIntervals(g, ivs, ln, y, color);
    });
    g.restore();

    // selection
    const sel = ws.selection;
    if (sel) {
      const x0 = xOf(sel.t0), x1 = xOf(sel.t1);
      g.fillStyle = "rgba(0,217,255,0.08)";
      g.fillRect(Math.max(GUTTER, x0), AXIS, Math.max(1, Math.min(width, x1) - Math.max(GUTTER, x0)), totalH - AXIS);
      g.strokeStyle = CYAN; g.lineWidth = 1;
      [x0, x1].forEach((x) => { if (x >= GUTTER && x <= width) { g.beginPath(); g.moveTo(Math.round(x) + 0.5, AXIS); g.lineTo(Math.round(x) + 0.5, totalH); g.stroke(); } });
      const label = `Δ ${fmtDur(sel.t1 - sel.t0, 2)}`;
      g.font = "11px 'IBM Plex Mono', monospace";
      const tw = g.measureText(label).width + 10;
      const lx = Math.min(width - tw - 2, Math.max(GUTTER + 2, (x0 + x1) / 2 - tw / 2));
      g.fillStyle = CYAN; g.fillRect(lx, AXIS + 2, tw, 16);
      g.fillStyle = "#04121A"; g.fillText(label, lx + 5, AXIS + 10.5);
    }

    // gutter labels
    g.fillStyle = "#0B1019";
    g.fillRect(0, 0, GUTTER, totalH);
    g.strokeStyle = "rgba(145,160,178,0.18)";
    g.beginPath(); g.moveTo(GUTTER - 0.5, 0); g.lineTo(GUTTER - 0.5, totalH); g.stroke();
    lanes.forEach((ln, li) => {
      const y = laneY[li];
      if (ln.kind === "header") {
        g.fillStyle = "#5E6C7E"; g.font = "600 9.5px 'IBM Plex Mono', monospace";
        g.fillText(ln.label, 14, y + ln.h / 2 + 2);
        g.strokeStyle = "rgba(145,160,178,0.14)"; g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(width, y + 0.5); g.stroke();
        return;
      }
      const c = ln.kind === "kthread" ? (ix.kthreads[ln.thr]?.probe_src !== null ? ix.color(ix.kthreads[ln.thr].probe_src as number) : "#5E6C7E") : ln.kind === "load" ? LOAD_COLOR : ix.color(ln.src);
      g.fillStyle = c; g.fillRect(12, y + 7, 3, ln.h - 14);
      g.fillStyle = "#F2F5FA"; g.font = `${ln.kind === "kthread" ? 11 : 12.5}px 'Space Grotesk', sans-serif`;
      g.fillText(ln.label, 22, y + (ln.kind === "kthread" ? ln.h / 2 : 13));
      if (ln.kind !== "kthread") { g.fillStyle = "#5E6C7E"; g.font = "10px 'IBM Plex Mono', monospace"; g.fillText(ln.sub, 22, y + 27); }
    });
    g.fillStyle = "#91A0B2"; g.font = "10px 'IBM Plex Mono', monospace";
    g.fillText(`${fmtDur(nsPerPx, 1)}/px`, 14, AXIS / 2);

    // hover crosshair
    if (hover && hover.x > GUTTER) {
      const x = Math.round(hover.x) + 0.5;
      g.strokeStyle = "rgba(242,245,250,0.35)";
      g.beginPath(); g.moveTo(x, AXIS); g.lineTo(x, totalH); g.stroke();
      const label = fmtTime(tOf(hover.x), span);
      g.font = "10.5px 'IBM Plex Mono', monospace";
      const tw = g.measureText(label).width + 10;
      const lx = Math.min(width - tw, x + 4);
      g.fillStyle = "#223042"; g.fillRect(lx, 2, tw, 15);
      g.fillStyle = "#F2F5FA"; g.fillText(label, lx + 5, 10);
    }

    // ---- helpers (closures over g/view) ----
    function visibleRange<T>(arr: T[], start: (t: T) => number, maxDur: number) {
      const i0 = lowerBound(arr, view.t0 - maxDur, start);
      const i1 = lowerBound(arr, view.t1, start);
      return [i0, i1] as const;
    }
    function drawJobs(g2: CanvasRenderingContext2D, jobs: JobRow[], y: number, color: string, maxDur: number) {
      const [i0, i1] = visibleRange(jobs, (j) => j.release, maxDur);
      const top = y + 9, h = 15;
      let lastX = -1;
      const showRel = layers.releases && (i1 - i0) < plotW / 3;
      for (let i = i0; i < i1; i++) {
        const j = jobs[i];
        const x0 = xOf(j.start), x1 = xOf(j.end);
        const w = Math.max(1, x1 - x0);
        if (!j.miss && x0 + w <= lastX + 0.6) continue;
        lastX = x0 + w;
        g2.fillStyle = j.miss ? RED : color;
        g2.globalAlpha = j.miss ? 0.95 : 0.78;
        g2.fillRect(x0, top, w, h);
        g2.globalAlpha = 1;
        if (showRel) {
          const xr = xOf(j.release);
          g2.fillStyle = "rgba(242,245,250,0.55)";
          g2.fillRect(Math.round(xr), y + 4, 1, 5);
          if (j.miss) {
            const xd = xOf(j.deadline);
            g2.fillStyle = RED; g2.fillRect(Math.round(xd), y + 3, 1.5, 24);
          }
          if (x0 - xr > 2) { g2.strokeStyle = "rgba(242,245,250,0.25)"; g2.beginPath(); g2.moveTo(xr, top + h / 2); g2.lineTo(x0, top + h / 2); g2.stroke(); }
        }
        if (j.miss) {
          const cx = x1;
          g2.fillStyle = RED;
          g2.beginPath(); g2.moveTo(cx - 4, y + 2); g2.lineTo(cx + 4, y + 2); g2.lineTo(cx, y + 7); g2.closePath(); g2.fill();
        }
      }
    }
    function drawIntervals(g2: CanvasRenderingContext2D, ivs: IntervalRow[], ln: Extract<Lane, { src: number }>, y: number, color: string) {
      const [i0, i1] = visibleRange(ivs, (v) => v.t0, ln.maxDur);
      for (let i = i0; i < i1; i++) {
        const v = ivs[i];
        const x0 = xOf(v.t0), w = Math.max(1, xOf(v.t1) - x0);
        if (v.kind === "lock_wait" && layers.locks) {
          g2.fillStyle = AMBER; g2.globalAlpha = 0.9; g2.fillRect(x0, y + 27, w, 5); g2.globalAlpha = 1;
        } else if (v.kind === "lock_hold" && layers.locks) {
          g2.fillStyle = VIOLET; g2.fillRect(x0, y + 33, w, 3);
        } else if (v.kind === "ipc_client" && layers.ipc) {
          g2.strokeStyle = color; g2.globalAlpha = 0.9; g2.beginPath(); g2.moveTo(x0, y + 30.5); g2.lineTo(x0 + w, y + 30.5); g2.stroke();
          g2.fillStyle = color; g2.fillRect(x0, y + 27, 1, 7); g2.fillRect(x0 + w - 1, y + 27, 1, 7); g2.globalAlpha = 1;
        } else if (v.kind === "ipc_server" && layers.ipc) {
          g2.fillStyle = color; g2.globalAlpha = 0.8; g2.fillRect(x0, y + 8, w, 13); g2.globalAlpha = 1;
        } else if (v.kind === "hog" && layers.jobs) {
          g2.fillStyle = LOAD_COLOR; g2.globalAlpha = 0.55; g2.fillRect(x0, y + 8, w, 13); g2.globalAlpha = 1;
          if (w > 8) { g2.strokeStyle = "rgba(242,245,250,0.12)"; g2.beginPath(); for (let k = Math.ceil(x0 / 6) * 6; k < x0 + w; k += 6) { g2.moveTo(k, y + 21); g2.lineTo(Math.min(k + 6, x0 + w), y + 8); } g2.stroke(); }
        }
      }
    }
    function drawKernel(g2: CanvasRenderingContext2D, segs: KSeg[], y: number, h: number, maxDur: number) {
      const [i0, i1] = visibleRange(segs, (s) => s.t0, maxDur);
      let lastX = -1;
      for (let i = i0; i < i1; i++) {
        const s = segs[i];
        const x0 = xOf(s.t0), w = xOf(s.t1) - x0;
        if (w < 0.35 && x0 < lastX + 0.5 && s.state !== "RUNNING") continue;
        const c = STATE_COLORS[s.state] ?? "#475569";
        if (s.state === "RUNNING") { g2.fillStyle = c; g2.fillRect(x0, y + 3, Math.max(0.8, w), h - 6); lastX = x0 + w; }
        else if (s.state === "READY") { g2.fillStyle = c; g2.globalAlpha = 0.85; g2.fillRect(x0, y + h / 2 - 3, Math.max(0.8, w), 6); g2.globalAlpha = 1; }
        else if (s.state === "MUTEX" || s.state === "SEM" || s.state === "CONDVAR") { g2.fillStyle = c; g2.fillRect(x0, y + h / 2 - 2, Math.max(0.8, w), 4); }
        else if (s.state === "SEND" || s.state === "REPLY") { g2.fillStyle = c; g2.fillRect(x0, y + h / 2 - 1, Math.max(0.8, w), 2); }
        else { g2.fillStyle = "rgba(145,160,178,0.16)"; g2.fillRect(x0, y + h / 2, Math.max(0.5, w), 1); }
      }
    }
  }, [ix, lanes, laneY, width, totalH, view, xOf, tOf, plotW, ws.selection, ws.highlight, hover, layers, fontsReady]);

  // ---------------- hit testing ----------------
  const hit = useCallback((x: number, y: number): Inspectable | null => {
    const li = laneY.findIndex((ly, i) => y >= ly && y < ly + lanes[i].h);
    if (li < 0) return null;
    const ln = lanes[li];
    const t = tOf(x);
    const tol = ((view.t1 - view.t0) / plotW) * 3;
    const yy = y - laneY[li];
    if (ln.kind === "header") return null;
    if (ln.kind === "kthread") {
      const segs = ix.ksegsByThread.get(ln.thr) ?? [];
      const i = lowerBound(segs, t - ln.maxDur, (s) => s.t0);
      let best: KSeg | null = null;
      for (let k = i; k < segs.length && segs[k].t0 <= t + tol; k++) if (segs[k].t0 - tol <= t && segs[k].t1 + tol >= t) { if (!best || segs[k].t1 - segs[k].t0 < best.t1 - best.t0) best = segs[k]; }
      return best ? { kind: "kseg", seg: best } : null;
    }
    const ivs = ix.intervalsBySrc.get(ln.src) ?? [];
    const wantSmall = ln.kind === "periodic" ? yy > 25 : true;
    if (wantSmall) {
      const i = lowerBound(ivs, t - ln.maxDur, (v) => v.t0);
      let best: IntervalRow | null = null;
      for (let k = i; k < ivs.length && ivs[k].t0 <= t + tol; k++) {
        const v = ivs[k];
        if (v.t0 - tol <= t && v.t1 + tol >= t && (!best || v.t1 - v.t0 < best.t1 - best.t0)) best = v;
      }
      if (best && (ln.kind !== "periodic" || ["lock_wait", "lock_hold", "ipc_client"].includes(best.kind))) return { kind: "interval", iv: best };
    }
    if (ln.kind === "periodic") {
      const jobs = ix.jobs.get(ln.src) ?? [];
      const i = lowerBound(jobs, t - ln.maxDur, (j) => j.release);
      for (let k = i; k < jobs.length && jobs[k].release <= t + tol; k++) if (jobs[k].release - tol <= t && jobs[k].end + tol >= t) return { kind: "job", job: jobs[k] };
    }
    return null;
  }, [laneY, lanes, tOf, view, plotW, ix]);

  const describeHit = (h: Inspectable) => {
    if (h.kind === "job") return <><b>{ix.srcById.get(h.job.src)?.name} · job {h.job.job}</b>{h.job.miss && <span className="c-red"> · MISSED</span>}<div className="mono muted">response {fmtDur(h.job.end - h.job.release)} · wake {fmtDur(h.job.start - h.job.release)}</div></>;
    if (h.kind === "interval") return <><b>{h.iv.kind.replace("_", " ")}</b> · {ix.srcById.get(h.iv.src)?.name}<div className="mono muted">{fmtDur(h.iv.t1 - h.iv.t0)}</div></>;
    if (h.kind === "kseg") return <><b>{h.seg.state}</b> · {ix.kthreads[h.seg.thr]?.name}<div className="mono muted">{fmtDur(h.seg.t1 - h.seg.t0)} · CPU {h.seg.cpu}</div></>;
    return null;
  };

  // ---------------- interaction ----------------
  const setView = ws.setView;
  const clampView = useCallback((t0: number, t1: number) => {
    const minSpan = 2_000;
    let span = Math.max(minSpan, t1 - t0);
    const maxSpan = (full.t1 - full.t0) * 1.5;
    span = Math.min(span, maxSpan);
    let a = t0, b = t0 + span;
    const lo = full.t0 - span * 0.25, hi = full.t1 + span * 0.25;
    if (a < lo) { a = lo; b = a + span; }
    if (b > hi) { b = hi; a = b - span; }
    setView({ t0: a, t1: b });
  }, [full, setView]);

  const zoomAt = useCallback((x: number, factor: number) => {
    const t = tOf(Math.max(GUTTER, x));
    clampView(t - (t - view.t0) * factor, t + (view.t1 - t) * factor);
  }, [tOf, view, clampView]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const dt = (e.deltaX / plotW) * (view.t1 - view.t0);
        clampView(view.t0 + dt, view.t1 + dt);
      } else {
        zoomAt(e.clientX - r.left, Math.exp(e.deltaY * 0.0022));
      }
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  }, [zoomAt, clampView, view, plotW]);

  const episodeNav = (dir: number) => {
    const hl = ws.highlight;
    if (!hl || !hl.finding.episodes.length) return ws.toast("No finding highlighted. Open one from Engineering Intelligence.");
    const n = hl.finding.episodes.length;
    ws.showFinding(hl.finding, (hl.index + dir + n) % n);
  };
  const missNav = (dir: number) => {
    const ms = ix.misses;
    if (!ms.length) return ws.toast("No deadline misses in this session.");
    const mid = (view.t0 + view.t1) / 2;
    const k = dir > 0 ? ms.findIndex((m) => m.release > mid + 1) : [...ms].reverse().findIndex((m) => m.release < mid - 1);
    const m = dir > 0 ? ms[k < 0 ? 0 : k] : ms[k < 0 ? ms.length - 1 : ms.length - 1 - k];
    ws.focus({ t0: m.release, t1: m.end }, { pad: 4 });
    ws.inspect({ kind: "job", job: m });
  };

  const onKey = (e: React.KeyboardEvent) => {
    const span = view.t1 - view.t0;
    const k = e.key;
    if (k === "+" || k === "=") zoomAt(GUTTER + plotW / 2, 0.6);
    else if (k === "-" || k === "_") zoomAt(GUTTER + plotW / 2, 1.6);
    else if (k === "ArrowLeft") clampView(view.t0 - span * 0.2, view.t1 - span * 0.2);
    else if (k === "ArrowRight") clampView(view.t0 + span * 0.2, view.t1 + span * 0.2);
    else if (k === "0") setView(null);
    else if (k === "f" || k === "F") { if (ws.selection) clampView(ws.selection.t0 - (ws.selection.t1 - ws.selection.t0) * 0.1, ws.selection.t1 + (ws.selection.t1 - ws.selection.t0) * 0.1); }
    else if (k === "[") missNav(-1);
    else if (k === "]") missNav(1);
    else if (k === ",") episodeNav(-1);
    else if (k === ".") episodeNav(1);
    else if (k === "Escape") { ws.setSelection(null); ws.inspect(null); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div ref={wrap} className="tl-wrap" tabIndex={0} onKeyDown={onKey} aria-label="Execution timeline. Wheel to zoom, drag to pan, shift-drag to select.">
      <canvas
        ref={canvas}
        className={`tl-canvas ${drag.current?.mode === "pan" && drag.current.moved ? "panning" : ""}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          (e.target as Element).setPointerCapture(e.pointerId);
          const p = local(e);
          drag.current = { x: p.x, t0: view.t0, t1: view.t1, mode: e.shiftKey ? "select" : "pan", moved: false, anchor: tOf(p.x) };
          wrap.current?.focus({ preventScroll: true });
        }}
        onPointerMove={(e) => {
          const p = local(e);
          setHover(p);
          const d = drag.current;
          if (d) {
            if (Math.abs(p.x - d.x) > 3) d.moved = true;
            if (!d.moved) return;
            if (d.mode === "pan") {
              const dt = ((p.x - d.x) / plotW) * (d.t1 - d.t0);
              clampView(d.t0 - dt, d.t1 - dt);
            } else {
              const t = tOf(Math.max(GUTTER, p.x));
              ws.setSelection({ t0: Math.min(d.anchor, t), t1: Math.max(d.anchor, t) });
            }
            tip.hide();
            return;
          }
          const h = p.x > GUTTER ? hit(p.x, p.y) : null;
          if (h) tip.show(e.clientX, e.clientY, describeHit(h)); else tip.hide();
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved) {
            const p = local(e);
            if (p.x > GUTTER) ws.inspect(hit(p.x, p.y));
          }
        }}
        onPointerLeave={() => { setHover(null); tip.hide(); }}
        onDoubleClick={(e) => {
          const p = local(e);
          const h = hit(p.x, p.y);
          if (h) {
            const [a, b] = h.kind === "job" ? [h.job.release, h.job.end] : h.kind === "interval" ? [h.iv.t0, h.iv.t1] : h.kind === "kseg" ? [h.seg.t0, h.seg.t1] : [0, 0];
            const span = Math.max(b - a, 5_000);
            clampView(a - span, b + span);
          } else zoomAt(p.x, 0.5);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const p = local(e);
          const h = hit(p.x, p.y);
          const t = tOf(p.x);
          const items = [] as Parameters<typeof menu.open>[2];
          if (h) {
            const [a, b] = h.kind === "job" ? [h.job.release, h.job.end] : h.kind === "interval" ? [h.iv.t0, h.iv.t1] : h.kind === "kseg" ? [h.seg.t0, h.seg.t1] : [t, t];
            items.push({ label: "Inspect", onClick: () => ws.inspect(h) });
            items.push({ label: "Zoom to item", hint: "dbl-click", onClick: () => { const s = Math.max(b - a, 5000); clampView(a - s, b + s); } });
            items.push({ label: "Select item's time range", onClick: () => ws.setSelection({ t0: a, t1: b }) });
            items.push({ label: "Show events in Trace Explorer", onClick: () => { ws.setSelection({ t0: a, t1: b }); ws.navigate("trace"); } });
            items.push({ label: "Copy reference", onClick: () => { copyText(refText(h)).then((ok) => ws.toast(ok ? "Reference copied" : "Copying was blocked by the browser", ok ? "info" : "warn")); } });
            items.push("sep");
          }
          items.push({ label: "Zoom in here", hint: "+", onClick: () => zoomAt(p.x, 0.5) });
          items.push({ label: "Zoom out", hint: "−", onClick: () => zoomAt(p.x, 2) });
          items.push({ label: "Fit whole capture", hint: "0", onClick: () => setView(null) });
          if (ws.selection) items.push({ label: "Clear selection", hint: "Esc", onClick: () => ws.setSelection(null) });
          menu.open(e.clientX, e.clientY, items);
        }}
      />
      {tip.node}
      {menu.node}
    </div>
  );

  function refText(h: Inspectable): string {
    if (h.kind === "job") return `${ix.srcById.get(h.job.src)?.name} job ${h.job.job} (src ${h.job.src} seq ${h.job.seq0}..${h.job.seq1}) @ ${fmtTime(h.job.release)}`;
    if (h.kind === "interval") return `${h.iv.kind} src ${h.iv.src} seq ${h.iv.seq0}..${h.iv.seq1} @ ${fmtTime(h.iv.t0)} dur ${fmtDur(h.iv.t1 - h.iv.t0)}`;
    if (h.kind === "kseg") return `kernel ${h.seg.state} ${ix.kthreads[h.seg.thr]?.name} @ ${fmtTime(h.seg.t0)} dur ${fmtDur(h.seg.t1 - h.seg.t0)}`;
    return "";
  }
}

/** Overview strip: whole capture, miss density, finding episodes, current window. */
export function Overview({ ix }: { ix: SessionIndex }) {
  const ws = useWS();
  const c = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(800);
  const box = useRef<HTMLDivElement>(null);
  const H = 44;
  const full = useMemo(() => ({ t0: -ix.duration * 0.01, t1: ix.duration * 1.01 }), [ix]);
  useEffect(() => {
    const ro = new ResizeObserver((e) => setW(Math.floor(e[0].contentRect.width)));
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const cv = c.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = H * dpr; cv.style.width = `${w}px`; cv.style.height = `${H}px`;
    const g = cv.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, H);
    const x = (t: number) => ((t - full.t0) / (full.t1 - full.t0)) * w;
    // job density per pixel column for highest-priority periodic task
    const bins = new Float32Array(w);
    ix.sources.filter((s) => s.role === "periodic").forEach((s) => (ix.jobs.get(s.src) ?? []).forEach((j) => { const b = Math.floor(x(j.start)); if (b >= 0 && b < w) bins[b] += (j.end - j.start); }));
    let mx = 0; bins.forEach((v) => (mx = Math.max(mx, v)));
    g.fillStyle = "rgba(0,217,255,0.35)";
    for (let i = 0; i < w; i++) if (bins[i]) { const h = Math.max(1, (bins[i] / mx) * (H - 16)); g.fillRect(i, H - 4 - h, 1, h); }
    if (ws.highlight) { g.fillStyle = "rgba(167,139,250,0.55)"; ws.highlight.finding.episodes.forEach((ep) => g.fillRect(x(ep.t0), 2, Math.max(1, x(ep.t1) - x(ep.t0)), 6)); }
    g.fillStyle = RED;
    ix.misses.forEach((m) => g.fillRect(Math.floor(x(m.release)), H - 4, 1, 4));
    const v = ws.view ?? full;
    const x0 = Math.max(0, x(v.t0)), x1 = Math.min(w, x(v.t1));
    g.fillStyle = "rgba(242,245,250,0.06)"; g.fillRect(x0, 0, Math.max(2, x1 - x0), H);
    g.strokeStyle = "rgba(242,245,250,0.6)"; g.strokeRect(x0 + 0.5, 0.5, Math.max(2, x1 - x0) - 1, H - 1);
  }, [w, ix, ws.view, ws.highlight, full]);

  const move = (clientX: number) => {
    const r = c.current!.getBoundingClientRect();
    const t = full.t0 + ((clientX - r.left) / w) * (full.t1 - full.t0);
    const v = ws.view ?? full;
    const span = v.t1 - v.t0;
    ws.setView(span >= full.t1 - full.t0 ? null : { t0: t - span / 2, t1: t + span / 2 });
  };
  return (
    <div ref={box} style={{ width: "100%" }}>
      <canvas ref={c} style={{ display: "block", cursor: "pointer" }} aria-label="Capture overview; click to move the view"
        onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); move(e.clientX); }}
        onPointerMove={(e) => { if (e.buttons === 1) move(e.clientX); }} />
    </div>
  );
}
