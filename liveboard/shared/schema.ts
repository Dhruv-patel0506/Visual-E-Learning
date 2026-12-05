// Scene plan schema, version 1. The AI is only a director: it returns data in this shape, the browser draws it with
// deterministic code. Everything here is a closed set: object types, colours, effects and operations. Text is plain
// text (rendered with textContent, never as HTML/SVG markup) and every number is bounded.
import { z } from "zod";

export const SCHEMA_VERSION = "1";
export const W = 1000; // board coordinates: x 0..1000, y 0..600
export const H = 600;

export const COLORS = ["ink", "muted", "blue", "green", "red", "orange", "yellow", "purple", "teal", "pink", "brown", "sky"] as const;
export const Color = z.enum(COLORS);
export type Color = z.infer<typeof Color>;

/** Plain, single-line label text: no control characters, bounded length. Brackets are kept (web lessons need "<div>"):
 *  every renderer shows labels as text (SVG textContent, React text), never as markup. */
export const Label = (max = 80) => z.string().max(max * 4).transform((s) => sanitizeText(s, max));
export function sanitizeText(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

const X = z.number().finite().transform((n) => clamp(n, 0, W));
const Y = z.number().finite().transform((n) => clamp(n, 0, H));
const Len = (max: number) => z.number().finite().transform((n) => clamp(n, 1, max));
export const Id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "ids are 1-40 letters, digits, _ or -");
const Layer = z.number().int().min(-10).max(10).optional();
const Point = z.tuple([X, Y]);
const Box = { x: X.default(40), y: Y.default(60), w: Len(W).default(920), h: Len(H).default(500) };
const Items = (max: number, len = 40) => z.array(Label(len)).min(1).max(max);
/** Source code / console text: keeps indentation and symbols like < > (it is only ever rendered as text), drops
 *  control characters, expands tabs, bounded length. */
export const CodeText = (max: number) => z.string().max(max * 2).transform((s) =>
  // eslint-disable-next-line no-control-regex
  s.replace(/\t/g, "  ").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+$/, "").slice(0, max));
export function clamp(n: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, n)); }

const base = { id: Id, layer: Layer };

// ---------------------------------------------------------------------------------------------- primitives
const TextObj = z.strictObject({ ...base, type: z.literal("text"), x: X, y: Y, text: Label(120),
  size: z.enum(["sm", "md", "lg", "xl"]).default("md"), color: Color.default("ink"), bold: z.boolean().default(false),
  align: z.enum(["start", "middle", "end"]).default("middle") });
const RectObj = z.strictObject({ ...base, type: z.literal("rect"), x: X, y: Y, w: Len(W), h: Len(H),
  color: Color.default("blue"), fill: z.boolean().default(false), label: Label().optional(), rounded: z.boolean().default(true) });
const CircleObj = z.strictObject({ ...base, type: z.literal("circle"), x: X, y: Y, r: Len(300),
  color: Color.default("blue"), fill: z.boolean().default(false), label: Label().optional() });
const PolygonObj = z.strictObject({ ...base, type: z.literal("polygon"), points: z.array(Point).min(3).max(12),
  color: Color.default("blue"), fill: z.boolean().default(false), label: Label().optional() });
const LineObj = z.strictObject({ ...base, type: z.literal("line"), x1: X, y1: Y, x2: X, y2: Y,
  color: Color.default("ink"), dashed: z.boolean().default(false) });
/** A connector between two objects (by id) or points; re-routes when its ends move. */
const End = z.union([Id, Point]);
const ArrowObj = z.strictObject({ ...base, type: z.literal("arrow"), from: End, to: End, label: Label(40).optional(),
  color: Color.default("ink"), dashed: z.boolean().default(false), both: z.boolean().default(false) });
const StepObj = z.strictObject({ ...base, type: z.literal("step"), x: X, y: Y, n: z.number().int().min(1).max(99),
  text: Label(60), color: Color.default("blue") });

// ---------------------------------------------------------------------------------------------- templates
// Each template is drawn by deterministic code from a few parameters inside its box (x, y, w, h).
const tpl = <T extends string, P extends z.ZodRawShape>(type: T, params: P) =>
  z.strictObject({ ...base, type: z.literal(type), ...Box, title: Label(60).optional(), color: Color.default("blue"), ...params });

const Templates = [
  tpl("process", { steps: Items(8), current: z.number().int().min(0).max(8).default(0) }),
  tpl("timeline", { events: z.array(z.strictObject({ when: Label(20), what: Label(40) })).min(1).max(8),
    current: z.number().int().min(0).max(8).default(0) }),
  tpl("flowchart", {
    nodes: z.array(z.strictObject({ id: Id, text: Label(40), kind: z.enum(["start", "step", "decision", "end"]).default("step") })).min(1).max(12),
    edges: z.array(z.strictObject({ from: Id, to: Id, label: Label(20).optional() })).max(16).default([]) }),
  tpl("concept_map", { center: Label(40), ideas: Items(8, 30) }),
  tpl("function_graph", { expr: z.string().max(80), xmin: z.number().finite().default(-10), xmax: z.number().finite().default(10),
    ymin: z.number().finite().optional(), ymax: z.number().finite().optional(), label: Label(30).optional(),
    points: z.array(z.strictObject({ x: z.number().finite(), label: Label(20).optional() })).max(6).default([]) }),
  tpl("number_line", { min: z.number().finite().default(0), max: z.number().finite().default(10),
    marks: z.array(z.strictObject({ value: z.number().finite(), label: Label(20).optional() })).max(10).default([]),
    fraction: z.strictObject({ num: z.number().int().min(0).max(100), den: z.number().int().min(1).max(100) }).optional() }),
  tpl("bar_chart", { bars: z.array(z.strictObject({ label: Label(20), value: z.number().finite().min(0) })).min(1).max(12) }),
  tpl("sorting", { values: z.array(z.number().int().min(0).max(999)).min(2).max(12),
    algorithm: z.enum(["bubble", "selection", "insertion"]).default("bubble"), step: z.number().int().min(0).max(200).default(0) }),
  tpl("linked_list", { items: Items(8, 12), highlight: z.number().int().min(-1).max(7).default(-1) }),
  tpl("stack_queue", { kind: z.enum(["stack", "queue"]), items: z.array(Label(12)).max(8) }),
  tpl("tree", { nodes: z.array(z.strictObject({ id: Id, text: Label(16), parent: Id.optional() })).min(1).max(15),
    highlight: Id.optional() }),
  tpl("circuit", { parts: z.array(z.enum(["battery", "bulb", "resistor", "switch", "led"])).min(1).max(5),
    closed: z.boolean().default(true) }),
  tpl("forces", { object: Label(20).default("object"),
    vectors: z.array(z.strictObject({ dir: z.enum(["up", "down", "left", "right"]), label: Label(20), size: z.number().min(1).max(5).default(2) })).min(1).max(4) }),
  tpl("wave", { wavelength: z.number().min(1).max(10).default(3), amplitude: z.number().min(1).max(5).default(3),
    label: Label(30).optional() }),
  tpl("photosynthesis", {}),
  tpl("cell", { kind: z.enum(["plant", "animal"]).default("animal") }),
  tpl("circulation", {}),
  tpl("food_chain", { chain: Items(6, 16) }),
  // ---- teaching templates for courses (code walkthroughs, data, marketing, comparisons)
  /** Code walkthrough: step 0 = whole program, 1..n = explain line n, n+1 = run it and show the output. */
  tpl("code", { language: Label(16).default("python"),
    lines: z.array(z.strictObject({ code: CodeText(96), note: Label(240).default("") })).min(1).max(16),
    output: z.array(CodeText(110)).max(10).default([]), step: z.number().int().min(0).max(17).default(0) }),
  /** A small data table (a DataFrame, a query result, a pricing grid). highlight = row index, -1 = none. */
  tpl("table", { columns: Items(6, 30), rows: z.array(z.array(Label(40)).max(6)).min(1).max(8),
    highlight: z.number().int().min(-1).max(7).default(-1) }),
  /** Marketing / sales funnel, widest stage first. current = highlighted stage (1-based, 0 = none). */
  tpl("funnel", { stages: z.array(z.strictObject({ label: Label(28), note: Label(60).optional() })).min(2).max(6),
    current: z.number().int().min(0).max(6).default(0) }),
  /** Two options side by side, a few points each (X vs Y). */
  tpl("compare", { left: z.strictObject({ name: Label(30), points: Items(6, 60) }), right: z.strictObject({ name: Label(30), points: Items(6, 60) }) }),
] as const;

export const TEMPLATE_TYPES = Templates.map((t) => t.shape.type.value);
export const SceneObject = z.discriminatedUnion("type", [TextObj, RectObj, CircleObj, PolygonObj, LineObj, ArrowObj, StepObj, ...Templates]);
export type SceneObject = z.infer<typeof SceneObject>;
export type ObjectType = SceneObject["type"];
export const OBJECT_TYPES = SceneObject.options.map((o) => o.shape.type.value);
/** Templates that have a "step" the teacher (or the AI) can advance: process/timeline highlight, sorting pass. */
export const STEPPABLE = { process: "current", timeline: "current", sorting: "step", linked_list: "highlight",
  code: "step", table: "highlight", funnel: "current" } as const;

// ---------------------------------------------------------------------------------------------- operations
export const EFFECTS = ["draw", "fade_in", "fade_out", "pulse", "highlight", "move", "grow", "shake", "flow"] as const;
export const Op = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("add"), object: SceneObject }),
  z.strictObject({ op: z.literal("update"), id: Id, set: z.record(z.string(), z.unknown()) }),
  z.strictObject({ op: z.literal("remove"), id: Id }),
  z.strictObject({ op: z.literal("clear") }),
  z.strictObject({ op: z.literal("animate"), id: Id, effect: z.enum(EFFECTS),
    duration: z.number().min(0.2).max(5).default(0.8), delay: z.number().min(0).max(10).default(0),
    to: z.strictObject({ x: X, y: Y }).optional() }),
  z.strictObject({ op: z.literal("step"), id: Id, n: z.number().int().min(0).max(200) }),
]);
export type Op = z.infer<typeof Op>;

/** What the planner returns. `ops` are applied in order to the current scene. */
export const ScenePlan = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  decision: z.enum(["new", "update", "none", "simplify"]),
  topic: Label(80).default(""),
  summary: Label(600).default(""), // rolling lesson summary, kept compact by the model
  caption: Label(160).optional(),
  a11y: Label(300).optional(),     // screen-reader description of the whole scene
  ops: z.array(Op).max(40).default([]),
});
export type ScenePlan = z.infer<typeof ScenePlan>;

/** Lenient parse of model output: keeps every valid operation, drops (and reports) the rest, so one bad object never
 *  throws away a whole useful scene. Unknown object types, effects and operations land in `dropped`. */
export function parsePlan(raw: unknown): { plan: ScenePlan | null; dropped: string[] } {
  const dropped: string[] = [];
  if (!raw || typeof raw !== "object") return { plan: null, dropped: ["not an object"] };
  const r = raw as Record<string, unknown>;
  const ops: Op[] = [];
  for (const [i, o] of (Array.isArray(r.ops) ? r.ops : []).slice(0, 40).entries()) {
    const p = Op.safeParse(o);
    if (p.success) ops.push(p.data);
    else dropped.push(`op ${i}: ${describe(o)} (${p.error.issues[0]?.message ?? "invalid"})`);
  }
  const p = ScenePlan.safeParse({ ...r, schemaVersion: r.schemaVersion ?? SCHEMA_VERSION, ops }) // missing is ok, a different version is not;
  if (!p.success) return { plan: null, dropped: [...dropped, p.error.issues.map((i) => i.path.join(".") + ": " + i.message).join("; ")] };
  return { plan: p.data, dropped };
}

function describe(o: unknown): string {
  if (!o || typeof o !== "object") return String(o).slice(0, 30);
  const r = o as Record<string, unknown>;
  const obj = r.object as Record<string, unknown> | undefined;
  return [r.op, obj?.type ?? r.effect, obj?.id ?? r.id].filter(Boolean).join(" ").slice(0, 60);
}
