// 3D overlay, version 1: a small scene of 3D shapes drawn over the board (Three.js in the browser). Like the board
// schema, the AI only returns data: a closed set of shapes, palette colours, animations, bounded numbers, plain-text
// labels. Coordinates are a unit stage: x -1 (left) .. 1 (right), y -1 (bottom) .. 1 (top), z -1 (back) .. 1 (front).
import { z } from "zod";
import { Color, Id, Label, clamp } from "./schema.ts";

export const SHAPES = ["box", "sphere", "cylinder", "cone", "torus", "node", "stack", "label", "arrow"] as const;
export const ANIMATIONS = ["none", "spin", "pulse", "float", "orbit"] as const;
const Unit = z.number().finite().transform((n) => clamp(n, -1, 1));

const Primitive = z.strictObject({
  id: Id,
  shape: z.enum(SHAPES),
  x: Unit.default(0), y: Unit.default(0), z: Unit.default(0),
  size: z.number().finite().transform((n) => clamp(n, 0.05, 0.8)).default(0.25),
  color: Color.default("blue"),
  label: Label(40).optional(),
  animate: z.enum(ANIMATIONS).default("none"),
  layers: z.number().int().min(2).max(8).optional(),   // stack: how many layers
  from: Id.optional(), to: Id.optional(),              // arrow: between two primitives
});
export type Primitive = z.infer<typeof Primitive>;

export const Overlay = z.strictObject({
  title: Label(80),
  caption: Label(160).optional(),
  primitives: z.array(Primitive).min(1).max(12),
}).superRefine((o, ctx) => {
  const ids = new Set<string>();
  for (const p of o.primitives) {
    if (ids.has(p.id)) ctx.addIssue({ code: "custom", message: `duplicate id "${p.id}"` });
    ids.add(p.id);
  }
  for (const p of o.primitives) if (p.shape === "arrow" && (!p.from || !p.to || !ids.has(p.from) || !ids.has(p.to) || p.from === p.to))
    ctx.addIssue({ code: "custom", message: `arrow "${p.id}" needs from/to ids of two other primitives` });
});
export type Overlay = z.infer<typeof Overlay>;

/** The validated overlay, or the first problem as a message. */
export function parseOverlay(v: unknown): { overlay: Overlay } | { error: string } {
  const r = Overlay.safeParse(v);
  if (r.success) return { overlay: r.data };
  const i = r.error.issues[0];
  return { error: `${i.path.join(".") || "overlay"}: ${i.message}` };
}

export const OVERLAY_CATALOGUE = `3D OVERLAY (drawn over the board; stage x -1 left..1 right, y -1 bottom..1 top, z -1 back..1 front)
{"title":"<=80 chars","caption":"<=160 chars, optional","primitives":[1-12 items]}
primitive: {"id":"a-z0-9_-","shape":one of ${SHAPES.join("|")},"x","y","z","size":0.05-0.8,
  "color":one of ${Color.options.join("|")},"label":"<=40 chars","animate":one of ${ANIMATIONS.join("|")},
  "layers":2-8 (stack only),"from":"id","to":"id" (arrow only, between two other primitives)}
node = a labelled block (a concept, table, service). stack = layered blocks (network layers, a call stack, a data
pipeline). label = floating text. Keep labels short; spread primitives so labels don't overlap.`;
