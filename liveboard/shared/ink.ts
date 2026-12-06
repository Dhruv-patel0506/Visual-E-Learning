// Whiteboard ink: the teacher's pen, highlighter and shape strokes over the board, in board coordinates (0..1000 x
// 0..600). Strokes are sent when finished and validated here before anyone else sees them.
import { z } from "zod";
import { H, Id, W, clamp } from "./schema.ts";

export const TOOLS = ["pen", "highlighter", "line", "arrow", "rect", "ellipse"] as const;
export const MAX_STROKES = 2000, MAX_POINTS = 2000;
const Coord = (max: number) => z.number().finite().transform((n) => Math.round(clamp(n, 0, max) * 10) / 10);

export const Stroke = z.strictObject({
  id: Id,
  tool: z.enum(TOOLS),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  width: z.number().finite().transform((n) => clamp(n, 1, 40)),
  // [x, y, pressure 0..1]; shapes use the first and last point
  points: z.array(z.tuple([Coord(W), Coord(H), z.number().finite().transform((n) => clamp(n, 0, 1))])).min(1).max(MAX_POINTS),
});
export type Stroke = z.infer<typeof Stroke>;
