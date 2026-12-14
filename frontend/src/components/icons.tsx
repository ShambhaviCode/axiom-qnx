// Custom AXIOM iconography: 18px grid, 1.5px strokes, square caps.
import type { PageId } from "../hooks/useWorkspace";

const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "square" as const };

export function NavIcon({ id }: { id: PageId }) {
  const s = { width: 18, height: 18, viewBox: "0 0 18 18" };
  switch (id) {
    case "command":
      return (<svg {...s}><rect x="2" y="2" width="6" height="6" {...P} /><rect x="10" y="2" width="6" height="4" {...P} /><rect x="10" y="8" width="6" height="8" {...P} /><rect x="2" y="10" width="6" height="6" {...P} /></svg>);
    case "observatory":
      return (<svg {...s}><path d="M2 4h8M5 9h11M2 14h6" {...P} /><path d="M12 2v14" {...P} stroke="var(--cyan)" /></svg>);
    case "scheduler":
      return (<svg {...s}><path d="M3 15V9M7 15V5M11 15V11M15 15V3" {...P} /></svg>);
    case "ipc":
      return (<svg {...s}><circle cx="4" cy="5" r="2" {...P} /><circle cx="4" cy="13" r="2" {...P} /><rect x="12" y="7" width="4" height="4" {...P} /><path d="M6 5.8L12 8.5M6 12.2L12 9.5" {...P} /></svg>);
    case "timing":
      return (<svg {...s}><path d="M2 15h14" {...P} /><path d="M3 15V12M6 15V7M9 15V4M12 15V9M15 15V13" {...P} /></svg>);
    case "trace":
      return (<svg {...s}><path d="M2 3h14M2 7h14M2 11h9M2 15h11" {...P} /></svg>);
    case "benchmark":
      return (<svg {...s}><path d="M2 14L7 9l3 3 6-7" {...P} /><path d="M2 16h14" {...P} /></svg>);
    case "intelligence":
      return (<svg {...s}><path d="M9 2l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" {...P} /></svg>);
  }
}

export function Icon({ name, size = 14 }: { name: "search" | "upload" | "download" | "close" | "jump" | "zoomin" | "zoomout" | "fit" | "link" | "chev" | "copy" | "play" | "kbd"; size?: number }) {
  const s = { width: size, height: size, viewBox: "0 0 16 16" };
  const p = { ...P, strokeWidth: 1.4 };
  switch (name) {
    case "search": return <svg {...s}><circle cx="7" cy="7" r="4.5" {...p} /><path d="M10.5 10.5L14 14" {...p} /></svg>;
    case "upload": return <svg {...s}><path d="M8 11V2M4.5 5.5L8 2l3.5 3.5M2 14h12" {...p} /></svg>;
    case "download": return <svg {...s}><path d="M8 2v9M4.5 7.5L8 11l3.5-3.5M2 14h12" {...p} /></svg>;
    case "close": return <svg {...s}><path d="M3 3l10 10M13 3L3 13" {...p} /></svg>;
    case "jump": return <svg {...s}><path d="M3 13L13 3M6 3h7v7" {...p} /></svg>;
    case "zoomin": return <svg {...s}><circle cx="7" cy="7" r="4.5" {...p} /><path d="M10.5 10.5L14 14M5 7h4M7 5v4" {...p} /></svg>;
    case "zoomout": return <svg {...s}><circle cx="7" cy="7" r="4.5" {...p} /><path d="M10.5 10.5L14 14M5 7h4" {...p} /></svg>;
    case "fit": return <svg {...s}><path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3" {...p} /></svg>;
    case "link": return <svg {...s}><path d="M7 9l2-2M6 5l1-1a2.8 2.8 0 014 4l-1 1M10 11l-1 1a2.8 2.8 0 01-4-4l1-1" {...p} /></svg>;
    case "chev": return <svg {...s}><path d="M6 4l4 4-4 4" {...p} /></svg>;
    case "copy": return <svg {...s}><rect x="5" y="5" width="9" height="9" {...p} /><path d="M2 11V2h9" {...p} /></svg>;
    case "play": return <svg {...s}><path d="M4 2.5l9 5.5-9 5.5z" {...p} /></svg>;
    case "kbd": return <svg {...s}><rect x="1.5" y="4" width="13" height="8" {...p} /><path d="M4 7h1M7 7h1M10 7h2M5 9.5h6" {...p} /></svg>;
  }
}

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="AXIOM">
      <rect x="0.5" y="0.5" width="63" height="63" rx="14" fill="#080B12" stroke="#1E2A3A" />
      <path d="M6 39 H58" stroke="#3B4B60" strokeWidth="2" />
      <path d="M15 51 L32 13 L49 51" fill="none" stroke="#F2F5FA" strokeWidth="5.5" strokeLinejoin="miter" />
      <path d="M22.5 39 H41.5" stroke="#F2F5FA" strokeWidth="2" />
      <rect x="28" y="35" width="8" height="8" fill="#00D9FF" />
    </svg>
  );
}

export function Wordmark({ height = 40, fg = "#F2F5FA", accent = "#00D9FF" }: { height?: number; fg?: string; accent?: string }) {
  // Same construction as brand/axiom-wordmark.svg (tools/brand.py).
  return (
    <svg height={height} viewBox="-4 -4 223 56" aria-label="AXIOM" style={{ overflow: "visible" }}>
      <g fill="none" stroke={fg} strokeWidth="7">
        <path d="M0 48 L17 0 L34 48" strokeMiterlimit={10} />
        <path d="M47 0 L79 48 M79 0 L47 48" />
        <path d="M95.5 0 L95.5 48" />
        <circle cx="136" cy="24" r="20.5" />
        <path d="M176.5 48 L176.5 2 L194 30 L211.5 2 L211.5 48" strokeMiterlimit={10} />
      </g>
      <rect x="11" y="31" width="12" height="5" fill={accent} />
      <rect x="58.5" y="19.5" width="9" height="9" fill={accent} />
    </svg>
  );
}
