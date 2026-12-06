// The teacher's whiteboard over the board: pen (pressure-sensitive with a stylus), highlighter, line, arrow,
// rectangle, ellipse, eraser, colours and widths. Students see each finished stroke; only the teacher can draw.
import { useEffect, useRef, useState } from "react";
import { TOOLS, type Stroke } from "../../shared/ink.ts";
import { drawStroke, hits } from "./ink.ts";

export type Tool = (typeof TOOLS)[number] | "eraser" | "off";
export interface Pen { tool: Tool; color: string; width: number }
export const COLORS = ["#111827", "#dc2626", "#2563eb", "#16a34a", "#ea580c", "#9333ea", "#facc15", "#ffffff"];

export function InkLayer({ strokes, pen, onStroke, onErase }: { strokes: Stroke[]; pen?: Pen; onStroke?(s: Stroke): void; onErase?(ids: string[]): void }) {
  const canvas = useRef<HTMLCanvasElement>(null), draft = useRef<Stroke | null>(null), erased = useRef(new Set<string>()), penSeen = useRef(false);
  const [, redraw] = useState(0);
  const active = !!pen && pen.tool !== "off";

  const paint = () => {
    const c = canvas.current; if (!c) return;
    const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const ctx = c.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(c.width / 1000, 0, 0, c.height / 600, 0, 0);
    for (const s of strokes) if (!erased.current.has(s.id)) drawStroke(ctx, s);
    if (draft.current) drawStroke(ctx, draft.current);
  };
  useEffect(paint);
  useEffect(() => { const ro = new ResizeObserver(paint); ro.observe(canvas.current!); return () => ro.disconnect(); });
  useEffect(() => { erased.current.clear(); }, [strokes]);

  const at = (e: React.PointerEvent): [number, number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 1000, ((e.clientY - r.top) / r.height) * 600, e.pointerType === "mouse" ? 0.5 : e.pressure || 0.5];
  };
  const palm = (e: React.PointerEvent) => { if (e.pointerType === "pen") penSeen.current = true; return e.pointerType === "touch" && penSeen.current; };
  const erase = (e: React.PointerEvent) => {
    const [x, y] = at(e);
    for (const s of strokes) if (!erased.current.has(s.id) && hits(s, x, y, 8)) erased.current.add(s.id);
    redraw((n) => n + 1);
  };

  return (
    <canvas ref={canvas} className={`ink ${active ? "drawing" : ""}`} aria-hidden="true"
      onPointerDown={(e) => {
        if (!active || palm(e) || e.button > 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (pen!.tool === "eraser") { erased.current.clear(); return erase(e); }
        draft.current = { id: crypto.randomUUID().slice(0, 18), tool: pen!.tool as Stroke["tool"], color: pen!.color, width: pen!.width, points: [at(e)] };
        paint();
      }}
      onPointerMove={(e) => {
        if (!active || palm(e) || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        if (pen!.tool === "eraser") return erase(e);
        const d = draft.current; if (!d) return;
        const p = at(e), last = d.points[d.points.length - 1];
        if (d.tool === "pen" || d.tool === "highlighter") { if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 1.5 && d.points.length < 2000) d.points.push(p); }
        else d.points = [d.points[0], p];
        paint();
      }}
      onPointerUp={() => {
        if (pen?.tool === "eraser") { if (erased.current.size) onErase?.([...erased.current]); return; }
        const d = draft.current; draft.current = null;
        if (d) onStroke?.(d);
      }}
      onPointerCancel={() => { draft.current = null; paint(); }} />
  );
}

export function InkToolbar({ pen, setPen, onUndo, onClear, onSave }: { pen: Pen; setPen(p: Pen): void; onUndo(): void; onClear(): void; onSave(): void }) {
  const tools: [Tool, string, string][] = [["off", "👆", "Pointer (no drawing)"], ["pen", "✏️", "Pen"], ["highlighter", "🖍", "Highlighter"], ["line", "╱", "Line"],
    ["arrow", "➚", "Arrow"], ["rect", "▭", "Rectangle"], ["ellipse", "◯", "Ellipse"], ["eraser", "🧽", "Eraser (erases whole strokes)"]];
  return (
    <div className="row inkbar" role="toolbar" aria-label="Whiteboard">
      {tools.map(([t, icon, name]) => <button key={t} className={pen.tool === t ? "on" : ""} onClick={() => setPen({ ...pen, tool: t })} title={name} aria-label={name} aria-pressed={pen.tool === t}>{icon}</button>)}
      <span className="sep" />
      {COLORS.map((c) => <button key={c} className={`swatch ${pen.color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setPen({ ...pen, color: c, tool: pen.tool === "off" || pen.tool === "eraser" ? "pen" : pen.tool })} aria-label={`Colour ${c}`} />)}
      <input type="color" value={pen.color} onChange={(e) => setPen({ ...pen, color: e.target.value })} aria-label="Custom colour" />
      <input type="range" min={1} max={24} value={pen.width} onChange={(e) => setPen({ ...pen, width: Number(e.target.value) })} aria-label="Line width" />
      <span className="sep" />
      <button onClick={onUndo} title="Undo my last stroke">↶ Undo</button>
      <button onClick={onClear}>Clear ink</button>
      <button onClick={onSave} title="Save the board (image + data) to this device">💾 Save</button>
    </div>
  );
}
