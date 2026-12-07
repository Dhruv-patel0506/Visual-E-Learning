// Draws a Live Explainer scene up to a narration step: elements appear at their step and are drawn in (hand-drawn
// look), "flow" lines animate, focused elements glow, a code listing highlights the running line with the variables
// beside it, and the narration is shown as a caption. Everything is React SVG/text: model text is never markup.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PALETTE } from "../../shared/draw.ts";
import { fitLine, type Scene, type SketchElement, type SketchStep } from "../../shared/sketch.ts";
import { compile } from "../../shared/expr.ts";
import { Overlay3D } from "./Overlay3D.tsx";
import { download, sketchPng } from "./saveBoard.ts";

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

type ChartSpec = Extract<SketchElement, { kind: "chart" }>;
const nice = (v: number) => (Math.abs(v) >= 1000 || (v !== 0 && Math.abs(v) < 0.01) ? v.toExponential(1) : String(Number(v.toPrecision(3))));
/** A chart computed here, not drawn by the AI: axes from the data, the formula sampled, and with "fit" a line that
 *  learns the points by gradient descent while you watch (cost shown falling). Click to replay. */
function Chart({ e, play }: { e: ChartSpec; play: boolean }) {
  const col = C(e.color), path = useMemo(() => (e.fit ? fitLine(e.points) : []), [e]);
  const [k, setK] = useState(path.length - 1), [replay, setReplay] = useState(0);
  useEffect(() => {
    if (!path.length) return;
    if (!play && !replay) { setK(path.length - 1); return; }
    let raf = 0; const t0 = performance.now();
    const tick = (t: number) => { const i = Math.min(path.length - 1, Math.floor(((t - t0) / 3500) * path.length)); setK(i); if (i < path.length - 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [path, play, replay]);
  const f = useMemo(() => { try { return e.fn ? compile(e.fn) : null; } catch { return null; } }, [e.fn]);
  const xs = e.points.map(([x]) => x), [x0, x1] = xs.length ? [Math.min(...xs), Math.max(...xs)] : [-5, 5];
  const xpad = (x1 - x0 || 2) * 0.08, lo = x0 - xpad, hi = x1 + xpad;
  const curve = f ? Array.from({ length: 81 }, (_, i) => { const x = lo + ((hi - lo) * i) / 80; return [x, f(x)] as const; }).filter(([, y]) => Number.isFinite(y)) : [];
  const ys = [...e.points.map(([, y]) => y), ...curve.map(([, y]) => y)];
  const [y0, y1] = ys.length ? [Math.min(...ys), Math.max(...ys)] : [0, 1], ypad = (y1 - y0 || 2) * 0.1, ylo = y0 - ypad, yhi = y1 + ypad;
  const L = e.x + 46, R = e.x + e.w - 10, T = e.y + (e.title ? 30 : 10) + (path.length ? 22 : 0), B = e.y + e.h - 34; // the fit's readout gets its own band
  const X = (x: number) => L + ((x - lo) / (hi - lo)) * (R - L), Y = (y: number) => B - ((Math.min(yhi, Math.max(ylo, y)) - ylo) / (yhi - ylo)) * (B - T);
  const ticks = (a: number, b: number) => [0, 0.25, 0.5, 0.75, 1].map((t) => a + (b - a) * t);
  const fitNow = path[k], costs = path.slice(0, k + 1).map((p) => p.cost), cmax = path[0]?.cost || 1;
  return <g className="fade chart" onClick={() => setReplay((n) => n + 1)} style={{ cursor: path.length ? "pointer" : undefined }}>
    <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={10} fill="#ffffff" stroke={`${col}55`} />
    {e.title && <Txt x={e.x + e.w / 2} y={e.y + 16} size={16} bold color={col}>{e.title}</Txt>}
    <defs><clipPath id={`clip-${e.id}`}><rect x={L} y={T} width={R - L} height={B - T} /></clipPath></defs>
    {ticks(lo, hi).map((t, i) => <g key={`x${i}`}><line x1={X(t)} x2={X(t)} y1={T} y2={B} stroke="#e5e7eb" />
      <text x={X(t)} y={B + 14} fontSize={11} fill="#6b7280" textAnchor="middle">{nice(t)}</text></g>)}
    {ticks(ylo, yhi).map((t, i) => <g key={`y${i}`}><line x1={L} x2={R} y1={Y(t)} y2={Y(t)} stroke="#e5e7eb" />
      <text x={L - 6} y={Y(t)} fontSize={11} fill="#6b7280" textAnchor="end" dominantBaseline="middle">{nice(t)}</text></g>)}
    <line x1={L} x2={L} y1={T} y2={B} stroke="#9ca3af" /><line x1={L} x2={R} y1={B} y2={B} stroke="#9ca3af" />
    {e.xlabel && <text x={(L + R) / 2} y={B + 29} fontSize={12} fill="#374151" textAnchor="middle">{e.xlabel}</text>}
    {e.ylabel && <text x={e.x + 10} y={(T + B) / 2} fontSize={12} fill="#374151" textAnchor="middle" transform={`rotate(-90 ${e.x + 10} ${(T + B) / 2})`}>{e.ylabel}</text>}
    <g clipPath={`url(#clip-${e.id})`}>
      {curve.length > 1 && <polyline points={curve.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ")} fill="none" stroke={PALETTE.purple} strokeWidth={3} />}
      {fitNow && <line x1={X(lo)} y1={Y(fitNow.w * lo + fitNow.b)} x2={X(hi)} y2={Y(fitNow.w * hi + fitNow.b)} stroke={PALETTE.red} strokeWidth={3} />}
      {fitNow && e.points.map(([x, y], i) => <line key={`r${i}`} x1={X(x)} x2={X(x)} y1={Y(y)} y2={Y(fitNow.w * x + fitNow.b)} stroke={PALETTE.red} strokeDasharray="3 3" opacity={0.6} />)}
      {e.points.map(([x, y], i) => <circle key={i} cx={X(x)} cy={Y(y)} r={5.5} fill={col} stroke="#fff" strokeWidth={1.5} />)}
    </g>
    {fitNow && <g>
      <polyline points={costs.map((c, i) => `${L + (70 * i) / Math.max(1, path.length - 1)},${T - 6 - (14 * c) / cmax}`).join(" ")} fill="none" stroke={PALETTE.orange} strokeWidth={2} />
      <text x={L + 78} y={T - 12} fontSize={11.5} fill="#374151" dominantBaseline="middle">step {k} · cost {nice(fitNow.cost)} ·{" "}
        <tspan fill="#b91c1c" fontWeight={700}>y = {nice(fitNow.w)}x {fitNow.b < 0 ? "−" : "+"} {nice(Math.abs(fitNow.b))}</tspan></text>
    </g>}
  </g>;
}

function draw(e: SketchElement, line1: number | undefined, fit: ReturnType<typeof fitter>, play = false): ReactNode {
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
      {e.label && (e.r > 60 ? label(e.x, e.y - e.r + 16, e.label, 16, col) : label(e.x, e.y, e.label, 19, col))}</>; {/* big rings (layers, orbits) label their rim, so nested ones don't collide */}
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
    case "chart": return <Chart e={e} play={play} />;
  }
}

/** The learner's own program (any length), with the line that runs now highlighted and kept in view. */
function CodePanel({ lines, line }: { lines: string[]; line?: number }) {
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(".now");
    if (box.current && el) box.current.scrollTo({ top: el.offsetTop - box.current.clientHeight / 2, behavior: "smooth" });
  }, [line]);
  return <ol ref={box} className="code-panel mono" aria-label="Your code">{lines.map((l, i) =>
    <li key={i} className={i + 1 === line ? "now" : ""}>{l || " "}</li>)}</ol>;
}

export function SketchStage({ scene, step, show3d = true, caption = true }: { scene: Scene; step: number; show3d?: boolean; caption?: boolean }) {
  const at = Math.min(step, scene.steps.length - 1), s = scene.steps[at], focus = new Set(s.focus);
  const walk = scene.steps.slice(0, at + 1), vars = [...walk].reverse().find((x) => x.vars)?.vars, out = walk.flatMap((x, i) => (x.out && (x.line || x.out !== walk[i - 1]?.out) ? [x.out] : [])); // a repeated caption is not new output
  const fit = fitter([]); // fresh per render, in element order, so labels keep their places from step to step
  const svg = useRef<SVGSVGElement>(null);
  const hasCode = !!scene.code || scene.elements.some((e) => e.kind === "code" && e.at <= at);
  return (
    <div className="sketch-stage">
      {scene.code ? <CodePanel lines={scene.code} line={s.line} /> : <svg ref={svg} viewBox="0 0 1000 600" className="sketch" role="img" aria-label={`${scene.title}: ${s.say}`}>
          <defs><filter id="rough"><feTurbulence baseFrequency="0.03" numOctaves={2} seed={3} /><feDisplacementMap in="SourceGraphic" scale={2.5} /></filter></defs>
          <rect width={1000} height={600} fill="#fffdf7" />
          {scene.elements.filter((e) => e.at <= at).map((e) =>
            <g key={e.id} className={`el ${e.at === at ? "new" : ""} ${focus.has(e.id) ? "focus" : ""}`}>
              {draw(e, e.kind === "code" ? s.line : undefined, fit, e.at === at || focus.has(e.id))}
            </g>)}
      </svg>}
      {!scene.code && <button className="snap small" title="Save the drawing as a 3840×2304 (4K) PNG"
        onClick={() => void sketchPng(svg.current!).then((b) => b && download(b, `${scene.title.replace(/[^\w-]+/g, "-").toLowerCase()}-step${at + 1}-4k.png`))}>📷 4K</button>}
      {show3d && scene.overlay && <div className="board-stack sketch-3d"><Overlay3D overlay={scene.overlay} /></div>}
      {hasCode && (vars || out.length > 0) && <div className="trace small">
        {vars && <table><thead><tr><th>Variable</th><th>{scene.ran && s.line ? `Value as line ${s.line} starts` : "Value now"}</th></tr></thead>
          <tbody>{Object.entries(vars).map(([k, v]) => <tr key={k}><td className="mono">{k}</td><td className="mono">{v}</td></tr>)}</tbody></table>}
        {out.length > 0 && <pre className="mono">{out.join("\n")}</pre>}
        <span className="muted">{scene.ran ? `✅ Real values: the program was run (${scene.ran}). The explanation is AI-written.` : "Values are the AI's walk-through of the code, not a real run: try it yourself."}</span>
      </div>}
      {caption && <p className="caption" aria-live="polite">{s.say}</p>}
    </div>
  );
}

const PHASES: Record<NonNullable<SketchStep["phase"]>, string> = { why: "💡 Why it matters", what: "📘 What it is", how: "⚙️ How it works",
  example: "🌍 Worked example", code: "💻 The code", inside: "🔬 Under the hood", mistake: "⚠️ Common mistake", recap: "✅ Recap" };
/** The text side of a step, in the tutorial format: where we are, a heading, the key idea, the narration, bullets,
 *  a real-world case and a question for the class (answer on click). */
/** `code` in the AI's text shown as code (React text nodes only: never markup). */
const rich = (t: string) => t.split(/`([^`]{1,80})`/).map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x));
export function LessonCard({ scene, step, where }: { scene: Scene; step: number; where: string }) {
  const at = Math.min(step, scene.steps.length - 1), s = scene.steps[at];
  return <article className={`lesson-card phase-${s.phase ?? "what"}`} aria-live="polite">
    <p className="eyebrow">{where} · step {at + 1} of {scene.steps.length}</p>
    {s.phase && <span className="phase-chip">{PHASES[s.phase]}</span>}
    <h2>{s.title ?? scene.title}</h2>
    {s.key && <p className="key-idea">{rich(s.key)}</p>}
    <p className="say">{rich(s.say)}</p>
    {s.points && s.points.length > 0 && <ul>{s.points.map((p, i) => <li key={i}>{rich(p)}</li>)}</ul>}
    {s.example && <p className="real-world"><strong>In the real world:</strong> {rich(s.example)}</p>}
    {s.ask && <details key={`${scene.title}-${at}`} className="class-q"><summary><strong>❓ Question:</strong> {rich(s.ask.q)}</summary><p>{rich(s.ask.a)}</p></details>}
  </article>;
}
