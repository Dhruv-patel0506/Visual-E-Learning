// Transparent full-screen canvas. Two layers:
//  1. AI layer (SVG + KaTeX): streamed canvas_actions drawn as natural ink strokes (perfect-freehand) that
//     "write themselves" in sync with the narration clock (elapsed ms from useAudioSync).
//  2. Whiteboard: the teacher's own pen (pressure-aware, perfect-freehand) over any app when draw mode is on (Alt+D).
import katex from "katex";
import "katex/dist/katex.min.css";
import { getStroke } from "perfect-freehand";
import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { LocatedTarget } from "../hooks/useWebSocketTutor";
import type { TimelineStep } from "../types/visualSchema";

type Pt = [number, number];
type Action = TimelineStep["canvas_actions"] extends (infer A)[] | undefined ? A : never;

const PALETTE: Record<string, string> = {
  ink: "#eaf1ff", blue: "#5aa9ff", red: "#ff5a6e", green: "#3ddc97", orange: "#ffb547",
  violet: "#a78bfa", yellow: "#ffe066", white: "#ffffff",
};
const DRAW_MS = 700; // how long one stroke takes to "write"

function seeded(id: string) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

function line(a: Pt, b: Pt, rnd: () => number, n = 24): Pt[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = -(b[1] - a[1]) / (len || 1), ny = (b[0] - a[0]) / (len || 1);
  const bow = (rnd() - 0.5) * Math.min(18, len * 0.04);
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1), s = Math.sin(Math.PI * t) * bow;
    return [a[0] + (b[0] - a[0]) * t + nx * s, a[1] + (b[1] - a[1]) * t + ny * s] as Pt;
  });
}

function ellipse(x: number, y: number, w: number, h: number, rnd: () => number): Pt[] {
  const cx = x + w / 2, cy = y + h / 2, start = rnd() * Math.PI * 2;
  return Array.from({ length: 64 }, (_, i) => {
    const t = start + (i / 63) * Math.PI * 2.12; // slight overshoot, like a real pen
    const wob = 1 + (rnd() - 0.5) * 0.04;
    return [cx + (w / 2 + 6) * Math.cos(t) * wob, cy + (h / 2 + 6) * Math.sin(t) * wob] as Pt;
  });
}

function rect(x: number, y: number, w: number, h: number, rnd: () => number): Pt[] {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + 2]].flatMap((p, i, a) =>
    i === 0 ? [] : line(a[i - 1] as Pt, p as Pt, rnd, 10));
}

function diamond(cx: number, cy: number, w: number, h: number, rnd: () => number): Pt[] {
  const p: Pt[] = [[cx, cy - h / 2], [cx + w / 2, cy], [cx, cy + h / 2], [cx - w / 2, cy], [cx, cy - h / 2]];
  return p.flatMap((q, i) => (i === 0 ? [] : line(p[i - 1], q, rnd, 10)));
}

function arrowHead(from: Pt, to: Pt): Pt[][] {
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]), L = 16;
  return [-0.45, 0.45].map((d) => [to, [to[0] - L * Math.cos(ang + d), to[1] - L * Math.sin(ang + d)] as Pt]);
}

function strokePath(points: Pt[], progress: number, size = 5): string {
  const n = Math.max(2, Math.ceil(points.length * Math.min(1, progress)));
  return outlinePath(getStroke(points.slice(0, n), { size, thinning: 0.45, smoothing: 0.6, streamline: 0.4, last: progress >= 1 }));
}

function outlinePath(outline: number[][]): string {
  if (!outline.length) return "";
  const d = outline.reduce((acc, [x0, y0], i, arr) => {
    const [x1, y1] = arr[(i + 1) % arr.length];
    acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    return acc;
  }, ["M", ...outline[0], "Q"] as (string | number)[]);
  return d.join(" ") + " Z";
}

function Ink({ points, progress, color, size }: { points: Pt[]; progress: number; color: string; size?: number }) {
  if (progress <= 0) return null;
  return <path d={strokePath(points, progress, size)} fill={color} />;
}

function Label({ at, text, color, progress }: { at: Pt; text: string; color: string; progress: number }) {
  if (!text || progress <= 0) return null;
  return <text x={at[0]} y={at[1]} className="ink-label" fill={color} opacity={Math.min(1, progress * 1.5)}>{text}</text>;
}

interface Props {
  steps: TimelineStep[];
  current: number;
  elapsed: number;
  targets: LocatedTarget[];
  drawMode: boolean;
  clearToken: number;
  onDrawDone: () => void;
}

const PENS = ["#ffe066", "#ff5a6e", "#5aa9ff", "#3ddc97", "#ffffff"];
interface Stroke { color: string; size: number; pts: number[][]; pen: boolean }

/** The teacher's whiteboard over any app: draw with mouse, touch or pen (real pressure on a stylus). */
function Whiteboard({ active, clearToken, onDone }: { active: boolean; clearToken: number; onDone: () => void }) {
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [live, setLive] = useState<Stroke | null>(null);
  const [color, setColor] = useState(PENS[0]);
  const [width, setWidth] = useState(6);
  useEffect(() => { if (clearToken) setStrokes([]); }, [clearToken]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") setStrokes((s) => s.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
  const point = (e: ReactPointerEvent) => [e.clientX, e.clientY, e.pressure || 0.5];
  const path = (s: Stroke, last: boolean) => outlinePath(getStroke(s.pts, {
    size: s.size, thinning: 0.55, smoothing: 0.5, streamline: 0.45, simulatePressure: !s.pen, last }));
  return (
    <>
      <svg className={`annotate ${active ? "on" : ""}`} width="100%" height="100%"
        onPointerDown={(e) => {
          if (!active || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setLive({ color, size: width, pts: [point(e)], pen: e.pointerType === "pen" });
        }}
        onPointerMove={(e) => live && setLive({ ...live, pts: [...live.pts, point(e)] })}
        onPointerUp={() => { if (live) setStrokes((s) => [...s, live]); setLive(null); }}>
        {strokes.map((s, i) => <path key={i} d={path(s, true)} fill={s.color} />)}
        {live && <path d={path(live, false)} fill={live.color} />}
      </svg>
      {active && (
        <div className="pen-bar panel" role="toolbar" aria-label="Whiteboard">
          {PENS.map((c) => <button key={c} className={`swatch ${c === color ? "on" : ""}`} style={{ background: c }}
            onClick={() => setColor(c)} aria-label={`Pen colour ${c}`} />)}
          <select value={width} onChange={(e) => setWidth(Number(e.target.value))} aria-label="Pen size">
            <option value={3}>Fine</option><option value={6}>Medium</option><option value={12}>Marker</option>
          </select>
          <button className="icon" onClick={() => setStrokes((s) => s.slice(0, -1))} title="Undo (Ctrl+Z)">↶</button>
          <button className="icon" onClick={() => setStrokes([])} title="Clear (Alt+C)">🗑</button>
          <button className="btn" onClick={onDone}>Done (Alt+D)</button>
        </div>
      )}
    </>
  );
}

export default function OverlayCanvas2D({ steps, current, elapsed, targets, drawMode, clearToken, onDrawDone }: Props) {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  const px = (p: number[]): Pt => [(p[0] / 1000) * size.w, (p[1] / 1000) * size.h];
  const boxPx = (b: number[]) => { // [ymin, xmin, ymax, xmax]
    const [x0, y0] = px([b[1], b[0]]), [x1, y1] = px([b[3], b[2]]);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };

  const visible = useMemo(() => steps.filter((_, i) => i <= current), [steps, current]);
  const latex: { key: string; at: Pt; html: string; color: string; size: string; opacity: number }[] = [];

  const svg = visible.flatMap((step, si) => {
    const isCurrent = si === current;
    const fade = isCurrent ? 1 : 0.32;
    const nodes = new Map<string, { at: Pt; at_ms: number }>();
    (step.canvas_actions ?? []).forEach((a) => { if (a.type === "flowchart_node") nodes.set(a.id, { at: px(a.at), at_ms: a.at_ms ?? 0 }); });
    return (step.canvas_actions ?? []).map((a: Action) => {
      const prog = isCurrent ? Math.max(0, Math.min(1, (elapsed - (a.at_ms ?? 0)) / DRAW_MS)) : 1;
      const color = PALETTE[a.color ?? "blue"];
      const rnd = seeded(`${step.index}:${a.id}`);
      const key = `${step.index}:${a.id}`;
      switch (a.type) {
        case "draw_arrow": {
          const s = px(a.start), e = px(a.end);
          return <g key={key} opacity={fade}>
            <Ink points={line(s, e, rnd)} progress={prog} color={color} />
            {arrowHead(s, e).map((h, i) => <Ink key={i} points={h} progress={(prog - 0.85) / 0.15} color={color} />)}
            <Label at={[(s[0] + e[0]) / 2 + 8, (s[1] + e[1]) / 2 - 10]} text={a.label ?? ""} color={color} progress={prog} />
          </g>;
        }
        case "circle_region": {
          const b = boxPx(a.box);
          return <g key={key} opacity={fade}><Ink points={ellipse(b.x, b.y, b.w, b.h, rnd)} progress={prog} color={color} />
            <Label at={[b.x + b.w + 14, b.y]} text={a.label ?? ""} color={color} progress={prog} /></g>;
        }
        case "highlight_box": {
          const b = boxPx(a.box);
          return <g key={key} opacity={fade}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={6} fill={color} opacity={0.16 * Math.min(1, prog * 2)} />
            <Ink points={rect(b.x, b.y, b.w, b.h, rnd)} progress={prog} color={color} size={3.5} />
            <Label at={[b.x, b.y - 10]} text={a.label ?? ""} color={color} progress={prog} /></g>;
        }
        case "freehand_stroke":
          return <g key={key} opacity={fade}><Ink points={a.points.map(px)} progress={prog} color={color} /></g>;
        case "latex_equation": {
          const html = katex.renderToString(a.latex, { throwOnError: false, displayMode: true, trust: false, strict: "ignore" });
          latex.push({ key, at: px(a.at), html, color, size: a.size ?? "l", opacity: fade * Math.min(1, prog * 1.4) });
          return null;
        }
        case "flowchart_node": {
          const at = px(a.at), w = Math.max(120, a.text.length * 9 + 30), h = 52;
          const shape = a.shape === "ellipse" ? ellipse(at[0] - w / 2, at[1] - h / 2, w, h, rnd)
            : a.shape === "diamond" ? diamond(at[0], at[1], w * 1.15, h * 1.5, rnd)
            : rect(at[0] - w / 2, at[1] - h / 2, w, h, rnd);
          const edges = (a.connects_to ?? []).filter((t) => nodes.has(t)).map((t) => {
            const to = nodes.get(t)!;
            const ep = isCurrent ? Math.max(0, Math.min(1, (elapsed - Math.max(a.at_ms ?? 0, to.at_ms) - DRAW_MS) / DRAW_MS)) : 1;
            const s = towards(at, to.at, w / 2 + 6), e = towards(to.at, at, 70);
            return <g key={t}><Ink points={line(s, e, seeded(key + t))} progress={ep} color={PALETTE.ink} size={3.5} />
              {arrowHead(s, e).map((hd, i) => <Ink key={i} points={hd} progress={(ep - 0.85) / 0.15} color={PALETTE.ink} size={3.5} />)}</g>;
          });
          return <g key={key} opacity={fade}>
            <path d={`M${at[0] - w / 2},${at[1] - h / 2} h${w} v${h} h${-w} Z`} fill="rgba(12,16,28,.55)" opacity={prog > 0.6 ? 1 : 0}
              style={{ display: a.shape === "rectangle" || !a.shape ? "inline" : "none" }} />
            <Ink points={shape} progress={prog} color={color} size={3.5} />
            <text x={at[0]} y={at[1] + 6} textAnchor="middle" className="ink-node" opacity={prog > 0.5 ? 1 : 0}>{a.text}</text>
            {edges}
          </g>;
        }
        default:
          return null;
      }
    });
  });

  return (
    <div className="overlay-root">
      <svg className="ai-layer" width={size.w} height={size.h} aria-hidden="true">
        <defs><filter id="halo"><feDropShadow dx="0" dy="0" stdDeviation="2.2" floodColor="#000" floodOpacity="0.75" /></filter></defs>
        <g filter="url(#halo)">
          {svg}
          {targets.map((t, i) => <TargetMark key={i} t={t} />)}
        </g>
      </svg>
      {latex.map((l) => (
        <div key={l.key} className={`latex latex-${l.size}`} style={{ left: l.at[0], top: l.at[1], color: l.color, opacity: l.opacity }}
          dangerouslySetInnerHTML={{ __html: l.html }} />
      ))}
      <Whiteboard active={drawMode} clearToken={clearToken} onDone={onDrawDone} />
    </div>
  );
}

function towards(from: Pt, to: Pt, dist: number): Pt {
  const d = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  return [from[0] + ((to[0] - from[0]) / d) * dist, from[1] + ((to[1] - from[1]) / d) * dist];
}

function TargetMark({ t }: { t: LocatedTarget }) {
  const { x, y, width: w, height: h } = t.dip;
  const rnd = seeded(t.label);
  const color = PALETTE.red;
  return <g>
    {t.action === "highlight"
      ? <><rect x={x} y={y} width={w} height={h} rx={6} fill={color} opacity={0.18} /><Ink points={rect(x, y, w, h, rnd)} progress={1} color={color} size={3.5} /></>
      : t.action === "arrow"
        ? <><Ink points={line([x - 140, y - 90], [x - 6, y - 4], rnd)} progress={1} color={color} />
          {arrowHead([x - 140, y - 90], [x - 6, y - 4]).map((p, i) => <Ink key={i} points={p} progress={1} color={color} />)}</>
        : <Ink points={ellipse(x, y, w, h, rnd)} progress={1} color={color} />}
    <text x={x + w + 16} y={y + 18} className="ink-label" fill={color}>{t.label}</text>
    {t.note ? <text x={x + w + 16} y={y + 42} className="ink-note">{t.note}</text> : null}
  </g>;
}
