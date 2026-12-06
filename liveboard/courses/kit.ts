// Course format + small builders that keep course files readable. Visuals are ordinary scene plans (validated by
// the same schema as AI output), so a course beat can be shown on the live board with no AI at all.
// Code walkthroughs are real programs: `npm run courses:run` executes each one and stores its actual output in
// outputs.json (with a hash of the source), and a test fails if any output is missing or stale.
import type { Overlay } from "../shared/overlay.ts";
import outputs from "./outputs.json" with { type: "json" };

export interface Check { question: string; options: string[]; answer: number; why: string }
export interface Visual { topic: string; caption?: string; ops: object[] }
export interface Beat {
  title: string;
  say: string[];        // the teacher's talking points, in order: what to explain, examples, questions to ask
  visual?: Visual;      // shown on the shared board
  check?: Check;        // a quiz question students answer from their own screen
  terms?: string[];     // key terms the teacher can drop into their word bank
  overlay?: Overlay;    // a 3D overlay over the board (Workbench lessons; premade beats get one from the AI on demand)
  lab?: { setup: string; solution: string }; // Workbench only: an AI-written SQL lab that passed the sandbox check
}
export interface Lesson { id: string; title: string; minutes: number; goals: string[]; beats: Beat[] }
export interface Module { id: string; title: string; lessons: Lesson[] }
export interface Course {
  id: string; title: string; category: string; level: string; hours: number; blurb: string;
  audience: string; outcomes: string[]; tools: string[]; modules: Module[];
  prerequisites?: string[]; // ids of courses to take first (each course also opens with a refresher module)
}

export interface Runnable { id: string; language: string; source: string; setup: string; hash: string }
export const RUNNABLES: Runnable[] = [];
const OUT = outputs as Record<string, { hash: string; output: string[] }>;
/** cyrb53: a small, fast non-cryptographic hash (works in the browser and Node) — only used to spot stale outputs. */
function hash(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

type Obj = Record<string, unknown> & { type: string };

/** A board: objects get ids v1, v2… in order; arrows may refer to them by those ids. */
export const board = (topic: string, caption: string, ...objects: Obj[]): Visual =>
  ({ topic, caption, ops: objects.map((o, i) => ({ op: "add", object: { id: `v${i + 1}`, ...o } })) });

export const process = (title: string, steps: string[], extra: object = {}): Obj => ({ type: "process", title, steps, ...extra });
export const cmap = (center: string, ideas: string[], title?: string): Obj => ({ type: "concept_map", center, ideas, ...(title ? { title } : {}) });
export const compare = (title: string, left: [string, string[]], right: [string, string[]]): Obj =>
  ({ type: "compare", title, left: { name: left[0], points: left[1] }, right: { name: right[0], points: right[1] } });
export const table = (title: string, columns: string[], rows: (string | number)[][], highlight = -1): Obj =>
  ({ type: "table", title, columns, rows: rows.map((r) => r.map(String)), highlight });
export const funnel = (title: string, stages: [string, string?][]): Obj =>
  ({ type: "funnel", title, stages: stages.map(([label, note]) => (note ? { label, note } : { label })) });
export const timeline = (title: string, events: [string, string][]): Obj => ({ type: "timeline", title, events: events.map(([when, what]) => ({ when, what })) });
export const bars = (title: string, data: [string, number][]): Obj => ({ type: "bar_chart", title, bars: data.map(([label, value]) => ({ label, value })) });
export const tree = (title: string, nodes: [string, string, string?][]): Obj =>
  ({ type: "tree", title, nodes: nodes.map(([id, text, parent]) => (parent ? { id, text, parent } : { id, text })) });
export const flow = (title: string, nodes: [string, string, ("start" | "step" | "decision" | "end")?][], edges: [string, string, string?][]): Obj =>
  ({ type: "flowchart", title, nodes: nodes.map(([id, text, kind]) => ({ id, text, kind: kind ?? "step" })),
    edges: edges.map(([from, to, label]) => (label ? { from, to, label } : { from, to })) });
export const graph = (title: string, expr: string, xmin: number, xmax: number, extra: object = {}): Obj => ({ type: "function_graph", title, expr, xmin, xmax, ...extra });

/**
 * A line-by-line code walkthrough. `lines` are [code, note] pairs (max 16). Runnable languages: python, javascript,
 * sql (sqlite; `setup` creates the tables and is not shown), html (rendered in Chromium; output = visible text).
 * Use run: false for snippets that can't run on their own (shell commands, fragments); they show no output.
 */
export function code(id: string, language: string, lines: [string, string][], opts: { setup?: string; run?: boolean; title?: string } = {}): Obj {
  const source = lines.map(([c]) => c).join("\n"), setup = opts.setup ?? "";
  if (opts.run !== false) RUNNABLES.push({ id, language, source, setup, hash: hash(language + setup + source) });
  return { type: "code", ...(opts.title ? { title: opts.title } : {}), language, lines: lines.map(([c, note]) => ({ code: c, note })),
    output: opts.run === false ? [] : OUT[id]?.output ?? [] };
}
export const outputFresh = (r: Runnable) => OUT[r.id]?.hash === r.hash;
/** The runnable behind a code object on a board (matched by language and source, since board objects carry no id). */
export const runnableFor = (o: { language?: string; lines?: { code: string }[] }): Runnable | undefined => {
  const source = (o.lines ?? []).map((l) => l.code).join("\n");
  return RUNNABLES.find((r) => r.language === o.language && r.source === source);
};

export const quiz = (question: string, options: string[], answer: number, why: string): Check => ({ question, options, answer, why });
