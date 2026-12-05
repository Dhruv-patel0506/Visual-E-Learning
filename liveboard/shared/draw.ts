// Deterministic drawing library: every scene object (primitive or template) becomes a list of simple shapes.
// The browser renderer only knows how to draw these shapes; tests can check layouts without a browser.
import { compile } from "./expr.ts";
import type { Color, SceneObject } from "./schema.ts";

export const PALETTE: Record<Color, string> = {
  ink: "#1f2937", muted: "#6b7280", blue: "#2563eb", green: "#16a34a", red: "#dc2626", orange: "#ea580c",
  yellow: "#ca8a04", purple: "#7c3aed", teal: "#0d9488", pink: "#db2777", brown: "#92400e", sky: "#0284c7",
};
export const TEXT_PX = { sm: 15, md: 19, lg: 26, xl: 36 } as const;

export type Shape =
  | { k: "rect"; id: string; x: number; y: number; w: number; h: number; color: Color; fill?: boolean; rx?: number; soft?: boolean; mask?: boolean }
  | { k: "circle"; id: string; cx: number; cy: number; r: number; color: Color; fill?: boolean; soft?: boolean }
  | { k: "ellipse"; id: string; cx: number; cy: number; rx: number; ry: number; color: Color; fill?: boolean; soft?: boolean }
  | { k: "path"; id: string; d: string; color: Color; width?: number; dashed?: boolean; arrow?: "end" | "both"; fill?: boolean; soft?: boolean; flow?: boolean }
  | { k: "text"; id: string; x: number; y: number; text: string; px: number; color: Color; anchor?: "start" | "middle" | "end"; bold?: boolean; mono?: boolean };

export interface Box { x: number; y: number; w: number; h: number }
const r1 = (n: number) => Math.round(n * 10) / 10;

// ------------------------------------------------------------------------------------------------ helpers
function arrowPath(a: [number, number], b: [number, number], bend = 0): string {
  if (!bend) return `M${r1(a[0])},${r1(a[1])} L${r1(b[0])},${r1(b[1])}`;
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  return `M${r1(a[0])},${r1(a[1])} Q${r1(mx - (dy / len) * bend)},${r1(my + (dx / len) * bend)} ${r1(b[0])},${r1(b[1])}`;
}
/** Point where the segment from the box centre towards `p` leaves the box (so arrows touch the edge, not the middle). */
export function edgePoint(b: Box, p: [number, number], pad = 6): [number, number] {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = p[0] - cx, dy = p[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const sx = dx ? (b.w / 2 + pad) / Math.abs(dx) : Infinity, sy = dy ? (b.h / 2 + pad) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy, 1);
  return [cx + dx * s, cy + dy * s];
}
export function connect(a: Box, b: Box): [[number, number], [number, number]] {
  const ca: [number, number] = [a.x + a.w / 2, a.y + a.h / 2], cb: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
  return [edgePoint(a, cb), edgePoint(b, ca)];
}
/** Greedy word wrap into at most `max` lines of about `chars` characters. */
export function wrap(text: string, chars: number, max: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines.length - 1;
    if (last >= 0 && (lines[last] + " " + word).length <= chars) lines[last] += " " + word;
    else lines.push(word);
  }
  if (lines.length > max) { lines.length = max; lines[max - 1] = lines[max - 1].replace(/.{0,2}$/, "…"); }
  return lines;
}
const fit = (text: string, width: number, px: number) => Math.max(11, Math.min(px, (width / Math.max(4, text.length)) * 1.8));

/** Bounding box of a set of shapes (text width is estimated). */
export function bounds(shapes: Shape[]): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const s of shapes) {
    if (s.k === "rect") { add(s.x, s.y); add(s.x + s.w, s.y + s.h); }
    else if (s.k === "circle") { add(s.cx - s.r, s.cy - s.r); add(s.cx + s.r, s.cy + s.r); }
    else if (s.k === "ellipse") { add(s.cx - s.rx, s.cy - s.ry); add(s.cx + s.rx, s.cy + s.ry); }
    else if (s.k === "text") {
      const w = s.text.length * s.px * (s.mono ? 0.6 : 0.55), x = s.anchor === "start" ? s.x : s.anchor === "end" ? s.x - w : s.x - w / 2;
      add(x, s.y - s.px); add(x + w, s.y + s.px * 0.3);
    } else for (const m of s.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)) add(Number(m[1]), Number(m[2]));
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

// ------------------------------------------------------------------------------------------------ sorting
/** Deterministic sorting trace: the array after each comparison step, and the two indices involved. */
export function sortingTrace(values: number[], algorithm: "bubble" | "selection" | "insertion") {
  const a = values.map((v, i) => ({ v, i })); // keep original index so each bar keeps its identity
  const frames: { order: number[]; active: [number, number]; swapped: boolean }[] = [{ order: a.map((e) => e.i), active: [-1, -1], swapped: false }];
  const push = (p: number, q: number, swapped: boolean) => frames.push({ order: a.map((e) => e.i), active: [p, q], swapped });
  const n = a.length;
  if (algorithm === "bubble") {
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1 - i; j++) {
      const swap = a[j].v > a[j + 1].v;
      if (swap) [a[j], a[j + 1]] = [a[j + 1], a[j]];
      push(j, j + 1, swap);
    }
  } else if (algorithm === "selection") {
    for (let i = 0; i < n - 1; i++) {
      let m = i;
      for (let j = i + 1; j < n; j++) if (a[j].v < a[m].v) m = j;
      const swap = m !== i;
      if (swap) [a[i], a[m]] = [a[m], a[i]];
      push(i, m, swap);
    }
  } else {
    for (let i = 1; i < n; i++) for (let j = i; j > 0; j--) {
      const swap = a[j - 1].v > a[j].v;
      if (swap) [a[j - 1], a[j]] = [a[j], a[j - 1]];
      push(j - 1, j, swap);
      if (!swap) break;
    }
  }
  return frames;
}

// ------------------------------------------------------------------------------------------------ expansion
type Obj<T extends SceneObject["type"]> = Extract<SceneObject, { type: T }>;
type Expander<T extends SceneObject["type"]> = (o: Obj<T>, sid: (n: string | number) => string) => Shape[];

const title = (o: { x: number; y: number; w: number; title?: string }, sid: (n: string) => string): Shape[] =>
  o.title ? [{ k: "text", id: sid("title"), x: o.x + o.w / 2, y: o.y + 22, text: o.title, px: 24, color: "ink", bold: true }] : [];
const inner = (o: Box & { title?: string }): Box => (o.title ? { x: o.x, y: o.y + 40, w: o.w, h: o.h - 40 } : { x: o.x, y: o.y, w: o.w, h: o.h });

function labelledBox(id: string, b: Box, text: string, color: Color, active: boolean, sid: (n: string) => string): Shape[] {
  return [
    { k: "rect", id: sid(`${id}box`), ...b, color, rx: 12, fill: active, soft: !active },
    { k: "text", id: sid(`${id}t`), x: b.x + b.w / 2, y: b.y + b.h / 2 + 6, text, px: fit(text, b.w - 10, 18), color: active ? "ink" : "ink", bold: active },
  ];
}

const EXPANDERS: { [T in SceneObject["type"]]: Expander<T> } = {
  // ---- primitives
  text: (o, sid) => [{ k: "text", id: sid(0), x: o.x, y: o.y, text: o.text, px: TEXT_PX[o.size], color: o.color, anchor: o.align, bold: o.bold }],
  rect: (o, sid) => [{ k: "rect", id: sid(0), x: o.x, y: o.y, w: o.w, h: o.h, color: o.color, fill: o.fill, rx: o.rounded ? 12 : 0 },
    ...(o.label ? [{ k: "text", id: sid("l"), x: o.x + o.w / 2, y: o.y + o.h / 2 + 6, text: o.label, px: fit(o.label, o.w, 19), color: "ink" } as Shape] : [])],
  circle: (o, sid) => [{ k: "circle", id: sid(0), cx: o.x, cy: o.y, r: o.r, color: o.color, fill: o.fill },
    ...(o.label ? [{ k: "text", id: sid("l"), x: o.x, y: o.y + 6, text: o.label, px: fit(o.label, o.r * 2, 19), color: "ink" } as Shape] : [])],
  polygon: (o, sid) => {
    const cx = o.points.reduce((s, p) => s + p[0], 0) / o.points.length, cy = o.points.reduce((s, p) => s + p[1], 0) / o.points.length;
    return [{ k: "path", id: sid(0), d: `M${o.points.map((p) => `${r1(p[0])},${r1(p[1])}`).join(" L")} Z`, color: o.color, fill: o.fill },
      ...(o.label ? [{ k: "text", id: sid("l"), x: cx, y: cy + 6, text: o.label, px: 18, color: "ink" } as Shape] : [])];
  },
  line: (o, sid) => [{ k: "path", id: sid(0), d: arrowPath([o.x1, o.y1], [o.x2, o.y2]), color: o.color, dashed: o.dashed }],
  arrow: () => [], // drawn by the renderer once both ends are known (see routeArrow)
  step: (o, sid) => [
    { k: "circle", id: sid("c"), cx: o.x, cy: o.y, r: 17, color: o.color, fill: true },
    { k: "text", id: sid("n"), x: o.x, y: o.y + 6, text: String(o.n), px: 17, color: "ink", bold: true },
    { k: "text", id: sid("t"), x: o.x + 28, y: o.y + 6, text: o.text, px: 19, color: "ink", anchor: "start" },
  ],

  // ---- general
  process: (o, sid) => {
    const b = inner(o), n = o.steps.length, gap = 34, horizontal = b.w >= b.h;
    const bw = horizontal ? (b.w - gap * (n - 1)) / n : Math.min(b.w, 360), bh = horizontal ? Math.min(110, b.h) : (b.h - gap * (n - 1)) / n;
    const out: Shape[] = title(o, sid);
    o.steps.forEach((s, i) => {
      const box = horizontal ? { x: b.x + i * (bw + gap), y: b.y + (b.h - bh) / 2, w: bw, h: bh } : { x: b.x + (b.w - bw) / 2, y: b.y + i * (bh + gap), w: bw, h: bh };
      out.push(...labelledBox(`s${i}`, box, `${i + 1}. ${s}`, o.color, o.current === i + 1, sid));
      if (i < n - 1) {
        const a: [number, number] = horizontal ? [box.x + bw + 3, box.y + bh / 2] : [box.x + bw / 2, box.y + bh + 3];
        const c: [number, number] = horizontal ? [box.x + bw + gap - 3, box.y + bh / 2] : [box.x + bw / 2, box.y + bh + gap - 3];
        out.push({ k: "path", id: sid(`a${i}`), d: arrowPath(a, c), color: "muted", arrow: "end", width: 2.5 });
      }
    });
    return out;
  },
  timeline: (o, sid) => {
    const b = inner(o), n = o.events.length, y = b.y + b.h / 2, step = b.w / (n + 1);
    const out: Shape[] = [...title(o, sid), { k: "path", id: sid("axis"), d: arrowPath([b.x, y], [b.x + b.w, y]), color: "muted", arrow: "end", width: 3 }];
    o.events.forEach((e, i) => {
      const x = b.x + step * (i + 1), on = o.current === i + 1;
      out.push({ k: "circle", id: sid(`d${i}`), cx: x, cy: y, r: on ? 12 : 8, color: o.color, fill: true },
        { k: "text", id: sid(`w${i}`), x, y: y - 22, text: e.when, px: 18, color: o.color, bold: true },
        { k: "text", id: sid(`e${i}`), x, y: y + 36, text: e.what, px: fit(e.what, step, 17), color: "ink", bold: on });
    });
    return out;
  },
  flowchart: (o, sid) => {
    const b = inner(o), level = new Map<string, number>(), ids = new Set(o.nodes.map((n) => n.id));
    const edges = o.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
    const incoming = new Set(edges.map((e) => e.to));
    const queue = o.nodes.filter((n) => !incoming.has(n.id)).map((n) => n.id);
    if (!queue.length) queue.push(o.nodes[0].id);
    queue.forEach((q) => level.set(q, 0));
    for (let k = 0; k < queue.length; k++) for (const e of edges) if (e.from === queue[k] && !level.has(e.to)) { level.set(e.to, level.get(queue[k])! + 1); queue.push(e.to); }
    o.nodes.forEach((n) => { if (!level.has(n.id)) level.set(n.id, Math.max(0, ...level.values()) + 1); });
    const rows = Math.max(...level.values()) + 1, rowH = b.h / rows, boxes = new Map<string, Box>(), out: Shape[] = title(o, sid);
    for (let r = 0; r < rows; r++) {
      const row = o.nodes.filter((n) => level.get(n.id) === r), cw = b.w / row.length;
      row.forEach((n, i) => {
        const w = Math.min(220, cw - 30), h = Math.min(64, rowH - 34), box = { x: b.x + i * cw + (cw - w) / 2, y: b.y + r * rowH + (rowH - h) / 2, w, h };
        boxes.set(n.id, box);
        const cx = box.x + w / 2, cy = box.y + h / 2;
        if (n.kind === "decision") out.push({ k: "path", id: sid(`n${n.id}`), d: `M${r1(cx)},${r1(box.y - 8)} L${r1(box.x + w)},${r1(cy)} L${r1(cx)},${r1(box.y + h + 8)} L${r1(box.x)},${r1(cy)} Z`, color: "orange", soft: true, fill: false });
        else out.push({ k: "rect", id: sid(`n${n.id}`), ...box, rx: n.kind === "step" ? 10 : h / 2, color: n.kind === "step" ? o.color : "green", soft: true });
        out.push({ k: "text", id: sid(`t${n.id}`), x: cx, y: cy + 6, text: n.text, px: fit(n.text, w - 12, 17), color: "ink" });
      });
    }
    edges.forEach((e, i) => {
      const [a, c] = connect(boxes.get(e.from)!, boxes.get(e.to)!);
      out.push({ k: "path", id: sid(`e${i}`), d: arrowPath(a, c, e.from === e.to ? 40 : 0), color: "muted", arrow: "end", width: 2.2 });
      if (e.label) out.push({ k: "text", id: sid(`el${i}`), x: (a[0] + c[0]) / 2 + 10, y: (a[1] + c[1]) / 2, text: e.label, px: 15, color: "muted", anchor: "start" });
    });
    return out;
  },
  concept_map: (o, sid) => {
    const b = inner(o), cx = b.x + b.w / 2, cy = b.y + b.h / 2, rx = b.w / 2 - 110, ry = b.h / 2 - 50;
    const out: Shape[] = [...title(o, sid), { k: "ellipse", id: sid("c"), cx, cy, rx: 110, ry: 48, color: o.color, fill: true }];
    o.ideas.forEach((idea, i) => {
      const t = (i / o.ideas.length) * Math.PI * 2 - Math.PI / 2, x = cx + Math.cos(t) * rx, y = cy + Math.sin(t) * ry;
      out.push({ k: "path", id: sid(`l${i}`), d: arrowPath(edgePoint({ x: cx - 110, y: cy - 48, w: 220, h: 96 }, [x, y], 0), edgePoint({ x: x - 85, y: y - 26, w: 170, h: 52 }, [cx, cy], 0)), color: "muted", width: 2 },
        { k: "rect", id: sid(`b${i}`), x: x - 85, y: y - 26, w: 170, h: 52, rx: 26, color: o.color, soft: true },
        { k: "text", id: sid(`t${i}`), x, y: y + 6, text: idea, px: fit(idea, 160, 17), color: "ink" });
    });
    out.push({ k: "text", id: sid("ct"), x: cx, y: cy + 8, text: o.center, px: fit(o.center, 200, 22), color: "ink", bold: true });
    return out;
  },

  // ---- maths
  function_graph: (o, sid) => {
    const b = inner(o), out: Shape[] = title(o, sid);
    let f: (x: number) => number;
    try { f = compile(o.expr); } catch (e) {
      return [...out, { k: "text", id: sid("err"), x: b.x + b.w / 2, y: b.y + b.h / 2, text: `Can't plot "${o.expr}"`, px: 18, color: "red" }];
    }
    const xmin = Math.min(o.xmin, o.xmax - 0.1), xmax = Math.max(o.xmax, o.xmin + 0.1), N = 240;
    const xs = Array.from({ length: N + 1 }, (_, i) => xmin + ((xmax - xmin) * i) / N), ys = xs.map((x) => f(x));
    const finite = ys.filter((y) => Number.isFinite(y) && Math.abs(y) < 1e6);
    let ymin = o.ymin ?? Math.min(0, ...finite), ymax = o.ymax ?? Math.max(0, ...finite);
    if (ymax - ymin < 1e-6) { ymin -= 1; ymax += 1; }
    const pad = (ymax - ymin) * 0.08; if (o.ymin === undefined) ymin -= pad; if (o.ymax === undefined) ymax += pad;
    const X = (x: number) => b.x + ((x - xmin) / (xmax - xmin)) * b.w, Y = (y: number) => b.y + b.h - ((y - ymin) / (ymax - ymin)) * b.h;
    const ax = Math.min(Math.max(0, xmin), xmax), ay = Math.min(Math.max(0, ymin), ymax);
    out.push({ k: "path", id: sid("xa"), d: arrowPath([b.x, Y(ay)], [b.x + b.w, Y(ay)]), color: "muted", arrow: "end", width: 1.8 },
      { k: "path", id: sid("ya"), d: arrowPath([X(ax), b.y + b.h], [X(ax), b.y]), color: "muted", arrow: "end", width: 1.8 },
      { k: "text", id: sid("xl"), x: b.x + b.w - 8, y: Y(ay) - 10, text: "x", px: 16, color: "muted" },
      { k: "text", id: sid("yl"), x: X(ax) + 14, y: b.y + 16, text: "y", px: 16, color: "muted" },
      { k: "text", id: sid("xmin"), x: b.x, y: Y(ay) + 20, text: String(r1(xmin)), px: 13, color: "muted", anchor: "start" },
      { k: "text", id: sid("xmax"), x: b.x + b.w, y: Y(ay) + 20, text: String(r1(xmax)), px: 13, color: "muted", anchor: "end" });
    let d = "", pen = false;
    xs.forEach((x, i) => {
      const y = ys[i];
      if (!Number.isFinite(y) || y < ymin - (ymax - ymin) || y > ymax + (ymax - ymin)) { pen = false; return; }
      const py = Math.min(b.y + b.h, Math.max(b.y, Y(y)));
      d += `${pen ? "L" : "M"}${r1(X(x))},${r1(py)} `; pen = true;
    });
    if (d) out.push({ k: "path", id: sid("curve"), d: d.trim(), color: o.color, width: 3.5 });
    out.push({ k: "text", id: sid("expr"), x: b.x + 12, y: b.y + 24, text: o.label ?? `y = ${o.expr}`, px: 20, color: o.color, anchor: "start", bold: true });
    o.points.forEach((p, i) => {
      const y = f(p.x);
      if (!Number.isFinite(y)) return;
      out.push({ k: "circle", id: sid(`p${i}`), cx: X(p.x), cy: Y(y), r: 7, color: "red", fill: true },
        { k: "text", id: sid(`pl${i}`), x: X(p.x) + 12, y: Y(y) - 12, text: p.label ?? `(${r1(p.x)}, ${r1(y)})`, px: 15, color: "red", anchor: "start" });
    });
    return out;
  },
  number_line: (o, sid) => {
    const b = inner(o), y = b.y + b.h / 2, min = Math.min(o.min, o.max - 1), max = Math.max(o.max, min + 1);
    const X = (v: number) => b.x + 20 + ((v - min) / (max - min)) * (b.w - 40), out: Shape[] = title(o, sid);
    out.push({ k: "path", id: sid("axis"), d: arrowPath([b.x, y], [b.x + b.w, y]), color: "ink", arrow: "both", width: 2.5 });
    const span = max - min, stepV = span <= 20 ? 1 : Math.ceil(span / 20);
    for (let v = Math.ceil(min), k = 0; v <= max && k < 21; v += stepV, k++)
      out.push({ k: "path", id: sid(`t${k}`), d: arrowPath([X(v), y - 8], [X(v), y + 8]), color: "ink", width: 2 },
        { k: "text", id: sid(`tl${k}`), x: X(v), y: y + 30, text: String(v), px: 15, color: "muted" });
    if (o.fraction && o.fraction.den > 0) {
      const { num, den } = o.fraction;
      for (let i = 0; i <= den && i <= 100; i++) out.push({ k: "path", id: sid(`f${i}`), d: arrowPath([X(i / den), y - 14], [X(i / den), y + 14]), color: o.color, width: 1.5 });
      out.push({ k: "path", id: sid("seg"), d: arrowPath([X(0), y], [X(Math.min(num / den, max)), y]), color: o.color, width: 8 },
        { k: "text", id: sid("fl"), x: X(num / den), y: y - 28, text: `${num}/${den}`, px: 22, color: o.color, bold: true });
    }
    o.marks.forEach((m, i) => out.push({ k: "circle", id: sid(`m${i}`), cx: X(m.value), cy: y, r: 8, color: "red", fill: true },
      { k: "text", id: sid(`ml${i}`), x: X(m.value), y: y - 22, text: m.label ?? String(m.value), px: 16, color: "red" }));
    return out;
  },
  bar_chart: (o, sid) => {
    const b = inner(o), n = o.bars.length, maxV = Math.max(1e-9, ...o.bars.map((x) => x.value)), slot = b.w / n, base = b.y + b.h - 30;
    const out: Shape[] = [...title(o, sid), { k: "path", id: sid("axis"), d: arrowPath([b.x, base], [b.x + b.w, base]), color: "muted", width: 2 }];
    o.bars.forEach((bar, i) => {
      const h = ((b.h - 70) * bar.value) / maxV, x = b.x + i * slot + slot * 0.18, w = slot * 0.64;
      out.push({ k: "rect", id: sid(`b${i}`), x, y: base - h, w, h: Math.max(1, h), rx: 4, color: o.color, fill: true },
        { k: "text", id: sid(`v${i}`), x: x + w / 2, y: base - h - 8, text: String(r1(bar.value)), px: 15, color: "ink" },
        { k: "text", id: sid(`l${i}`), x: x + w / 2, y: base + 22, text: bar.label, px: fit(bar.label, slot, 15), color: "muted" });
    });
    return out;
  },

  // ---- computer science
  sorting: (o, sid) => {
    const b = inner(o), frames = sortingTrace(o.values, o.algorithm), f = frames[Math.min(o.step, frames.length - 1)];
    const n = o.values.length, slot = b.w / n, maxV = Math.max(1, ...o.values), base = b.y + b.h - 30;
    const out: Shape[] = title(o, sid);
    f.order.forEach((orig, pos) => {
      const v = o.values[orig], h = ((b.h - 80) * v) / maxV, active = pos === f.active[0] || pos === f.active[1];
      const x = b.x + pos * slot + slot * 0.15, w = slot * 0.7;
      out.push({ k: "rect", id: sid(`bar${orig}`), x, y: base - h, w, h: Math.max(2, h), rx: 4, color: active ? (f.swapped ? "red" : "orange") : o.color, fill: true },
        { k: "text", id: sid(`v${orig}`), x: x + w / 2, y: base + 22, text: String(v), px: 16, color: "ink", bold: active });
    });
    const done = o.step >= frames.length - 1;
    out.push({ k: "text", id: sid("status"), x: b.x + b.w / 2, y: b.y + 18, px: 17, color: done ? "green" : "muted",
      text: done ? `${o.algorithm} sort: done` : `${o.algorithm} sort · step ${Math.min(o.step, frames.length - 1)} of ${frames.length - 1}${f.active[0] >= 0 ? (f.swapped ? " · swap" : " · compare") : ""}` });
    return out;
  },
  linked_list: (o, sid) => {
    const b = inner(o), n = o.items.length, slot = b.w / (n + 1), y = b.y + b.h / 2, out: Shape[] = title(o, sid);
    o.items.forEach((item, i) => {
      const x = b.x + i * slot + 10, w = slot * 0.62, on = o.highlight === i;
      out.push({ k: "rect", id: sid(`n${i}`), x, y: y - 30, w, h: 60, rx: 8, color: on ? "orange" : o.color, fill: on, soft: !on },
        { k: "path", id: sid(`d${i}`), d: arrowPath([x + w * 0.7, y - 30], [x + w * 0.7, y + 30]), color: o.color, width: 1.5 },
        { k: "text", id: sid(`t${i}`), x: x + w * 0.35, y: y + 6, text: item, px: fit(item, w * 0.65, 19), color: "ink", bold: on },
        { k: "path", id: sid(`p${i}`), d: arrowPath([x + w * 0.85, y], [x + slot - 4, y]), color: "muted", arrow: "end", width: 2.2 });
    });
    out.push({ k: "text", id: sid("null"), x: b.x + n * slot + 28, y: y + 6, text: "null", px: 18, color: "muted" },
      { k: "text", id: sid("head"), x: b.x + 10 + slot * 0.31, y: y - 44, text: "head", px: 15, color: "muted" });
    return out;
  },
  stack_queue: (o, sid) => {
    const b = inner(o), out: Shape[] = title(o, sid), n = Math.max(1, o.items.length);
    if (o.kind === "stack") {
      const w = Math.min(260, b.w * 0.5), h = Math.min(56, (b.h - 40) / 8), x = b.x + (b.w - w) / 2, base = b.y + b.h - 10;
      out.push({ k: "path", id: sid("frame"), d: `M${x - 10},${base - 8 * h - 10} L${x - 10},${base} L${x + w + 10},${base} L${x + w + 10},${base - 8 * h - 10}`, color: "muted", width: 3 });
      o.items.forEach((it, i) => out.push(...labelledBox(`i${i}`, { x, y: base - (i + 1) * h - 2, w, h: h - 6 }, it, o.color, i === o.items.length - 1, sid)));
      if (o.items.length) out.push({ k: "text", id: sid("top"), x: x + w + 24, y: base - o.items.length * h + h / 2, text: "← top", px: 16, color: "muted", anchor: "start" });
    } else {
      const h = 70, w = Math.min(130, (b.w - 140) / Math.max(n, 4)), y = b.y + (b.h - h) / 2, x0 = b.x + 70;
      o.items.forEach((it, i) => out.push(...labelledBox(`i${i}`, { x: x0 + i * (w + 8), y, w, h }, it, o.color, i === 0, sid)));
      out.push({ k: "text", id: sid("front"), x: x0 + w / 2, y: y - 14, text: "front (dequeue)", px: 15, color: "muted" },
        { k: "text", id: sid("rear"), x: x0 + Math.max(0, o.items.length - 1) * (w + 8) + w / 2, y: y + h + 26, text: "rear (enqueue)", px: 15, color: "muted" });
    }
    return out;
  },
  tree: (o, sid) => {
    const b = inner(o), ids = new Set(o.nodes.map((n) => n.id)), kids = new Map<string, string[]>();
    const roots = o.nodes.filter((n) => !n.parent || !ids.has(n.parent) || n.parent === n.id);
    o.nodes.forEach((n) => { if (n.parent && ids.has(n.parent) && n.parent !== n.id) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.id]); });
    const pos = new Map<string, [number, number]>(), seen = new Set<string>();
    let leaf = 0, depthMax = 0;
    const walk = (id: string, d: number): number => {
      if (seen.has(id)) return 0; seen.add(id); depthMax = Math.max(depthMax, d);
      const ch = kids.get(id) ?? [];
      const xs = ch.map((c) => walk(c, d + 1)).filter((x) => x > 0);
      const x = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : ++leaf;
      pos.set(id, [x, d]); return x;
    };
    roots.forEach((r) => walk(r.id, 0));
    const X = (x: number) => b.x + (x / (leaf + 1)) * b.w, Y = (d: number) => b.y + 40 + (d / Math.max(1, depthMax)) * (b.h - 80);
    const out: Shape[] = title(o, sid);
    o.nodes.forEach((n) => { const p = pos.get(n.id), q = n.parent ? pos.get(n.parent) : undefined;
      if (p && q && n.parent !== n.id) out.push({ k: "path", id: sid(`e${n.id}`), d: arrowPath([X(q[0]), Y(q[1]) + 26], [X(p[0]), Y(p[1]) - 26]), color: "muted", width: 2 }); });
    o.nodes.forEach((n) => { const p = pos.get(n.id); if (!p) return; const on = o.highlight === n.id;
      out.push({ k: "circle", id: sid(`n${n.id}`), cx: X(p[0]), cy: Y(p[1]), r: 26, color: on ? "orange" : o.color, fill: on, soft: !on },
        { k: "text", id: sid(`t${n.id}`), x: X(p[0]), y: Y(p[1]) + 6, text: n.text, px: fit(n.text, 48, 18), color: "ink", bold: on }); });
    return out;
  },

  // ---- physics
  circuit: (o, sid) => {
    const b = inner(o), x0 = b.x + b.w * 0.15, x1 = b.x + b.w * 0.85, y0 = b.y + b.h * 0.18, y1 = b.y + b.h * 0.85;
    const out: Shape[] = title(o, sid);
    // the loop is split into one wire segment per part; each part sits in a gap on the top/right/bottom edges
    const slots: [number, number, "h" | "v"][] = [[(x0 + x1) / 2, y0, "h"], [x1, (y0 + y1) / 2, "v"], [(x0 + x1) / 2, y1, "h"], [x0 + (x1 - x0) * 0.25, y0, "h"], [x0 + (x1 - x0) * 0.75, y1, "h"]];
    const parts = o.parts.slice(0, 5).map((p, i) => ({ p, s: slots[i] }));
    out.push({ k: "path", id: sid("wire"), d: `M${x0},${y0} L${x1},${y0} L${x1},${y1} L${x0},${y1} Z`, color: "ink", width: 3, flow: o.closed });
    parts.forEach(({ p, s: [cx, cy, dir] }, i) => {
      const g = sid(`p${i}`);
      // a board-coloured patch hides the wire under the symbol
      out.push(dir === "h" ? { k: "rect", id: g + "bg", x: cx - 32, y: cy - 16, w: 64, h: 32, color: "ink", mask: true }
        : { k: "rect", id: g + "bg", x: cx - 16, y: cy - 32, w: 32, h: 64, color: "ink", mask: true });
      if (p === "battery") out.push({ k: "path", id: g + "a", d: dir === "h" ? `M${cx - 6},${cy - 26} L${cx - 6},${cy + 26} M${cx + 6},${cy - 14} L${cx + 6},${cy + 14} M${cx - 32},${cy} L${cx - 6},${cy} M${cx + 6},${cy} L${cx + 32},${cy}` : `M${cx - 26},${cy - 6} L${cx + 26},${cy - 6} M${cx - 14},${cy + 6} L${cx + 14},${cy + 6} M${cx},${cy - 32} L${cx},${cy - 6} M${cx},${cy + 6} L${cx},${cy + 32}`, color: "ink", width: 3 },
        { k: "text", id: g + "l", x: cx, y: cy - 36, text: "battery", px: 15, color: "muted" });
      if (p === "bulb" || p === "led") out.push({ k: "circle", id: g + "c", cx, cy, r: 20, color: o.closed ? "yellow" : "muted", fill: o.closed && p === "bulb" },
        { k: "path", id: g + "x", d: `M${cx - 14},${cy - 14} L${cx + 14},${cy + 14} M${cx + 14},${cy - 14} L${cx - 14},${cy + 14}`, color: "ink", width: 2 },
        { k: "text", id: g + "l", x: cx + (dir === "v" ? 70 : 0), y: cy - (dir === "v" ? 0 : 30), text: p === "led" ? "LED" : "bulb", px: 15, color: "muted" });
      if (p === "resistor") out.push({ k: "path", id: g + "z", d: dir === "h" ? `M${cx - 32},${cy} L${cx - 20},${cy} L${cx - 15},${cy - 10} L${cx - 5},${cy + 10} L${cx + 5},${cy - 10} L${cx + 15},${cy + 10} L${cx + 20},${cy} L${cx + 32},${cy}` : `M${cx},${cy - 32} L${cx},${cy - 20} L${cx - 10},${cy - 15} L${cx + 10},${cy - 5} L${cx - 10},${cy + 5} L${cx + 10},${cy + 15} L${cx},${cy + 20} L${cx},${cy + 32}`, color: "ink", width: 3 },
        { k: "text", id: g + "l", x: cx + (dir === "v" ? 60 : 0), y: cy - (dir === "v" ? 0 : 22), text: "resistor", px: 15, color: "muted" });
      if (p === "switch") out.push({ k: "path", id: g + "s", d: dir === "h" ? `M${cx - 32},${cy} L${cx - 14},${cy} L${cx + 14},${o.closed ? cy : cy - 22} M${cx + 14},${cy} L${cx + 32},${cy}` : `M${cx},${cy - 32} L${cx},${cy - 14} L${o.closed ? cx : cx + 22},${cy + 14} M${cx},${cy + 14} L${cx},${cy + 32}`, color: "ink", width: 3 },
        { k: "text", id: g + "l", ...(dir === "h" ? { x: cx, y: cy - 30 } : { x: cx + 30, y: cy, anchor: "start" as const }), text: o.closed ? "switch (closed)" : "switch (open)", px: 15, color: "muted" });
    });
    out.push({ k: "text", id: sid("state"), x: (x0 + x1) / 2, y: (y0 + y1) / 2 + 6, text: o.closed ? "current flows →" : "open circuit: no current", px: 18, color: o.closed ? "blue" : "red" });
    return out;
  },
  forces: (o, sid) => {
    const b = inner(o), cx = b.x + b.w / 2, cy = b.y + b.h / 2, out: Shape[] = title(o, sid);
    out.push({ k: "rect", id: sid("obj"), x: cx - 60, y: cy - 45, w: 120, h: 90, rx: 8, color: o.color, fill: true },
      { k: "text", id: sid("ol"), x: cx, y: cy + 6, text: o.object, px: fit(o.object, 110, 18), color: "ink", bold: true });
    const unit = Math.min(b.w, b.h) / 14;
    o.vectors.forEach((v, i) => {
      const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[v.dir];
      const sx = cx + dx * (dx ? 62 : 0), sy = cy + dy * (dy ? 47 : 0), len = unit * v.size * 1.4;
      const ex = sx + dx * len, ey = sy + dy * len;
      out.push({ k: "path", id: sid(`v${i}`), d: arrowPath([sx, sy], [ex, ey]), color: "red", arrow: "end", width: 4 },
        { k: "text", id: sid(`vl${i}`), x: ex + dx * 16 + (dy ? 14 : 0), y: ey + dy * 22 + (dx ? -10 : 6), text: v.label, px: 17, color: "red", anchor: dx < 0 ? "end" : dx > 0 ? "start" : "start" });
    });
    return out;
  },
  wave: (o, sid) => {
    const b = inner(o), y = b.y + b.h / 2, A = (b.h / 2 - 30) * (o.amplitude / 5), lambda = b.w / o.wavelength;
    let d = "";
    for (let i = 0; i <= 200; i++) { const x = b.x + (b.w * i) / 200; d += `${i ? "L" : "M"}${r1(x)},${r1(y - A * Math.sin(((x - b.x) / lambda) * Math.PI * 2))} `; }
    return [...title(o, sid),
      { k: "path", id: sid("axis"), d: arrowPath([b.x, y], [b.x + b.w, y]), color: "muted", width: 1.5, dashed: true },
      { k: "path", id: sid("wave"), d: d.trim(), color: o.color, width: 3.5 },
      { k: "path", id: sid("lam"), d: arrowPath([b.x + lambda * 0.25, y - A - 18], [b.x + lambda * 1.25, y - A - 18]), color: "orange", arrow: "both", width: 2 },
      { k: "text", id: sid("laml"), x: b.x + lambda * 0.75, y: y - A - 28, text: "wavelength λ", px: 16, color: "orange" },
      { k: "path", id: sid("amp"), d: arrowPath([b.x + lambda * 0.25, y], [b.x + lambda * 0.25, y - A]), color: "purple", arrow: "end", width: 2 },
      { k: "text", id: sid("ampl"), x: b.x + lambda * 0.25 + 10, y: y - A / 2, text: "amplitude", px: 15, color: "purple", anchor: "start" },
      ...(o.label ? [{ k: "text", id: sid("label"), x: b.x + b.w / 2, y: b.y + b.h - 8, text: o.label, px: 18, color: "ink" } as Shape] : [])];
  },

  // ---- biology
  photosynthesis: (o, sid) => {
    const b = inner(o), u = Math.min(b.w / 920, b.h / 500), X = (x: number) => b.x + x * u, Y = (y: number) => b.y + y * u;
    const rays = Array.from({ length: 8 }, (_, i) => { const t = (i / 8) * Math.PI * 2; return `M${r1(X(110 + Math.cos(t) * 62))},${r1(Y(95 + Math.sin(t) * 62))} L${r1(X(110 + Math.cos(t) * 82))},${r1(Y(95 + Math.sin(t) * 82))}`; }).join(" ");
    return [...title(o, sid),
      { k: "circle", id: sid("sun"), cx: X(110), cy: Y(95), r: 48 * u, color: "yellow", fill: true },
      { k: "path", id: sid("rays"), d: rays, color: "yellow", width: 4 },
      { k: "path", id: sid("ground"), d: `M${X(150)},${Y(430)} L${X(780)},${Y(430)}`, color: "brown", width: 5 },
      { k: "path", id: sid("stem"), d: `M${X(470)},${Y(430)} Q${X(455)},${Y(320)} ${X(470)},${Y(200)}`, color: "green", width: 8 },
      { k: "path", id: sid("leafL"), d: `M${X(466)},${Y(300)} Q${X(360)},${Y(230)} ${X(330)},${Y(290)} Q${X(390)},${Y(330)} ${X(466)},${Y(300)} Z`, color: "green", fill: true },
      { k: "path", id: sid("leafR"), d: `M${X(470)},${Y(240)} Q${X(580)},${Y(170)} ${X(615)},${Y(225)} Q${X(550)},${Y(275)} ${X(470)},${Y(240)} Z`, color: "green", fill: true },
      { k: "path", id: sid("roots"), d: `M${X(470)},${Y(430)} L${X(440)},${Y(480)} M${X(470)},${Y(430)} L${X(500)},${Y(485)} M${X(470)},${Y(430)} L${X(470)},${Y(490)}`, color: "brown", width: 3 },
      { k: "path", id: sid("light"), d: arrowPath([X(165), Y(140)], [X(520), Y(225)]), color: "yellow", arrow: "end", width: 3.5, dashed: true, flow: true },
      { k: "text", id: sid("lightl"), x: X(300), y: Y(150), text: "sunlight", px: 18, color: "yellow", bold: true },
      { k: "path", id: sid("co2"), d: arrowPath([X(170), Y(300)], [X(345), Y(290)]), color: "muted", arrow: "end", width: 3.5, flow: true },
      { k: "text", id: sid("co2l"), x: X(150), y: Y(290), text: "CO₂ (air)", px: 18, color: "ink", anchor: "end" },
      { k: "path", id: sid("h2o"), d: arrowPath([X(560), Y(475)], [X(480), Y(360)], 20), color: "sky", arrow: "end", width: 3.5, flow: true },
      { k: "text", id: sid("h2ol"), x: X(580), y: Y(470), text: "H₂O (from roots)", px: 18, color: "sky", anchor: "start" },
      { k: "path", id: sid("o2"), d: arrowPath([X(620), Y(215)], [X(780), Y(160)]), color: "teal", arrow: "end", width: 3.5, flow: true },
      { k: "text", id: sid("o2l"), x: X(790), y: Y(155), text: "O₂ released", px: 18, color: "teal", anchor: "start" },
      { k: "text", id: sid("glu"), x: X(560), y: Y(330), text: "→ glucose (stored energy)", px: 18, color: "green", anchor: "start", bold: true },
      { k: "text", id: sid("eq"), x: X(460), y: Y(40), text: "6CO₂ + 6H₂O + light → C₆H₁₂O₆ + 6O₂", px: 20, color: "ink" }];
  },
  cell: (o, sid) => {
    const b = inner(o), cx = b.x + b.w / 2, cy = b.y + b.h / 2, rx = Math.min(b.w, b.h * 1.5) * 0.34, ry = rx * 0.62, plant = o.kind === "plant";
    const label = (id: string, x: number, y: number, lx: number, ly: number, text: string): Shape[] => [
      { k: "path", id: sid(id + "ln"), d: arrowPath([x, y], [lx, ly]), color: "muted", width: 1.5 },
      { k: "text", id: sid(id + "lt"), x: lx + (lx > cx ? 6 : -6), y: ly + 5, text, px: 16, color: "ink", anchor: lx > cx ? "start" : "end" }];
    return [...title(o, sid),
      plant ? { k: "rect", id: sid("wall"), x: cx - rx - 10, y: cy - ry - 10, w: (rx + 10) * 2, h: (ry + 10) * 2, rx: 14, color: "green", fill: false } as Shape
        : { k: "ellipse", id: sid("wall"), cx, cy, rx: rx + 6, ry: ry + 6, color: "pink", soft: true },
      plant ? { k: "rect", id: sid("mem"), x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2, rx: 10, color: "green", soft: true } as Shape
        : { k: "ellipse", id: sid("mem"), cx, cy, rx, ry, color: "pink", fill: false },
      { k: "circle", id: sid("nuc"), cx: cx - rx * 0.25, cy: cy - ry * 0.05, r: ry * 0.32, color: "purple", fill: true },
      { k: "circle", id: sid("nucleolus"), cx: cx - rx * 0.25, cy: cy - ry * 0.05, r: ry * 0.1, color: "purple", fill: false },
      { k: "ellipse", id: sid("mito"), cx: cx + rx * 0.45, cy: cy + ry * 0.45, rx: rx * 0.15, ry: ry * 0.12, color: "orange", fill: true },
      { k: "path", id: sid("er"), d: `M${r1(cx - rx * 0.05)},${r1(cy - ry * 0.5)} q${r1(rx * 0.1)},${r1(-ry * 0.12)} ${r1(rx * 0.2)},0 t${r1(rx * 0.2)},0 t${r1(rx * 0.2)},0`, color: "blue", width: 2.5 },
      ...(plant ? [{ k: "ellipse", id: sid("vac"), cx: cx + rx * 0.35, cy: cy - ry * 0.05, rx: rx * 0.3, ry: ry * 0.42, color: "sky", soft: true } as Shape,
        { k: "ellipse", id: sid("chl"), cx: cx - rx * 0.6, cy: cy + ry * 0.5, rx: rx * 0.13, ry: ry * 0.1, color: "green", fill: true } as Shape] : []),
      ...label("n", cx - rx * 0.25, cy - ry * 0.35, cx - rx - 40, cy - ry - 20, "nucleus (DNA)"),
      ...label("m", cx + rx * 0.55, cy + ry * 0.5, cx + rx + 40, cy + ry + 10, "mitochondrion (energy)"),
      ...label("e", cx + rx * 0.5, cy - ry * 0.55, cx + rx + 40, cy - ry - 20, "endoplasmic reticulum"),
      ...label("w", cx - rx * 0.95, cy + ry * 0.3, cx - rx - 40, cy + ry + 10, plant ? "cell wall + membrane" : "cell membrane"),
      ...(plant ? [...label("v", cx + rx * 0.55, cy, cx + rx + 40, cy, "vacuole"), ...label("c", cx - rx * 0.6, cy + ry * 0.6, cx - rx - 40, cy + ry * 0.75, "chloroplast")] : [])];
  },
  circulation: (o, sid) => {
    const b = inner(o), cx = b.x + b.w / 2, top = b.y + 30, mid = b.y + b.h / 2, bot = b.y + b.h - 70;
    const box = (id: string, x: number, y: number, w: number, h: number, text: string, color: Color): Shape[] => [
      { k: "rect", id: sid(id), x, y, w, h, rx: 14, color, soft: true },
      { k: "text", id: sid(id + "t"), x: x + w / 2, y: y + h / 2 + 6, text, px: 18, color: "ink", bold: true }];
    return [...title(o, sid),
      ...box("lungs", cx - 130, top, 260, 70, "Lungs (gas exchange)", "pink"),
      ...box("rh", cx - 230, mid - 45, 170, 90, "Right heart", "blue"),
      ...box("lh", cx + 60, mid - 45, 170, 90, "Left heart", "red"),
      ...box("body", cx - 170, bot, 340, 70, "Body (organs, muscles)", "orange"),
      { k: "path", id: sid("a1"), d: arrowPath([cx - 145, mid - 50], [cx - 70, top + 75], -30), color: "blue", arrow: "end", width: 4, flow: true },
      { k: "text", id: sid("a1l"), x: cx - 215, y: top + 95, text: "to lungs (O₂-poor)", px: 15, color: "blue", anchor: "end" },
      { k: "path", id: sid("a2"), d: arrowPath([cx + 70, top + 75], [cx + 145, mid - 50], -30), color: "red", arrow: "end", width: 4, flow: true },
      { k: "text", id: sid("a2l"), x: cx + 215, y: top + 95, text: "back to heart (O₂-rich)", px: 15, color: "red", anchor: "start" },
      { k: "path", id: sid("a3"), d: arrowPath([cx + 145, mid + 50], [cx + 120, bot - 5], -30), color: "red", arrow: "end", width: 4, flow: true },
      { k: "text", id: sid("a3l"), x: cx + 200, y: bot - 25, text: "to the body", px: 15, color: "red", anchor: "start" },
      { k: "path", id: sid("a4"), d: arrowPath([cx - 120, bot - 5], [cx - 145, mid + 50], -30), color: "blue", arrow: "end", width: 4, flow: true },
      { k: "text", id: sid("a4l"), x: cx - 200, y: bot - 25, text: "back from the body", px: 15, color: "blue", anchor: "end" }];
  },
  code, table, funnel, compare,
  food_chain: (o, sid) => {
    const b = inner(o), n = o.chain.length, gap = 46, w = (b.w - gap * (n - 1)) / n, h = 80, y = b.y + (b.h - h) / 2;
    const out: Shape[] = title(o, sid), roles = ["producer", "primary consumer", "secondary consumer", "tertiary consumer", "apex", "decomposer"];
    o.chain.forEach((c, i) => {
      const x = b.x + i * (w + gap);
      out.push(...labelledBox(`c${i}`, { x, y, w, h }, c, i === 0 ? "green" : o.color, false, sid),
        { k: "text", id: sid(`r${i}`), x: x + w / 2, y: y + h + 24, text: roles[Math.min(i, 4)], px: 14, color: "muted" });
      if (i < n - 1) out.push({ k: "path", id: sid(`a${i}`), d: arrowPath([x + w + 3, y + h / 2], [x + w + gap - 3, y + h / 2]), color: "orange", arrow: "end", width: 3, flow: true });
    });
    out.push({ k: "text", id: sid("note"), x: b.x + b.w / 2, y: y - 24, text: "arrows show the flow of energy", px: 15, color: "muted" });
    return out;
  },
};

// ------------------------------------------------------------------------------------------------ teaching templates
function code(o: Obj<"code">, sid: (n: string | number) => string): Shape[] {
  const b = inner(o), n = o.lines.length, out: Shape[] = title(o, sid);
  const bottomH = Math.max(120, Math.min(10, o.output.length) * 19 + 40), codeH = b.h - bottomH - 12;
  const longest = Math.max(20, ...o.lines.map((l) => l.code.length));
  const lh = Math.min(26, (codeH - 16) / n), px = Math.min(17, lh * 0.78, (b.w - 70) / (longest * 0.6));
  const running = o.step > n, cur = running ? 0 : o.step;
  out.push({ k: "rect", id: sid("bg"), x: b.x, y: b.y, w: b.w, h: codeH, color: "ink", soft: true, rx: 10 },
    { k: "text", id: sid("lang"), x: b.x + b.w - 12, y: b.y + 16, text: o.language, px: 13, color: "muted", anchor: "end" });
  if (cur) out.push({ k: "rect", id: sid("hl"), x: b.x + 4, y: b.y + 8 + (cur - 1) * lh, w: b.w - 8, h: lh, color: "yellow", fill: true, rx: 4 });
  o.lines.forEach((l, i) => {
    const y = b.y + 8 + i * lh + lh * 0.72;
    out.push({ k: "text", id: sid(`no${i}`), x: b.x + 34, y, text: String(i + 1), px: px * 0.85, color: "muted", anchor: "end", mono: true },
      { k: "text", id: sid(`l${i}`), x: b.x + 48, y, text: l.code || " ", px, color: cur && cur !== i + 1 ? "muted" : "ink", anchor: "start", mono: true, bold: cur === i + 1 });
  });
  const y0 = b.y + codeH + 12;
  if (running) {
    out.push({ k: "rect", id: sid("panel"), x: b.x, y: y0, w: b.w, h: bottomH, color: "green", soft: true, rx: 10 },
      { k: "text", id: sid("head"), x: b.x + 14, y: y0 + 22, text: o.output.length ? "▶ Output" : "▶ Runs with no output", px: 15, color: "green", anchor: "start", bold: true });
    o.output.slice(0, 10).forEach((t, i) => out.push({ k: "text", id: sid(`o${i}`), x: b.x + 14, y: y0 + 44 + i * 19, text: t || " ", px: Math.min(17, (b.w - 28) / (Math.max(30, t.length) * 0.6)), color: "ink", anchor: "start", mono: true }));
  } else {
    const note = cur ? o.lines[cur - 1].note || "(no note for this line)" : `Step ▶ to walk through the ${n} lines; the last step runs the program.`;
    out.push({ k: "rect", id: sid("panel"), x: b.x, y: y0, w: b.w, h: bottomH, color: "blue", soft: true, rx: 10 },
      { k: "text", id: sid("head"), x: b.x + 14, y: y0 + 22, text: cur ? `Line ${cur}` : "How to read this", px: 15, color: "blue", anchor: "start", bold: true });
    wrap(note, Math.floor((b.w - 28) / 9.6), Math.floor((bottomH - 34) / 23)).forEach((t, i) =>
      out.push({ k: "text", id: sid(`n${i}`), x: b.x + 14, y: y0 + 46 + i * 23, text: t, px: 17, color: "ink", anchor: "start" }));
  }
  return out;
}

function table(o: Obj<"table">, sid: (n: string | number) => string): Shape[] {
  const b = inner(o), c = o.columns.length, rh = Math.min(50, b.h / (o.rows.length + 1)), cw = b.w / c, out: Shape[] = title(o, sid);
  const h = rh * (o.rows.length + 1), y0 = b.y + (b.h - h) / 2;
  out.push({ k: "rect", id: sid("head"), x: b.x, y: y0, w: b.w, h: rh, color: o.color, fill: true, rx: 6 });
  if (o.highlight >= 0 && o.highlight < o.rows.length) out.push({ k: "rect", id: sid("hl"), x: b.x, y: y0 + rh * (o.highlight + 1), w: b.w, h: rh, color: "yellow", fill: true });
  o.columns.forEach((t, j) => out.push({ k: "text", id: sid(`h${j}`), x: b.x + cw * j + cw / 2, y: y0 + rh * 0.62, text: t, px: fit(t, cw - 8, 17), color: "ink", bold: true }));
  o.rows.forEach((row, i) => {
    const y = y0 + rh * (i + 1);
    out.push({ k: "path", id: sid(`g${i}`), d: `M${r1(b.x)},${r1(y + rh)} L${r1(b.x + b.w)},${r1(y + rh)}`, color: "muted", width: 1 });
    row.slice(0, c).forEach((t, j) => out.push({ k: "text", id: sid(`c${i}_${j}`), x: b.x + cw * j + cw / 2, y: y + rh * 0.62, text: t, px: fit(t, cw - 8, 17), color: "ink" }));
  });
  return out;
}

function funnel(o: Obj<"funnel">, sid: (n: string | number) => string): Shape[] {
  const b = inner(o), n = o.stages.length, fw = b.w * 0.58, sh = b.h / n, out: Shape[] = title(o, sid);
  const widthAt = (i: number) => fw * (1 - (0.62 * i) / n), cx = b.x + fw / 2;
  o.stages.forEach((s, i) => {
    const y = b.y + i * sh, w0 = widthAt(i) / 2, w1 = widthAt(i + 1) / 2, active = o.current === i + 1;
    out.push({ k: "path", id: sid(`s${i}`), d: `M${r1(cx - w0)},${r1(y + 3)} L${r1(cx + w0)},${r1(y + 3)} L${r1(cx + w1)},${r1(y + sh - 3)} L${r1(cx - w1)},${r1(y + sh - 3)} Z`,
      color: active ? "orange" : o.color, fill: active, soft: !active },
    { k: "text", id: sid(`t${i}`), x: cx, y: y + sh / 2 + 6, text: s.label, px: fit(s.label, w1 * 2 - 10, 19), color: "ink", bold: active });
    if (s.note) out.push({ k: "text", id: sid(`n${i}`), x: b.x + fw + 24, y: y + sh / 2 + 6, text: s.note, px: fit(s.note, b.w - fw - 30, 16), color: active ? "ink" : "muted", anchor: "start" });
  });
  return out;
}

function compare(o: Obj<"compare">, sid: (n: string | number) => string): Shape[] {
  const b = inner(o), gap = 60, w = (b.w - gap) / 2, out: Shape[] = title(o, sid);
  ([[o.left, "blue", b.x], [o.right, "orange", b.x + w + gap]] as const).forEach(([side, color, x], k) => {
    out.push({ k: "rect", id: sid(`card${k}`), x, y: b.y, w, h: b.h, color, soft: true, rx: 14 },
      { k: "text", id: sid(`name${k}`), x: x + w / 2, y: b.y + 34, text: side.name, px: fit(side.name, w - 20, 24), color, bold: true });
    let y = b.y + 78;
    side.points.forEach((p, i) => {
      wrap(p, Math.floor((w - 50) / 9.4), 3).forEach((t, j) => {
        out.push({ k: "text", id: sid(`p${k}_${i}_${j}`), x: x + 34, y, text: t, px: 17, color: "ink", anchor: "start" });
        if (!j) out.push({ k: "circle", id: sid(`d${k}_${i}`), cx: x + 20, cy: y - 6, r: 4, color, fill: true });
        y += 23;
      });
      y += 10;
    });
  });
  out.push({ k: "circle", id: sid("vs"), cx: b.x + b.w / 2, cy: b.y + b.h / 2, r: 24, color: "ink", soft: true },
    { k: "text", id: sid("vst"), x: b.x + b.w / 2, y: b.y + b.h / 2 + 6, text: "vs", px: 18, color: "ink", bold: true });
  return out;
}

/** Shapes for one object. Child ids are "<objectId>:<part>", stable across updates so the renderer can animate them. */
export function expand(o: SceneObject): Shape[] {
  const sid = (n: string | number) => `${o.id}:${n}`;
  try {
    return (EXPANDERS[o.type] as Expander<typeof o.type>)(o as never, sid);
  } catch {
    return [{ k: "text", id: sid("err"), x: W2, y: H2, text: `Couldn't draw "${o.type}"`, px: 16, color: "red" }];
  }
}
const W2 = 500, H2 = 300;

/** Path for an arrow connector, given the boxes (or points) it joins. */
export function routeArrow(from: Box | [number, number], to: Box | [number, number]): [[number, number], [number, number]] {
  const fb = Array.isArray(from) ? { x: from[0], y: from[1], w: 0, h: 0 } : from;
  const tb = Array.isArray(to) ? { x: to[0], y: to[1], w: 0, h: 0 } : to;
  const [a, b] = connect(fb, tb);
  return [Array.isArray(from) ? from : a, Array.isArray(to) ? to : b];
}
export { arrowPath };
