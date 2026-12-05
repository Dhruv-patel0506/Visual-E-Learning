// SVG + GSAP scene renderer. Draws validated scene objects with deterministic code: one <g> per object, one SVG
// element per shape, updated in place (only what changed is touched) and animated with GSAP. Text is always set with
// textContent and attributes with setAttribute on a fixed list, so model output can never inject markup or script.
import gsap from "gsap";
import { bounds, expand, PALETTE, routeArrow, type Shape, type Box, arrowPath } from "../../../shared/draw.ts";
import type { SceneState } from "../../../shared/scene.ts";
import type { Color, Op, SceneObject } from "../../../shared/schema.ts";

const NS = "http://www.w3.org/2000/svg";
const BOARD_BG = "#ffffff";

interface Drawn { obj: SceneObject; key: string; g: SVGGElement; els: Map<string, SVGElement> }

export class SceneRenderer {
  private svg: SVGSVGElement;
  private layer: SVGGElement;
  private drawn = new Map<string, Drawn>();
  private reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(svg: SVGSVGElement) {
    this.svg = svg;
    svg.replaceChildren();
    const defs = el("defs", {});
    for (const [name, hex] of Object.entries(PALETTE)) {
      const m = el("marker", { id: `arr-${name}`, viewBox: "0 0 10 10", refX: "8.5", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
      m.appendChild(el("path", { d: "M0,0 L10,5 L0,10 Z", fill: hex }));
      defs.appendChild(m);
    }
    svg.appendChild(defs);
    svg.appendChild(el("rect", { x: "0", y: "0", width: "1000", height: "600", fill: BOARD_BG }));
    this.layer = el("g", {}) as SVGGElement;
    svg.appendChild(this.layer);
  }

  /** Show a state immediately (joining, reconnecting, resyncing): no entrance animations. */
  load(state: SceneState) { this.sync(state, [], false); }

  /** Bring the board to `state`, animating what changed, then play explicit `animate` ops. */
  sync(state: SceneState, ops: Op[], animate = true) {
    const anim = animate && !this.reduced;
    const want = new Map(state.objects.map((o) => [o.id, o]));
    for (const [id, d] of this.drawn) if (!want.has(id)) {           // removed objects fade out
      this.drawn.delete(id);
      if (anim) gsap.to(d.g, { opacity: 0, duration: 0.35, onComplete: () => d.g.remove() }); else d.g.remove();
    }
    const boxes = new Map<string, Box>();
    for (const o of state.objects) if (o.type !== "arrow") {
      const shapes = expand(o);
      this.upsert(o, shapes, anim);
      const b = bounds(shapes); if (b) boxes.set(o.id, b);
    }
    for (const o of state.objects) if (o.type === "arrow") this.upsert(o, this.arrowShapes(o, boxes), anim);
    for (const o of state.objects) { const d = this.drawn.get(o.id); if (d) this.layer.appendChild(d.g); } // draw order
    this.svg.setAttribute("aria-label", state.a11y || (state.topic ? `Board: ${state.topic}` : "Empty board"));
    for (const op of ops) if (op.op === "animate") this.effect(op, boxes);
  }

  private arrowShapes(o: Extract<SceneObject, { type: "arrow" }>, boxes: Map<string, Box>): Shape[] {
    const end = (e: string | [number, number]) => (typeof e === "string" ? boxes.get(e) : e);
    const a = end(o.from), b = end(o.to);
    if (!a || !b) return [];
    const [p, q] = routeArrow(a, b);
    const shapes: Shape[] = [{ k: "path", id: `${o.id}:p`, d: arrowPath(p, q), color: o.color, dashed: o.dashed, arrow: o.both ? "both" : "end", width: 2.5 }];
    if (o.label) shapes.push({ k: "text", id: `${o.id}:l`, x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2 - 10, text: o.label, px: 16, color: o.color });
    return shapes;
  }

  private upsert(o: SceneObject, shapes: Shape[], anim: boolean) {
    const key = JSON.stringify(shapes);
    let d = this.drawn.get(o.id);
    const fresh = !d;
    if (!d) {
      const g = el("g", { "data-id": o.id }) as SVGGElement;
      this.layer.appendChild(g);
      d = { obj: o, key: "", g, els: new Map() };
      this.drawn.set(o.id, d);
    }
    if (d.key === key) return;
    const seen = new Set<string>();
    for (const s of shapes) {
      seen.add(s.id);
      const existing = d.els.get(s.id);
      if (existing && existing.tagName === tagOf(s)) { this.update(existing, s, anim && !fresh); continue; }
      existing?.remove();
      const node = this.create(s);
      d.g.appendChild(node);
      d.els.set(s.id, node);
      if (anim) this.enter(node, s, fresh ? 0 : 0.1);
    }
    for (const [id, node] of d.els) if (!seen.has(id)) {
      d.els.delete(id);
      if (anim) gsap.to(node, { opacity: 0, duration: 0.3, onComplete: () => node.remove() }); else node.remove();
    }
    d.obj = o; d.key = key;
  }

  private create(s: Shape): SVGElement {
    const node = el(tagOf(s), {});
    this.update(node, s, false);
    if (s.k === "path" && s.flow && !this.reduced) {                 // continuous "flow" along wires and pathways
      node.setAttribute("stroke-dasharray", "12 9");
      gsap.to(node, { attr: { "stroke-dashoffset": -84 }, duration: 2.2, ease: "none", repeat: -1 });
    }
    return node;
  }

  /** Writes a shape's attributes (tweening geometry when the element already exists). */
  private update(node: SVGElement, s: Shape, tween: boolean) {
    const color = PALETTE[s.k === "text" ? s.color : s.color as Color];
    const geo: Record<string, number> = {};
    const set = (k: string, v: string) => node.setAttribute(k, v);
    switch (s.k) {
      case "rect":
        Object.assign(geo, { x: s.x, y: s.y, width: s.w, height: s.h });
        set("rx", String(s.rx ?? 0));
        if (s.mask) { set("fill", BOARD_BG); set("stroke", "none"); }
        else paint(node, color, s.fill, s.soft, 2.5);
        break;
      case "circle": Object.assign(geo, { cx: s.cx, cy: s.cy, r: s.r }); paint(node, color, s.fill, s.soft, 2.5); break;
      case "ellipse": Object.assign(geo, { cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry }); paint(node, color, s.fill, s.soft, 2.5); break;
      case "path":
        set("d", s.d);
        paint(node, color, s.fill, s.soft, s.width ?? 2.5);
        if (!s.fill && !s.soft) set("fill", "none");
        if (s.dashed && !s.flow) set("stroke-dasharray", "8 7");
        set("stroke-linecap", "round"); set("stroke-linejoin", "round");
        if (s.arrow) set("marker-end", `url(#arr-${s.color})`); else node.removeAttribute("marker-end");
        if (s.arrow === "both") set("marker-start", `url(#arr-${s.color})`); else node.removeAttribute("marker-start");
        break;
      case "text":
        Object.assign(geo, { x: s.x, y: s.y });
        set("fill", color); set("font-size", String(s.px)); set("text-anchor", s.anchor ?? "middle");
        set("font-weight", s.bold ? "700" : "500"); set("class", s.mono ? "board-text mono" : "board-text");
        if (node.textContent !== s.text) node.textContent = s.text; // textContent only: never parsed as markup
        break;
    }
    const finite = Object.fromEntries(Object.entries(geo).filter(([, v]) => Number.isFinite(v)));
    if (tween && !this.reduced) gsap.to(node, { attr: finite, duration: 0.6, ease: "power2.out" });
    else for (const [k, v] of Object.entries(finite)) set(k, String(v));
  }

  /** Entrance: lines draw themselves, everything else fades/grows in. */
  private enter(node: SVGElement, s: Shape, delay: number) {
    if (s.k === "path" && !s.fill && !s.flow && "getTotalLength" in node) {
      let len = 0;
      try { len = (node as SVGPathElement).getTotalLength(); } catch { /* not rendered yet */ }
      if (len > 0) {
        const dash = node.getAttribute("stroke-dasharray");
        gsap.fromTo(node, { attr: { "stroke-dasharray": `${len} ${len}`, "stroke-dashoffset": len } },
          { attr: { "stroke-dashoffset": 0 }, duration: Math.min(1.2, 0.3 + len / 900), delay, ease: "power1.inOut",
            onComplete: () => { if (dash) node.setAttribute("stroke-dasharray", dash); else node.removeAttribute("stroke-dasharray"); node.removeAttribute("stroke-dashoffset"); } });
        return;
      }
    }
    gsap.from(node, { opacity: 0, duration: 0.5, delay: delay + (s.k === "text" ? 0.25 : 0), ease: "power1.out" });
  }

  private effect(op: Extract<Op, { op: "animate" }>, boxes: Map<string, Box>) {
    const d = this.drawn.get(op.id);
    if (!d || this.reduced) return;
    const g = d.g, b = boxes.get(op.id), origin = b ? `${b.x + b.w / 2}px ${b.y + b.h / 2}px` : "50% 50%";
    const t = { duration: op.duration, delay: op.delay };
    gsap.set(g, { svgOrigin: b ? `${b.x + b.w / 2} ${b.y + b.h / 2}` : undefined, transformOrigin: b ? undefined : origin });
    switch (op.effect) {
      case "fade_in": gsap.fromTo(g, { opacity: 0 }, { opacity: 1, ...t }); break;
      case "fade_out": gsap.to(g, { opacity: 0.12, ...t }); break;
      case "pulse": gsap.to(g, { scale: 1.08, yoyo: true, repeat: 3, ...t, duration: op.duration / 2 }); break;
      case "grow": gsap.from(g, { scale: 0, ...t, ease: "back.out(1.6)" }); break;
      case "shake": gsap.fromTo(g, { x: -8 }, { x: 0, ease: "elastic.out(1, 0.2)", ...t }); break;
      case "highlight":
        g.querySelectorAll("rect,circle,ellipse,path").forEach((n) => gsap.fromTo(n, { attr: { "stroke-width": 7 } }, { attr: { "stroke-width": Number(n.getAttribute("stroke-width") ?? 2.5) }, ...t, duration: Math.max(1.2, op.duration) }));
        break;
      case "move": if (op.to && b) gsap.to(g, { x: op.to.x - (b.x + b.w / 2), y: op.to.y - (b.y + b.h / 2), ease: "power2.inOut", ...t }); break;
      case "draw": g.querySelectorAll("path").forEach((n) => this.enter(n as SVGElement, { k: "path", id: "", d: "", color: "ink" }, op.delay)); break;
      case "flow":
        g.querySelectorAll("path").forEach((n) => { n.setAttribute("stroke-dasharray", "12 9"); gsap.to(n, { attr: { "stroke-dashoffset": -84 }, duration: 2.2, ease: "none", repeat: -1 }); });
        break;
    }
  }

  destroy() { gsap.killTweensOf(this.svg.querySelectorAll("*")); this.svg.replaceChildren(); this.drawn.clear(); }
}

function tagOf(s: Shape) { return s.k === "rect" ? "rect" : s.k === "circle" ? "circle" : s.k === "ellipse" ? "ellipse" : s.k === "text" ? "text" : "path"; }
function el(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
function paint(node: SVGElement, hex: string, fill?: boolean, soft?: boolean, width = 2.5) {
  node.setAttribute("stroke", hex);
  node.setAttribute("stroke-width", String(width));
  node.setAttribute("fill", fill || soft ? hex : "none");
  if (fill || soft) node.setAttribute("fill-opacity", fill ? "0.24" : "0.09"); else node.removeAttribute("fill-opacity");
}
