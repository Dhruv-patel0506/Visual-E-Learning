// Hand-drawn ink geometry shared by the AI layer and the teacher's whiteboard: seeded jitter so a shape always
// looks the same, and perfect-freehand outlines for natural pen strokes.
import { getStroke } from "perfect-freehand";

export type Pt = [number, number];

export function seeded(id: string) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

export function line(a: Pt, b: Pt, rnd: () => number, n = 24): Pt[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = -(b[1] - a[1]) / (len || 1), ny = (b[0] - a[0]) / (len || 1);
  const bow = (rnd() - 0.5) * Math.min(18, len * 0.04);
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1), s = Math.sin(Math.PI * t) * bow;
    return [a[0] + (b[0] - a[0]) * t + nx * s, a[1] + (b[1] - a[1]) * t + ny * s] as Pt;
  });
}

export function ellipse(x: number, y: number, w: number, h: number, rnd: () => number): Pt[] {
  const cx = x + w / 2, cy = y + h / 2, start = rnd() * Math.PI * 2;
  return Array.from({ length: 64 }, (_, i) => {
    const t = start + (i / 63) * Math.PI * 2.12; // slight overshoot, like a real pen
    const wob = 1 + (rnd() - 0.5) * 0.04;
    return [cx + (w / 2 + 6) * Math.cos(t) * wob, cy + (h / 2 + 6) * Math.sin(t) * wob] as Pt;
  });
}

export function rect(x: number, y: number, w: number, h: number, rnd: () => number): Pt[] {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + 2]].flatMap((p, i, a) =>
    i === 0 ? [] : line(a[i - 1] as Pt, p as Pt, rnd, 10));
}

export function diamond(cx: number, cy: number, w: number, h: number, rnd: () => number): Pt[] {
  const p: Pt[] = [[cx, cy - h / 2], [cx + w / 2, cy], [cx, cy + h / 2], [cx - w / 2, cy], [cx, cy - h / 2]];
  return p.flatMap((q, i) => (i === 0 ? [] : line(p[i - 1], q, rnd, 10)));
}

export function arrowHead(from: Pt, to: Pt): Pt[][] {
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]), L = 16;
  return [-0.45, 0.45].map((d) => [to, [to[0] - L * Math.cos(ang + d), to[1] - L * Math.sin(ang + d)] as Pt]);
}

export function strokePath(points: Pt[], progress: number, size = 5): string {
  const n = Math.max(2, Math.ceil(points.length * Math.min(1, progress)));
  return outlinePath(getStroke(points.slice(0, n), { size, thinning: 0.45, smoothing: 0.6, streamline: 0.4, last: progress >= 1 }));
}

export function outlinePath(outline: number[][]): string {
  if (!outline.length) return "";
  const d = outline.reduce((acc, [x0, y0], i, arr) => {
    const [x1, y1] = arr[(i + 1) % arr.length];
    acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    return acc;
  }, ["M", ...outline[0], "Q"] as (string | number)[]);
  return d.join(" ") + " Z";
}
