// Live Explainer scene, version 1: a narrated, step-by-step animated drawing (the HeyClicky-style "real-time graphic").
// The AI returns data only. Each element appears at a narration step ("at") and is drawn in by the browser; each step
// can highlight elements, walk a code listing line by line (with the variables after that line), or print output.
// Freehand outlines (a jet, a heart, veins) are SVG path data restricted to path commands and numbers, rendered as an
// attribute by React: no markup, no scripts, no URLs. Board units: x 0..1000, y 0..600.
// Parsing is lenient where it is safe: unknown keys are stripped and empty placeholders ("", null, {}) ignored.
import { z } from "zod";
import { Color, CodeText, Id, Label, clamp } from "./schema.ts";
import { Overlay } from "./overlay.ts";
import { compile } from "./expr.ts";

const X = z.number().finite().transform((n) => clamp(n, 0, 1000));
const Y = z.number().finite().transform((n) => clamp(n, 0, 600));
const Pt = z.tuple([X, Y]);
const At = z.number().int().min(0).max(19).default(0);
const obj = z.object; // strips unknown keys: nothing unexpected is kept, and a stray field does not lose the element
const common = { id: Id, at: At, color: Color.default("ink") };
/** SVG path data: commands and numbers only, starting with a move. */
export const PathData = z.string().max(4000).regex(/^\s*[Mm][MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]*$/, "path data: commands and numbers only");

const Num = z.number().finite().transform((n) => clamp(n, -1e6, 1e6));
/** y = f(x) in the safe expression language of shared/expr.ts (never JavaScript). */
const Fn = z.string().max(80).refine((f) => { try { compile(f); return true; } catch { return false; } }, "unsupported formula");

export const ELEMENTS = ["box", "circle", "text", "arrow", "path", "table", "code", "array", "chart"] as const;
const Element = z.discriminatedUnion("kind", [
  obj({ ...common, kind: z.literal("box"), x: X, y: Y, w: X, h: Y, label: Label(60).optional(), fill: z.boolean().default(false) }),
  obj({ ...common, kind: z.literal("circle"), x: X, y: Y, r: z.number().finite().transform((n) => clamp(n, 4, 300)),
    label: Label(60).optional(), fill: z.boolean().default(false) }),
  obj({ ...common, kind: z.literal("text"), x: X, y: Y, text: Label(120), size: z.enum(["sm", "md", "lg"]).default("md") }),
  // A connector through 2-8 points; "flow" animates dashes along it (blood, air, data moving).
  obj({ ...common, kind: z.literal("arrow"), points: z.array(Pt).min(2).max(8), label: Label(40).optional(),
    curve: z.boolean().default(false), flow: z.boolean().default(false), head: z.boolean().default(true) }),
  // A freehand outline: the shape of the real thing (aircraft, organ, vessel, machine part).
  obj({ ...common, kind: z.literal("path"), d: PathData, fill: z.boolean().default(false), flow: z.boolean().default(false),
    label: Label(40).optional(), lx: X.optional(), ly: Y.optional() }),
  obj({ ...common, kind: z.literal("table"), x: X, y: Y, w: X.default(400), title: Label(60).optional(),
    columns: z.array(Label(24)).min(1).max(6), rows: z.array(z.array(Label(32)).max(6)).max(8), highlight: z.number().int().min(-1).max(7).default(-1) }),
  obj({ ...common, kind: z.literal("code"), x: X, y: Y, w: X.default(520), language: Label(20).default("python"),
    lines: z.array(CodeText(90)).min(1).max(18) }),
  // A row of cells: a list, a NumPy array, a tensor slice, a stack.
  obj({ ...common, kind: z.literal("array"), x: X, y: Y, cells: z.array(Label(12)).min(1).max(16), label: Label(40).optional(),
    index: z.boolean().default(true) }),
  // A real chart, computed in the browser: data points, a formula curve, and with "fit" a line that learns the points
  // by gradient descent, step by step, showing the cost falling (regression, loss, training).
  obj({ ...common, kind: z.literal("chart"), x: X, y: Y, w: X.default(420), h: Y.default(280), title: Label(60).optional(),
    xlabel: Label(30).optional(), ylabel: Label(30).optional(), points: z.array(z.tuple([Num, Num])).max(40).default([]),
    fn: Fn.optional(), fit: z.boolean().default(false) }),
]);
export type SketchElement = z.infer<typeof Element>;

/** Program output: keeps line breaks (shown only as text), drops other control characters. */
export const Output = (max: number) => z.string().max(max * 4).transform((t) =>
  // eslint-disable-next-line no-control-regex
  t.replace(/\t/g, "  ").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").replace(/\s+$/, "").slice(0, max));
export const MAX_CODE_LINES = 200;
/** How a 5-minute part is shown: a drawing, a code walk, a drawing that hands over to a 3D model, or video then 3D x-ray. */
export const MODES = ["draw", "code", "3d", "video3d"] as const;
export type Mode = (typeof MODES)[number];

const Step = obj({
  say: Label(600),                                                      // what the narrator says (also the caption)
  focus: z.array(Id).max(6).default([]),                                // elements to highlight now
  line: z.number().int().min(1).max(MAX_CODE_LINES).optional(),         // code walk: the line running now (1-based)
  vars: z.record(z.string().regex(/^[A-Za-z_][\w.[\]]{0,23}$/), Label(40)).optional(), // variables after that line
  out: Output(400).optional(),                                          // what the program prints at this step
  // The lesson card beside the visual (all optional, for the "why / how / real world" format):
  title: Label(80).optional(),                                          // heading of this step
  phase: z.enum(["why", "what", "how", "example", "code", "inside", "mistake", "recap"]).optional(),
  key: Label(220).optional(),                                           // the one idea to remember (a definition, a rule)
  points: z.array(Label(160)).max(4).optional(),                        // short bullets
  example: Label(300).optional(),                                       // a real-world case: where this is used, and why
  ask: obj({ q: Label(200), a: Label(300) }).optional(),                // a question for the class, with the answer behind a click
});
export type SketchStep = z.infer<typeof Step>;

const Check = obj({ question: Label(200), options: z.array(Label(100)).min(2).max(4), answer: z.number().int().min(0).max(3), why: Label(300) })
  .refine((c) => c.answer < c.options.length, "answer must index an option");

export const MAX_SCENE_JSON = 56_000;
export interface Scene {
  title: string; steps: SketchStep[]; elements: SketchElement[];
  overlay?: Overlay; check?: z.infer<typeof Check>; dropped: number;
  code?: string[]; ran?: string; // a learner's own program, and how it was really run (then line/vars/out are real)
  view3d?: number; // the step where the player switches to the 3D model (scheduled 3D, made ahead so it shows at once)
}
const CodeLines = z.array(CodeText(120)).min(1).max(MAX_CODE_LINES);

/** Drops empty placeholder values the model fills in ("line": "", "vars": {}, "label": null). */
const compact = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== "" && x !== null && !(typeof x === "object" && !Array.isArray(x) && !Object.keys(x as object).length)))
  : v);

/** Validates a scene leniently: elements that fail are dropped (and counted), the scene fails only when too little is left. */
export function parseScene(v: unknown): { scene: Scene } | { error: string } {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return { error: "not an object" };
  const title = Label(80).safeParse(o.title);
  if (!title.success || !title.data) return { error: "missing title" };
  const steps = (Array.isArray(o.steps) ? o.steps : []).slice(0, 20).flatMap((s) => { const r = Step.safeParse(compact(s)); return r.success && r.data.say ? [r.data] : []; });
  if (steps.length < 2) return { error: "needs 2+ narration steps" };
  const ids = new Set<string>(), elements: SketchElement[] = [];
  let dropped = 0;
  for (const e of (Array.isArray(o.elements) ? o.elements : []).slice(0, 60)) {
    const r = Element.safeParse(compact(e));
    if (!r.success || ids.has(r.data.id) || elements.length >= 40) { dropped++; continue; }
    ids.add(r.data.id); elements.push({ ...r.data, at: Math.min(r.data.at, steps.length - 1) });
  }
  const code = o.code === undefined ? undefined : CodeLines.safeParse(o.code), ran = Label(120).safeParse(o.ran);
  if (elements.length < 1 && !code?.success) return { error: "no usable drawing elements" };
  for (const s of steps) s.focus = s.focus.filter((f) => ids.has(f));
  const scene: Scene = { title: title.data, steps, elements, dropped };
  if (code?.success) { scene.code = code.data; if (ran.success && ran.data) scene.ran = ran.data; }
  if (o.overlay !== undefined) { const r = Overlay.safeParse(o.overlay); if (r.success) scene.overlay = r.data; else dropped++; }
  if (o.check !== undefined) { const r = Check.safeParse(o.check); if (r.success) scene.check = r.data; else dropped++; }
  const v3 = Number(o.view3d); if (o.view3d !== undefined && Number.isInteger(v3) && v3 >= 0 && v3 < steps.length) scene.view3d = v3;
  // Must fit one live message (the WebSocket limit is 64 kB): the longest freehand paths go first.
  while (JSON.stringify(scene).length > MAX_SCENE_JSON && scene.elements.some((e) => e.kind === "path")) {
    const longest = scene.elements.reduce((a, e) => (e.kind === "path" && (a.kind !== "path" || e.d.length > a.d.length) ? e : a));
    scene.elements = scene.elements.filter((e) => e !== longest); dropped++;
  }
  // Still too big (no paths left, e.g. a long code walk): drop optional card extras from the last steps, then code text.
  const big = () => JSON.stringify(scene).length > MAX_SCENE_JSON;
  for (let i = scene.steps.length - 1; i >= 0 && big(); i--) { const s = scene.steps[i]; delete s.points; delete s.example; delete s.ask; dropped++; }
  if (big() && scene.code) scene.code = scene.code.map((l) => l.slice(0, 80));
  while (big() && scene.code && scene.code.length > 1) scene.code.pop();
  if (!scene.elements.length && !scene.code) return { error: "no usable drawing elements" };
  scene.dropped = dropped;
  return { scene };
}

export const SKETCH_CATALOGUE = `DRAWING (board x 0..1000 left->right, y 0..600 top->bottom; leave a 30px margin)
Every element: {"id":"a-z0-9_-","kind":...,"at":step index when it appears (0-based),"color":one of ${Color.options.join("|")}}
- box: "x","y","w","h","label","fill":bool          - circle: "x","y","r","label","fill":bool
- text: "x","y","text"(<=120),"size":"sm|md|lg"
- arrow: "points":[[x,y],...2-8],"label","curve":bool,"flow":bool (animated movement along it),"head":bool
- path: "d":SVG path data (M L C Q A Z and numbers only, <=4000 chars),"fill":bool,"flow":bool,"label","lx","ly"
  Use path to DRAW THE REAL THING: an aircraft side view, a heart with chambers, branching veins, a neuron, a gear,
  a circuit board. Recognisable outlines built from a few curves, then label the parts with text or arrows.
- table: "x","y","w","title","columns":[<=6],"rows":[[<=6 cells] x <=8],"highlight":row index
- code: "x","y","w","language","lines":[<=18 lines, <=90 chars]  (one code element per scene)
- array: "x","y","cells":[<=16 short values],"label","index":bool (a list / NumPy array / tensor row)
- chart: "x","y","w","h","title","xlabel","ylabel","points":[[x,y],...<=40 real numbers],"fn":"formula in x, e.g. 0.5x^2-2x+3
  or sin(x)" (+ - * / ^ sqrt exp ln log sin cos abs),"fit":bool (the browser fits a line to the points by gradient
  descent, live, showing the cost falling). Use it for data, functions, loss curves, growth, regression.`;

/** Gradient descent on a line y = w·x + b over the points (mean squared error), as the browser animates it: every
 *  iteration's line and cost. x is standardised while learning so one learning rate works for any data scale. */
export function fitLine(points: [number, number][], iters = 60, lr = 0.1): { w: number; b: number; cost: number }[] {
  const n = points.length;
  if (n < 2) return [];
  const m = points.reduce((s, [x]) => s + x, 0) / n;
  const sd = Math.sqrt(points.reduce((s, [x]) => s + (x - m) ** 2, 0) / n) || 1;
  let a = 0, c = Math.min(...points.map(([, y]) => y));
  const out: { w: number; b: number; cost: number }[] = [];
  for (let i = 0; i <= iters; i++) {
    let ga = 0, gc = 0, cost = 0;
    for (const [x, y] of points) { const z = (x - m) / sd, e = a * z + c - y; ga += e * z; gc += e; cost += e * e; }
    out.push({ w: a / sd, b: c - (a * m) / sd, cost: cost / n });
    a -= (lr * 2 * ga) / n; c -= (lr * 2 * gc) / n;
  }
  return out;
}
