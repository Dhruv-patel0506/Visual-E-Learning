// Teacher's whiteboard over any app (and over the 3D view): pen with real stylus pressure, highlighter, hand-drawn
// arrows / boxes / circles, text notes, eraser, undo/redo, and an optional board background for teaching from a
// blank page. "✋ 3D" passes the pointer through so the teacher can rotate the 3D model while the notes stay.
// Annotations stay on screen after drawing ends, until cleared (Alt+C or 🗑).
import { getStroke } from "perfect-freehand";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { arrowHead, ellipse, line, outlinePath, rect, seeded, strokePath, type Pt } from "../ink";

type Tool = "pen" | "highlighter" | "arrow" | "rect" | "ellipse" | "text" | "eraser" | "hand";
type Board = "none" | "dark" | "white";
type Item =
  | { kind: "ink"; color: string; size: number; pts: number[][]; pen: boolean; alpha: number }
  | { kind: "arrow" | "rect" | "ellipse"; color: string; size: number; a: Pt; b: Pt; seed: string }
  | { kind: "text"; color: string; size: number; at: Pt; text: string };

const COLORS = ["#ffe066", "#ff5a6e", "#5aa9ff", "#3ddc97", "#ffffff", "#111827"];
const TOOLS: [Tool, string, string][] = [
  ["pen", "✎", "Pen (P)"], ["highlighter", "▍", "Highlighter (H)"], ["arrow", "➚", "Arrow (A)"], ["rect", "▭", "Box (B)"],
  ["ellipse", "◯", "Circle (O)"], ["text", "T", "Text (T)"], ["eraser", "⌫", "Eraser (E)"], ["hand", "✋", "Use the 3D view / apps (M)"],
];
const KEYS: Record<string, Tool> = { p: "pen", h: "highlighter", a: "arrow", b: "rect", o: "ellipse", t: "text", e: "eraser", m: "hand" };
const HISTORY = 100;

function box(a: Pt, b: Pt) {
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
}

function shapePath(it: Extract<Item, { a: Pt }>): string[] {
  const rnd = seeded(it.seed), { x, y, w, h } = box(it.a, it.b);
  const strokes: Pt[][] = it.kind === "arrow" ? [line(it.a, it.b, rnd), ...arrowHead(it.a, it.b)]
    : [it.kind === "rect" ? rect(x, y, w, h, rnd) : ellipse(x + 6, y + 6, Math.max(0, w - 12), Math.max(0, h - 12), rnd)];
  return strokes.map((s) => strokePath(s, 1, it.size));
}

function inkPath(it: Extract<Item, { kind: "ink" }>, last: boolean): string {
  return outlinePath(getStroke(it.pts, { size: it.size, thinning: it.alpha < 1 ? 0 : 0.55, smoothing: 0.5,
    streamline: 0.45, simulatePressure: !it.pen && it.alpha === 1, last }));
}

/** Is point p within r px of the item? Used by the eraser. */
function hits(it: Item, p: Pt, r = 12): boolean {
  if (it.kind === "ink") return it.pts.some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < r + it.size / 2);
  if (it.kind === "text") {
    const w = it.text.length * it.size * 0.6;
    return p[0] > it.at[0] - r && p[0] < it.at[0] + w + r && p[1] > it.at[1] - it.size - r && p[1] < it.at[1] + r;
  }
  const { x, y, w, h } = box(it.a, it.b);
  if (it.kind === "arrow") {
    const [ax, ay] = it.a, [bx, by] = it.b, L = Math.hypot(bx - ax, by - ay) || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / (L * L)));
    return Math.hypot(ax + t * (bx - ax) - p[0], ay + t * (by - ay) - p[1]) < r + it.size;
  }
  const inside = p[0] > x - r && p[0] < x + w + r && p[1] > y - r && p[1] < y + h + r;
  const deep = p[0] > x + r && p[0] < x + w - r && p[1] > y + r && p[1] < y + h - r;
  return inside && !deep; // the outline, not the empty middle
}

interface Props {
  active: boolean;
  clearToken: number;
  onDone?: () => void;      // desktop overlay: "Done" leaves draw mode (the website's whiteboard page has none)
  contained?: boolean;      // website: fill the parent box instead of the whole screen
  defaultBoard?: Board;
}

export default function Whiteboard({ active, clearToken, onDone, contained, defaultBoard = "none" }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [past, setPast] = useState<Item[][]>([]);
  const [future, setFuture] = useState<Item[][]>([]);
  const [live, setLive] = useState<Item | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(defaultBoard === "white" ? COLORS[5] : COLORS[0]); // dark ink on a white board
  const [size, setSize] = useState(6);
  const [board, setBoard] = useState<Board>(defaultBoard);
  const [typing, setTyping] = useState<{ at: Pt; text: string } | null>(null);
  const erasing = useRef(false);
  const text = useRef<HTMLInputElement>(null);

  const commit = (next: Item[]) => {
    setPast((p) => [...p.slice(-HISTORY + 1), items]);
    setFuture([]);
    setItems(next);
  };
  const undo = () => { if (!past.length) return; setFuture((f) => [items, ...f]); setItems(past[past.length - 1]); setPast(past.slice(0, -1)); };
  const redo = () => { if (!future.length) return; setPast((p) => [...p, items]); setItems(future[0]); setFuture(future.slice(1)); };
  const clear = () => { if (items.length) commit([]); };

  const latest = useRef(items);
  latest.current = items;
  useEffect(() => { // Alt+C: clear the ink (undoable)
    const cur = latest.current;
    if (!clearToken || !cur.length) return;
    setPast((p) => [...p.slice(-HISTORY + 1), cur]);
    setFuture([]);
    setItems([]);
  }, [clearToken]);
  useEffect(() => { if (typing) text.current?.focus(); }, [typing]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (typing || el?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el?.tagName ?? "")) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); redo(); return; }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && KEYS[k]) setTool(KEYS[k]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Coordinates relative to the drawing box (equal to screen coordinates in the full-screen overlay).
  const box = (e: ReactPointerEvent) => (e.currentTarget as Element).getBoundingClientRect();
  const at = (e: ReactPointerEvent): Pt => { const r = box(e); return [e.clientX - r.left, e.clientY - r.top]; };
  const erase = (p: Pt) => {
    const keep = items.filter((it) => !hits(it, p));
    if (keep.length !== items.length) {
      if (!erasing.current) { setPast((h) => [...h.slice(-HISTORY + 1), items]); setFuture([]); erasing.current = true; }
      setItems(keep);
    }
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!active || e.button !== 0 || tool === "hand") return;
    e.preventDefault(); // no text selection, and no focus change that would blur a text note being typed
    if (typing) { finishText(); return; }
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    if (tool === "eraser") { erasing.current = false; erase(p); return; }
    if (tool === "text") { setTyping({ at: p, text: "" }); return; }
    if (tool === "pen" || tool === "highlighter") {
      const hl = tool === "highlighter";
      setLive({ kind: "ink", color, size: hl ? size * 3.5 : size, pts: [[...p, e.pressure || 0.5]], pen: e.pointerType === "pen", alpha: hl ? 0.38 : 1 });
      return;
    }
    setLive({ kind: tool, color, size: Math.max(3, size * 0.7), a: p, b: p, seed: `${Date.now()}-${Math.random()}` });
  };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (tool === "eraser" && e.buttons === 1) { erase(at(e)); return; }
    if (!live) return;
    if (live.kind === "ink") setLive({ ...live, pts: [...live.pts, [...at(e), e.pressure || 0.5]] });
    else if (live.kind !== "text") setLive({ ...live, b: at(e) });
  };
  const up = () => {
    erasing.current = false;
    if (!live) return;
    const tiny = live.kind !== "ink" && live.kind !== "text" && Math.hypot(live.b[0] - live.a[0], live.b[1] - live.a[1]) < 6;
    if (!tiny) commit([...items, live]);
    setLive(null);
  };
  const finishText = () => {
    if (typing?.text.trim()) commit([...items, { kind: "text", color, size: 14 + size * 2, at: typing.at, text: typing.text.trim() }]);
    setTyping(null);
  };

  const render = (it: Item, i: number | string, last = true) => {
    if (it.kind === "ink") return <path key={i} d={inkPath(it, last)} fill={it.color} opacity={it.alpha} />;
    if (it.kind === "text") return <text key={i} x={it.at[0]} y={it.at[1]} fill={it.color} fontSize={it.size} className="wb-text">{it.text}</text>;
    return <g key={i} fill={it.color}>{shapePath(it).map((d, j) => <path key={j} d={d} />)}</g>;
  };

  const Wrap = contained ? "div" : "span";
  return (
    <Wrap className={contained ? "wb-contained" : "wb-overlay"}>
      {(active || contained) && board !== "none" && <div className={`wb-board ${board}`} aria-hidden="true" />}
      <svg className={`wb-ink ${active && tool !== "hand" ? "on" : ""} tool-${tool}`} width="100%" height="100%"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {items.map((it, i) => render(it, i))}
        {live && render(live, "live", false)}
      </svg>
      {typing && (
        <input ref={text} className="wb-typing panel" style={{ left: typing.at[0], top: typing.at[1] - 24, color }}
          value={typing.text} placeholder="Type, then Enter" aria-label="Text note"
          onChange={(e) => setTyping({ ...typing, text: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter") finishText(); if (e.key === "Escape") setTyping(null); }}
          onBlur={finishText} />
      )}
      {active && (
        <div className="pen-bar panel" role="toolbar" aria-label="Whiteboard">
          {TOOLS.map(([t, icon, label]) => (
            <button key={t} className={`tool ${tool === t ? "on" : ""}`} onClick={() => setTool(t)} title={label} aria-label={label}
              aria-pressed={tool === t}>{icon}</button>
          ))}
          <span className="sep" />
          {COLORS.map((c) => <button key={c} className={`swatch ${c === color ? "on" : ""}`} style={{ background: c }}
            onClick={() => setColor(c)} aria-label={`Colour ${c}`} />)}
          <select value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Size">
            <option value={3}>Fine</option><option value={6}>Medium</option><option value={12}>Marker</option>
          </select>
          <select value={board} onChange={(e) => setBoard(e.target.value as Board)} aria-label="Background">
            <option value="none">Over my screen</option><option value="dark">Blackboard</option><option value="white">Whiteboard</option>
          </select>
          <span className="sep" />
          <button className="icon" onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)">↶</button>
          <button className="icon" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)">↷</button>
          <button className="icon" onClick={clear} title="Clear (Alt+C)">🗑</button>
          {onDone && <button className="btn" onClick={() => { finishText(); onDone(); }}>Done (Alt+D)</button>}
        </div>
      )}
    </Wrap>
  );
}
