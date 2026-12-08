import { store } from "./store";
import { esc, icon, toast } from "./ui";

/**
 * Whiteboard available on every page (W or the floating button). Two modes:
 *  - Board: a clean dotted canvas for working things out
 *  - Annotate: transparent ink on top of the lesson, so a teacher can circle code live
 * A hovering "Back to lesson" button always returns to the course. Ink is saved per page.
 */
type Tool = "pen" | "hl" | "line" | "rect" | "text" | "eraser";
interface Stroke {
  tool: Tool;
  color: string;
  w: number;
  pts: number[]; // x,y pairs in CSS px
  text?: string;
}

const COLORS = ["#111827", "#2563eb", "#e11d48", "#16a34a", "#f59e0b", "#a855f7", "#ffffff"];
let root: HTMLElement;
let cv: HTMLCanvasElement;
let g: CanvasRenderingContext2D;
let strokes: Stroke[] = [];
let redo: Stroke[] = [];
let tool: Tool = "pen";
let color = COLORS[1];
let width = 4;
let key = "global";
let label = "";
let mode: "board" | "annotate" = "board";
let onBack: () => void = () => {};

export const isBoardOpen = () => root?.classList.contains("open");

export function mountWhiteboard() {
  root = document.createElement("div");
  root.className = "wb";
  root.innerHTML = `
    <canvas class="wb-canvas"></canvas>
    <div class="wb-tools" role="toolbar" aria-label="Whiteboard tools">
      ${(["pen", "hl", "line", "rect", "text", "eraser"] as Tool[]).map((t) => `<button class="icon-btn" data-tool="${t}" title="${t === "hl" ? "highlighter" : t}" aria-label="${t === "hl" ? "highlighter" : t}">${icon(t === "hl" ? "hl" : t, 18)}</button>`).join("")}
      <span class="sep"></span>
      ${COLORS.map((c) => `<button class="swatch" data-color="${c}" style="--c:${c}" aria-label="color ${c}"></button>`).join("")}
      <input type="range" min="2" max="24" value="4" aria-label="Stroke width"/>
      <span class="sep"></span>
      <button class="icon-btn" data-act="undo" title="Undo (Ctrl+Z)" aria-label="Undo">${icon("undo", 18)}</button>
      <button class="icon-btn" data-act="clear" title="Clear" aria-label="Clear">${icon("trash", 18)}</button>
      <span class="sep"></span>
      <div class="seg-ctl"><button data-mode="board">Board</button><button data-mode="annotate">Annotate lesson</button></div>
    </div>
    <div class="wb-label"></div>
    <button class="back-fab">${icon("book", 18)} <span>Back to lesson</span></button>`;
  document.body.appendChild(root);
  cv = root.querySelector("canvas")!;
  g = cv.getContext("2d")!;

  root.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool as Tool)));
  root.querySelectorAll<HTMLElement>("[data-color]").forEach((b) => b.addEventListener("click", () => setColor(b.dataset.color!)));
  root.querySelector<HTMLInputElement>("input[type=range]")!.addEventListener("input", (e) => (width = Number((e.target as HTMLInputElement).value)));
  root.querySelector("[data-act=undo]")!.addEventListener("click", undo);
  root.querySelector("[data-act=clear]")!.addEventListener("click", () => {
    if (!strokes.length) return;
    redo = [...strokes];
    strokes = [];
    persist();
    draw();
    toast("Board cleared. Ctrl+Z to undo");
  });
  root.querySelectorAll<HTMLElement>("[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as "board" | "annotate")));
  root.querySelector(".back-fab")!.addEventListener("click", () => {
    closeBoard();
    onBack();
  });
  setTool("pen");
  setColor(color);
  wireDrawing();
  addEventListener("resize", () => isBoardOpen() && fit());
}

function setTool(t: Tool) {
  tool = t;
  root.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  cv.style.cursor = t === "text" ? "text" : t === "eraser" ? "cell" : "crosshair";
}
function setColor(c: string) {
  color = c;
  root.querySelectorAll<HTMLElement>("[data-color]").forEach((b) => b.classList.toggle("on", b.dataset.color === c));
  if (tool === "eraser") setTool("pen");
}
function setMode(m: "board" | "annotate") {
  mode = m;
  root.classList.toggle("annotate", m === "annotate");
  root.querySelectorAll<HTMLElement>("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  if (m === "board" && color === "#ffffff") setColor(COLORS[1]);
}

export function openBoard(opts: { key: string; label: string; back: () => void; mode?: "board" | "annotate" }) {
  key = opts.key;
  label = opts.label;
  onBack = opts.back;
  strokes = store.board(key) as Stroke[];
  redo = [];
  root.querySelector(".wb-label")!.innerHTML = `${icon("pen", 14)} ${esc(label)}`;
  root.querySelector(".back-fab span")!.textContent = opts.label.startsWith("Lesson") ? "Back to lesson" : "Back to course";
  setMode(opts.mode ?? mode);
  root.classList.add("open");
  document.body.classList.add("wb-open");
  fit();
}

export function closeBoard() {
  root.classList.remove("open");
  document.body.classList.remove("wb-open");
}

export function toggleBoard(opts: Parameters<typeof openBoard>[0]) {
  isBoardOpen() ? closeBoard() : openBoard(opts);
}

function fit() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  cv.style.width = `${innerWidth}px`;
  cv.style.height = `${innerHeight}px`;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function persist() {
  store.setBoard(key, strokes);
}

export function undo() {
  const s = strokes.pop();
  if (s) redo.push(s);
  else if (redo.length) strokes = redo.splice(0); // undo a clear
  persist();
  draw();
}

function paint(s: Stroke) {
  const p = s.pts;
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";
  g.strokeStyle = s.color;
  g.fillStyle = s.color;
  g.lineWidth = s.tool === "hl" ? s.w * 4 : s.w;
  g.globalAlpha = s.tool === "hl" ? 0.28 : 1;
  if (s.tool === "eraser") {
    g.globalCompositeOperation = "destination-out";
    g.lineWidth = s.w * 5;
  }
  if (s.tool === "text" && s.text) {
    g.font = `600 ${12 + s.w * 3}px ui-sans-serif, system-ui, sans-serif`;
    g.textBaseline = "top";
    s.text.split("\n").forEach((ln, i) => g.fillText(ln, p[0], p[1] + i * (16 + s.w * 3.4)));
  } else if (s.tool === "line" && p.length >= 4) {
    g.beginPath();
    g.moveTo(p[0], p[1]);
    g.lineTo(p[p.length - 2], p[p.length - 1]);
    g.stroke();
    // arrowhead: lines double as arrows, the most common whiteboard mark
    const [x1, y1, x2, y2] = [p[0], p[1], p[p.length - 2], p[p.length - 1]];
    const a = Math.atan2(y2 - y1, x2 - x1);
    const L = 10 + s.w * 2;
    g.beginPath();
    g.moveTo(x2, y2);
    g.lineTo(x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45));
    g.moveTo(x2, y2);
    g.lineTo(x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45));
    g.stroke();
  } else if (s.tool === "rect" && p.length >= 4) {
    g.strokeRect(p[0], p[1], p[p.length - 2] - p[0], p[p.length - 1] - p[1]);
  } else if (p.length >= 2) {
    g.beginPath();
    g.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length - 2; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
      g.quadraticCurveTo(p[i], p[i + 1], mx, my);
    }
    g.lineTo(p[p.length - 2], p[p.length - 1]);
    if (p.length === 2) g.lineTo(p[0] + 0.1, p[1]);
    g.stroke();
  }
  g.restore();
}

function draw(live?: Stroke) {
  g.clearRect(0, 0, cv.width, cv.height);
  strokes.forEach(paint);
  if (live) paint(live);
}

function wireDrawing() {
  let cur: Stroke | null = null;
  cv.addEventListener("pointerdown", (e) => {
    if (tool === "text") {
      placeText(e.clientX, e.clientY);
      return;
    }
    cv.setPointerCapture(e.pointerId);
    cur = { tool, color, w: width, pts: [e.clientX, e.clientY] };
  });
  cv.addEventListener("pointermove", (e) => {
    if (!cur) return;
    const evs = (e.getCoalescedEvents?.() ?? [e]) as PointerEvent[];
    if (cur.tool === "line" || cur.tool === "rect") cur.pts = [cur.pts[0], cur.pts[1], e.clientX, e.clientY];
    else for (const ev of evs) cur.pts.push(ev.clientX, ev.clientY);
    draw(cur);
  });
  const end = () => {
    if (!cur) return;
    strokes.push(cur);
    redo = [];
    cur = null;
    persist();
    draw();
  };
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);
}

function placeText(x: number, y: number) {
  const ta = document.createElement("textarea");
  ta.className = "wb-text";
  ta.style.left = `${x}px`;
  ta.style.top = `${y}px`;
  ta.style.color = color;
  ta.style.fontSize = `${12 + width * 3}px`;
  root.appendChild(ta);
  setTimeout(() => ta.focus());
  const commit = () => {
    const text = ta.value.trim();
    ta.remove();
    if (!text) return;
    strokes.push({ tool: "text", color, w: width, pts: [x, y], text });
    persist();
    draw();
  };
  ta.addEventListener("blur", commit);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) ta.blur();
    e.stopPropagation();
  });
}
