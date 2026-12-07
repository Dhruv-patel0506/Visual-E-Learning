// The class notes students study from after the lesson: written by the AI at the end of class from what was taught,
// saved with the class, and shown on the same student link from then on.
import { z } from "zod";

const T = (n: number) => z.string().trim().transform((s) => s.slice(0, n));
const list = <S extends z.ZodTypeAny>(item: S, max: number) => z.array(z.unknown()).default([])
  .transform((a) => a.flatMap((x) => { const r = item.safeParse(x); return r.success ? [r.data as z.infer<S>] : []; }).slice(0, max)); // drop a bad item, keep the rest

export const Notes = z.object({
  title: T(120).pipe(z.string().min(1)),
  summary: T(1500).pipe(z.string().min(1)),                                     // the day in a few sentences
  sections: list(z.object({ heading: T(100).pipe(z.string().min(1)),
    points: list(T(300).pipe(z.string().min(1)), 8),                              // the key points, in teaching order
    formulas: list(z.object({ expr: T(200).pipe(z.string().min(1)), meaning: T(300).default("") }), 6) }), 14),
  terms: list(z.object({ term: T(60).pipe(z.string().min(1)), meaning: T(300).pipe(z.string().min(1)) }), 24),
  examples: list(T(500).pipe(z.string().min(1)), 8),                             // worked examples and real-world cases
  questions: list(z.object({ q: T(300).pipe(z.string().min(1)), a: T(600).pipe(z.string().min(1)) }), 12), // practice, answer hidden
});
export type Notes = z.infer<typeof Notes>;
/** "making" while the AI writes them; "none" when nothing was taught to write notes from. */
export type NotesStatus = "making" | "ready" | "failed" | "none";
