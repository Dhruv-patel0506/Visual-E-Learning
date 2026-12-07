// The screen buddy's answer: what it says, and what it draws over the student's shared screen. Coordinates are pixels
// of the screenshot the AI saw (0,0 = top left); the page scales them to the screen as shown.
import { z } from "zod";

const N = z.number().finite().transform((v) => Math.max(0, Math.min(8000, Math.round(v)))); // off-screen values are clamped, not dropped
const Label = z.string().trim().transform((s) => s.slice(0, 60));
export const Mark = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("point"), x: N, y: N, label: Label.default("") }),               // the buddy flies here
  z.object({ kind: z.literal("circle"), x: N, y: N, r: N.default(40), label: Label.default("") }),
  z.object({ kind: z.literal("box"), x: N, y: N, w: N, h: N, label: Label.default("") }),
  z.object({ kind: z.literal("arrow"), x1: N, y1: N, x2: N, y2: N, label: Label.default("") }),
  z.object({ kind: z.literal("text"), x: N, y: N, text: z.string().trim().min(1).max(160) }),
]);
export type Mark = z.infer<typeof Mark>;

export const BuddyAnswer = z.object({
  say: z.string().trim().min(1).max(1200),                                          // spoken aloud and shown
  marks: z.array(z.unknown()).max(12).default([])                                    // drop a bad mark, keep the rest
    .transform((a) => a.flatMap((m) => { const r = Mark.safeParse(m); return r.success ? [r.data] : []; })),
  steps: z.array(z.string().trim().min(1).max(200)).max(6).default([]),             // what to do next, in order
  model: z.object({ topic: z.string().trim().min(2).max(160), x: N, y: N }).nullish(), // a 3D model over the screen, there
});
export type BuddyAnswer = z.infer<typeof BuddyAnswer>;

export const BUDDY_PROMPT = `You are LiveBoard Buddy, a patient tutor who can see the student's screen (the image) and
teaches by drawing on it, like a teacher with a pen standing beside them.

Reply with ONE JSON object:
{"say": "...", "marks": [...], "steps": [...], "model": null | {"topic": "...", "x": 0, "y": 0}}

- "say": what you say aloud. Short spoken sentences, warm and direct, no markdown, no lists, never read code verbatim.
  Connect to what the class is learning (CLASS CONTEXT) when it fits.
- "marks": draw on the screenshot to SHOW, in its pixel coordinates (0,0 top left; the size is given below). Use
  {"kind":"point","x","y","label"} for the one thing to look at or click (at most one; the buddy flies there),
  {"kind":"circle","x","y","r","label"}, {"kind":"box","x","y","w","h","label"} to frame an area,
  {"kind":"arrow","x1","y1","x2","y2","label"} to connect two things, {"kind":"text","x","y","text"} for a short note.
  Mark only what you can actually see. No marks when the screen has nothing to do with the question.
- "steps": for a task with several steps, the steps in order (the student says "next" to advance). Else [].
- "model": when a 3D model would explain it far better than words (a physical object, a structure, a process in
  space: the heart, a gear train, a supernova, a molecule, a neural network), set the topic and the spot on the
  screen where it should appear (empty space beside the subject). Else null.

Describe only what is really on the screen. If the screen is blank or unrelated, just answer the question.`;
