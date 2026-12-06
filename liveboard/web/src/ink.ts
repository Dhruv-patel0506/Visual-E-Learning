// Drawing whiteboard strokes on a 2D canvas (live layer and saved images share this code).
import type { Stroke } from "../../shared/ink.ts";

/** Draws one stroke. The context is already scaled to board units (1000 x 600). */
export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke) {
  const p = s.points, [x0, y0] = p[0], [x1, y1] = p[p.length - 1];
  ctx.save();
  ctx.strokeStyle = s.color; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.globalAlpha = s.tool === "highlighter" ? 0.35 : 1;
  ctx.lineWidth = s.tool === "highlighter" ? s.width * 3 : s.width;
  ctx.beginPath();
  switch (s.tool) {
    case "pen":
      if (p.length === 1) { ctx.fillStyle = s.color; ctx.arc(x0, y0, s.width / 2, 0, Math.PI * 2); ctx.fill(); break; }
      for (let i = 1; i < p.length; i++) { // pressure-sensitive: each segment gets its own width (mouse reports 0.5)
        ctx.beginPath(); ctx.lineWidth = s.width * (0.4 + 1.2 * p[i][2]);
        ctx.moveTo(p[i - 1][0], p[i - 1][1]); ctx.lineTo(p[i][0], p[i][1]); ctx.stroke();
      }
      break;
    case "highlighter": p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); break;
    case "line": case "arrow":
      ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      if (s.tool === "arrow") {
        const a = Math.atan2(y1 - y0, x1 - x0), h = 8 + s.width * 2;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - h * Math.cos(a - 0.45), y1 - h * Math.sin(a - 0.45));
        ctx.moveTo(x1, y1); ctx.lineTo(x1 - h * Math.cos(a + 0.45), y1 - h * Math.sin(a + 0.45)); ctx.stroke();
      }
      break;
    case "rect": ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); break;
    case "ellipse": ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2); ctx.stroke(); break;
  }
  ctx.restore();
}

/** Is board point (x, y) within r of the stroke? Used by the eraser (whole-stroke erase). */
export function hits(s: Stroke, x: number, y: number, r: number): boolean {
  const p = s.points, [x0, y0] = p[0], [x1, y1] = p[p.length - 1];
  const near = (ax: number, ay: number, bx: number, by: number) => { // distance from (x, y) to segment a-b
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
    return Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= r + s.width / 2;
  };
  if (s.tool === "pen" || s.tool === "highlighter") return p.length === 1 ? near(x0, y0, x0, y0) : p.some((q, i) => i > 0 && near(p[i - 1][0], p[i - 1][1], q[0], q[1]));
  if (s.tool === "line" || s.tool === "arrow") return near(x0, y0, x1, y1);
  if (s.tool === "rect") return near(x0, y0, x1, y0) || near(x1, y0, x1, y1) || near(x1, y1, x0, y1) || near(x0, y1, x0, y0);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2 || 1, ry = Math.abs(y1 - y0) / 2 || 1; // ellipse outline
  return Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry) <= r + s.width / 2;
}
