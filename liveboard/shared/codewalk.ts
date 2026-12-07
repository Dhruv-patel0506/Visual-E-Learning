// "Explain my code": the learner's Python runs for real in their browser (web/src/pyworker.ts) and the trace of every
// executed line comes here. The AI only writes the narration and picks which trace steps to talk about; the line,
// the variables and the output on screen are always copied from the real run, never from the AI.
import { z } from "zod";
import { Label } from "./schema.ts";
import { MAX_CODE_LINES, Output, parseScene, type Scene } from "./sketch.ts";

export const MAX_CODE_CHARS = 12_000, MAX_TRACE = 401;
const Name = /^[A-Za-z_][\w.[\]]{0,23}$/;
const Vars = z.record(z.string(), z.unknown()).transform((v) =>
  Object.fromEntries(Object.entries(v).filter(([k, x]) => Name.test(k) && typeof x === "string").slice(0, 12).map(([k, x]) => [k, Label(40).parse(x)])));
const TraceStep = z.object({ line: z.number().int().min(1).max(MAX_CODE_LINES), fn: Label(40), vars: Vars.default({}), out: Output(2000).default("") });
export const CodeRunSchema = z.object({
  steps: z.array(TraceStep).min(1).max(MAX_TRACE), stdout: Output(4000).default(""), truncated: z.boolean().default(false),
  error: z.object({ type: Label(40), message: Label(300), line: z.number().int().nullable().optional() }).nullable().optional(),
});
export type CodeRun = z.infer<typeof CodeRunSchema>;

/** The trace as the AI reads it: one line per executed step, only the variables that changed. */
export function traceText(run: CodeRun, code: string[] = []): string {
  let prev: Record<string, string> = {};
  return run.steps.map((s, i) => {
    const changed = Object.entries(s.vars).filter(([k, v]) => prev[k] !== v).map(([k, v]) => `${k}=${v}`);
    prev = s.vars;
    if (s.fn === "<end>") return `#${i} program finished${changed.length ? ` | ${changed.join(", ")}` : ""}${s.out ? ` | printed: ${JSON.stringify(s.out.slice(0, 120))}` : ""}`;
    return `#${i} about to run line ${s.line}: ${(code[s.line - 1] ?? "").trim().slice(0, 70)}  (in ${s.fn})${changed.length ? ` | values now: ${changed.join(", ")}` : ""}${s.out ? ` | printed: ${JSON.stringify(s.out.slice(0, 120))}` : ""}`;
  }).join("\n") + (run.error ? `\nERROR ${run.error.type} on line ${run.error.line ?? "?"}: ${run.error.message}` : "") + (run.truncated ? "\n(trace stopped recording here; the program went on)" : "");
}

/** Narration (from the AI) + the real run -> a scene. Each narrated step takes its line, variables and output from
 *  the trace step it points at; steps pointing outside the trace are dropped. */
export function codeWalkScene(code: string, run: CodeRun, narration: Record<string, unknown>, ran: string): { scene: Scene } | { error: string } {
  const raw = (Array.isArray(narration.steps) ? narration.steps : []) as Record<string, unknown>[];
  const picked = raw.filter((s) => Number.isInteger(s?.i) && (s.i as number) >= 0 && (s.i as number) < run.steps.length)
    .sort((a, b) => (a.i as number) - (b.i as number)).filter((s, k, all) => k === 0 || s.i !== all[k - 1].i);
  let from = 0;
  const steps = picked.map(({ i, line: _l, vars: _v, out: _o, ...card }) => { // line, vars and output only ever come from the run
    const t = run.steps[i as number], out = run.steps.slice(from, (i as number) + 1).map((x) => x.out).join("");
    from = (i as number) + 1;
    return { ...card, ...(t.fn === "<end>" ? {} : { line: t.line }), vars: t.vars, ...(out ? { out } : {}) }; // after the end, no line is "starting"
  });
  return parseScene({ title: narration.title, steps, elements: [], code: code.split("\n").slice(0, MAX_CODE_LINES), ran, check: narration.check });
}
