// Draws a Live Explainer scene up to a narration step: elements appear at their step and are drawn in (hand-drawn
// look), "flow" lines animate, focused elements glow, a code listing highlights the running line with the variables
// beside it, and the narration is shown as a caption. Everything is React SVG/text: model text is never markup.
import type { ReactNode } from "react";
import { PALETTE } from "../../shared/draw.ts";
import type { Scene, SketchElement } from "../../shared/sketch.ts";
import { Overlay3D } from "./Overlay3D.tsx";

const C = (c: string) => PALETTE[c as keyof typeof PALETTE] ?? PALETTE.ink;
const FONT = { sm: 15, md: 19, lg: 26 } as const;

/** Points -> path: straight segments, or a smooth curve through them (Catmull-Rom as cubic Béziers). */
function line(p: [number, number][], curve: boolean): string {
  if (!curve || p.length < 3) return `M${p.map(([x, y]) => `${x},${y}`).join(" L")}`;
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, e] = [p[i - 1] ?? p[i], p[i], p[i + 1], p[i + 2] ?? p[i + 1]];
    d += ` C${b[0] + (c[0] - a[0]) / 6},${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6},${c[1] - (e[1] - b[1]) / 6} ${c[0]},${c[1]}`;
  }
  return d;
}
function head([x1, y1]: number[], [x2, y2]: number[]): string {
  const a = Math.atan2(y2 - y1, x2 - x1), s = 13;
  return `${x2},${y2} ${x2 - s * Math.cos(a - 0.45)},${y2 - s * Math.sin(a - 0.45)} ${x2 - s * Math.cos(a + 0.45)},${y2 - s * Math.sin(a + 0.45)}`;
}
/** Text, nudged inside the board when the model placed it too close to an edge (width estimated from its length). */
function Txt({ x, y, children, size = 19, color = PALETTE.ink, anchor = "middle", bold = false, mono = false }:
  { x: number; y: number; children: ReactNode; size?: number; color?: string; anchor?: "start" | "middle" | "end"; bold?: boolean; mono?: boolean }) {
  const w = typeof children === "string" ? Math.min(990, children.length * size * 0.55) : 0;
  const lo = anchor === "middle" ? w / 2 : anchor === "end" ? w : 0, hi = anchor === "middle" ? w / 2 : anchor === "start" ? w : 0;
  x = Math.min(996 - hi, Math.max(4 + lo, x));
  return <text x={x} y={y} fontSize={size} fill={color} textAnchor={anchor} dominantBaseline="middle" fontWeight={bold ? 700 : 400} className={mono ? "mono" : "hand"}
    {...(mono ? {} : { stroke: "#fffdf7", strokeWidth: 5, strokeLinejoin: "round" as const, paintOrder: "stroke" })}>{children}</text>; // a paper halo keeps text readable over lines
}

type Rect = [number, number, number, number];
/** Free-floating labels (not table/code/array cells) move up or down a line when they would cover an earlier one. */
function fitter(taken: Rect[]) {
  return (x: number, y: number, text: string, size: number): [number, number] => {
    const w = Math.min(990, text.length * size * 0.55) / 2, h = size * 0.6;
    for (const dy of [0, 1, -1, 2, -2, 3, -3]) {
      const ny = y + dy * size * 1.25, r: Rect = [x - w, ny - h, x + w, ny + h];
      if (ny < h || ny > 600 - h) continue;
      if (!taken.some((t) => r[0] < t[2] && t[0] < r[2] && r[1] < t[3] && t[1] < r[3])) { taken.push(r); return [x, ny]; }
    }
    return [x, y];
  };
}

function draw(e: SketchElement, line1: number | undefined, fit: ReturnType<typeof fitter>): ReactNode {
  const label = (x: number, y: number, text: string, size: number, color: string, bold = false) => {
    const [lx, ly] = fit(x, y, text, size);
    return <Txt x={lx} y={ly} size={size} color={color} bold={bold}>{text}</Txt>;
  };
  const col = C(e.color), stroke = { stroke: col, strokeWidth: 3, fill: "none", pathLength: 1, className: "ink", filter: "url(#rough)" }; // hand-drawn lines; text stays crisp
  switch (e.kind) {
    case "box": return <>
      <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={10} {...stroke} fill={e.fill ? `${col}22` : "none"} />
      {e.label && label(e.x + e.w / 2, e.y + e.h / 2, e.label, 19, col)}</>;
    case "circle": return <>
      <circle cx={e.x} cy={e.y} r={e.r} {...stroke} fill={e.fill ? `${col}22` : "none"} />
      {e.label && label(e.x, e.y, e.label, 19, col)}</>;
    case "text": return label(e.x, e.y, e.text, FONT[e.size], col, e.size === "lg");
    case "arrow": {
      const d = line(e.points, e.curve), n = e.points.length, mid = e.points[Math.floor((n - 1) / 2)], nx = e.points[Math.ceil((n - 1) / 2)];
      return <>
        <path d={d} {...stroke} />
        {e.flow && <path d={d} stroke={col} strokeWidth={5} fill="none" className="flow" />}
        {e.head && <polygon points={head(e.points[n - 2], e.points[n - 1])} fill={col} className="fade" />}
        {e.label && label((mid[0] + nx[0]) / 2, (mid[1] + nx[1]) / 2 - 14, e.label, 16, col)}</>;
    }
    case "path": return <>
      <path d={e.d} {...stroke} fill={e.fill ? `${col}22` : "none"} />
      {e.flow && <path d={e.d} stroke={col} strokeWidth={5} fill="none" className="flow" />}
      {e.label && e.lx !== undefined && e.ly !== undefined && label(e.lx, e.ly, e.label, 16, col)}</>;
    case "table": {
      const cols = e.columns.length, cw = e.w / cols, rh = 30, top = e.y + (e.title ? 28 : 0);
      return <g className="fade">
        {e.title && <Txt x={e.x + e.w / 2} y={e.y + 12} size={18} bold color={col}>{e.title}</Txt>}
        <rect x={e.x} y={top} width={e.w} height={rh * (e.rows.length + 1)} rx={6} fill="#fff" stroke={col} strokeWidth={2} />
        <rect x={e.x} y={top} width={e.w} height={rh} rx={6} fill={`${col}22`} />
        {e.highlight >= 0 && e.highlight < e.rows.length && <rect x={e.x} y={top + rh * (e.highlight + 1)} width={e.w} height={rh} fill="#fde68a" />}
        {e.columns.map((c, i) => <Txt key={i} x={e.x + cw * i + cw / 2} y={top + rh / 2} size={15} bold>{c}</Txt>)}
        {e.rows.map((r, j) => r.slice(0, cols).map((c, i) => <Txt key={`${j}-${i}`} x={e.x + cw * i + cw / 2} y={top + rh * (j + 1.5)} size={15}>{c}</Txt>))}
      </g>;
    }
    case "code": {
      const lh = 24;
      return <g className="fade">
        <rect x={e.x} y={e.y} width={e.w} height={lh * e.lines.length + 34} rx={8} fill="#111827" />
        <Txt x={e.x + 12} y={e.y + 14} size={12} color="#9ca3af" anchor="start" mono>{e.language}</Txt>
        {line1 && line1 <= e.lines.length && <rect x={e.x + 4} y={e.y + 24 + lh * (line1 - 1)} width={e.w - 8} height={lh} rx={4} fill="#facc1544" stroke="#facc15" />}
        {e.lines.map((l, i) => <g key={i}>
          <Txt x={e.x + 30} y={e.y + 36 + lh * i} size={13} color="#6b7280" anchor="end" mono>{i + 1}</Txt>
          <text x={e.x + 40} y={e.y + 36 + lh * i} fontSize={15} fill="#e5e7eb" dominantBaseline="middle" className="mono" xmlSpace="preserve">{l}</text>
        </g>)}
      </g>;
    }
    case "array": {
      const w = Math.min(64, Math.max(40, ...e.cells.map((c) => c.length * 10 + 16)));
      return <g className="fade">
        {e.label && <Txt x={e.x} y={e.y - 18} size={16} anchor="start" color={col}>{e.label}</Txt>}
        {e.cells.map((c, i) => <g key={i}>
          <rect x={e.x + w * i} y={e.y} width={w} height={40} fill={`${col}18`} stroke={col} strokeWidth={2} />
          <Txt x={e.x + w * i + w / 2} y={e.y + 20} size={16} mono>{c}</Txt>
          {e.index && <Txt x={e.x + w * i + w / 2} y={e.y + 54} size={12} color={PALETTE.muted} mono>{i}</Txt>}
        </g>)}
      </g>;
    }
  }
}

export function SketchStage({ scene, step, show3d = true, caption = true }: { scene: Scene; step: number; show3d?: boolean; caption?: boolean }) {
  const at = Math.min(step, scene.steps.length - 1), s = scene.steps[at], focus = new Set(s.focus);
  const walk = scene.steps.slice(0, at + 1), vars = [...walk].reverse().find((x) => x.vars)?.vars, out = walk.flatMap((x, i) => (x.out && (x.line || x.out !== walk[i - 1]?.out) ? [x.out] : [])); // a repeated caption is not new output
  const fit = fitter([]); // fresh per render, in element order, so labels keep their places from step to step
  const hasCode = scene.elements.some((e) => e.kind === "code" && e.at <= at);
  return (
    <div className="sketch-stage">
      <svg viewBox="0 0 1000 600" className="sketch" role="img" aria-label={`${scene.title}: ${s.say}`}>
          <defs><filter id="rough"><feTurbulence baseFrequency="0.03" numOctaves={2} seed={3} /><feDisplacementMap in="SourceGraphic" scale={2.5} /></filter></defs>
          <rect width={1000} height={600} fill="#fffdf7" />
          {scene.elements.filter((e) => e.at <= at).map((e) =>
            <g key={e.id} className={`el ${e.at === at ? "new" : ""} ${focus.has(e.id) ? "focus" : ""}`}>
              {draw(e, e.kind === "code" ? s.line : undefined, fit)}
            </g>)}
      </svg>
      {show3d && scene.overlay && <div className="board-stack sketch-3d"><Overlay3D overlay={scene.overlay} /></div>}
      {hasCode && (vars || out.length > 0) && <div className="trace small">
        {vars && <table><thead><tr><th>Variable</th><th>Value now</th></tr></thead>
          <tbody>{Object.entries(vars).map(([k, v]) => <tr key={k}><td className="mono">{k}</td><td className="mono">{v}</td></tr>)}</tbody></table>}
        {out.length > 0 && <pre className="mono">{out.join("\n")}</pre>}
        <span className="muted">Values are the AI's walk-through of the code, not a real run: try it yourself.</span>
      </div>}
      {caption && <p className="caption" aria-live="polite">{s.say}</p>}
    </div>
  );
}
