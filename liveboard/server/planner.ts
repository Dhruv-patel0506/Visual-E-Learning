// The scene planner: turns a chunk of the teacher's speech (plus compact lesson context) into a validated ScenePlan.
// The model only ever returns data in the schema; it is told the exact catalogue of objects it may use.
import { createHash } from "node:crypto";
import { parsePlan, type ScenePlan } from "../shared/schema.ts";
import { ProviderError, type Router } from "./router.ts";

export type PlanMode = "auto" | "simplify" | "redraw" | "request";

/** The objects and templates the renderer can draw (shared with the lesson generator). */
export const CATALOGUE = `BOARD: x 0..1000 (left to right), y 0..600 (top to bottom). Leave margins. Ids: letters, digits, _ or -, max 40.
COLORS: ink muted blue green red orange yellow purple teal pink brown sky. Every object has optional "layer" (-10..10).
Templates fill a box: "x","y","w","h" (default the whole board) plus optional "title" and "color".

PRIMITIVES
text {x,y,text,size:"sm|md|lg|xl",color,bold,align:"start|middle|end"}
rect {x,y,w,h,color,fill,label,rounded}     circle {x,y,r,color,fill,label}
polygon {points:[[x,y],...3-12],color,fill,label}     line {x1,y1,x2,y2,color,dashed}
arrow {from:<object id or [x,y]>,to:<object id or [x,y]>,label,color,dashed,both}   step {x,y,n,text,color} (numbered badge)

TEMPLATES (prefer these: they are drawn well; keep labels short)
process {steps:[<=8 short strings],current:0..8}            timeline {events:[{when,what}],current}
flowchart {nodes:[{id,text,kind:"start|step|decision|end"}],edges:[{from,to,label}]}
concept_map {center,ideas:[<=8]}                             food_chain {chain:[producer,...,<=6]}
function_graph {expr:"x^2-3",xmin,xmax,ymin?,ymax?,label?,points:[{x,label}]}  (expr: numbers, x, + - * / ^, ( ), sin cos tan sqrt abs exp ln log, pi, e)
number_line {min,max,marks:[{value,label}],fraction:{num,den}?}      bar_chart {bars:[{label,value}]}
sorting {values:[2-12 ints 0-999],algorithm:"bubble|selection|insertion",step}  (step 0 = unsorted; advance with "step")
linked_list {items:[<=8],highlight:-1..7}     stack_queue {kind:"stack|queue",items:[<=8]}
tree {nodes:[{id,text,parent?}],highlight?}   circuit {parts:["battery|bulb|resistor|switch|led"],closed}
forces {object,vectors:[{dir:"up|down|left|right",label,size:1-5}]}   wave {wavelength:1-10,amplitude:1-5,label?}
photosynthesis {}   cell {kind:"plant|animal"}   circulation {}
code {language,lines:[{code,note}] <=16,output:[<=10 lines],step}  (code walkthrough: step n explains line n, last step shows output;
  only use output you are certain of, otherwise leave it empty)
table {columns:[<=6],rows:[[cells]] <=8,highlight:-1..7}     funnel {stages:[{label,note}] 2-6,current}
compare {left:{name,points:[<=6]},right:{name,points:[<=6]}}
`;

export const SYSTEM_PROMPT = `You are the visual director for a live classroom whiteboard. A teacher is speaking; you decide whether a
visual would help students right now and, if so, describe it as JSON for a renderer. You never draw pixels or write code:
you choose from the catalogue below, and the renderer animates it.

OUTPUT: one JSON object, nothing else (no prose, no markdown fences):
{"schemaVersion":"1","decision":"new"|"update"|"none"|"simplify","topic":"<=80 chars","summary":"<=600 chars",
 "caption":"<=160 chars, optional","a11y":"<=300 chars, optional","ops":[...]}

DECISIONS
- "none": the speech repeats what is already on the board, is chit-chat/admin, or adds nothing visual. ops = [].
- "update": prefer this when the board already shows the topic: add, change, highlight or step existing objects.
- "new": a clearly new concept; the board is cleared first, then your ops run.
- "simplify": reduce clutter (remove or merge objects), keep the core idea.
"summary" is the rolling lesson summary: rewrite the previous summary to include anything new, max 600 chars, plain text.
"caption" is a short plain sentence shown under the board. "a11y" describes the whole board for screen readers.

OPS (applied in order)
{"op":"add","object":{...}}                 add an object (re-adding an existing id replaces it)
{"op":"update","id":"x","set":{...}}        change fields of an existing object (not id/type)
{"op":"remove","id":"x"}  {"op":"clear"}
{"op":"step","id":"x","n":2}                 set the step of process/timeline/funnel (current), sorting/code (step), linked_list/table (highlight)
{"op":"animate","id":"x","effect":"draw|fade_in|fade_out|pulse|highlight|move|grow|shake|flow","duration":0.8,"delay":0,"to":{"x":500,"y":300}}
  ("to" only with "move"; "flow" animates arrows/wires continuously; "draw" traces lines)

${CATALOGUE}
RULES
- Accuracy first: only show what the teacher said or standard textbook facts; never invent data, numbers or claims.
- One clear idea per board. Max 12 objects for primitives-only scenes; a template plus a few labels is usually best.
- Reuse ids from the current board when updating. Never invent object types, fields, effects or operations.
- Labels: a few words each. No markup, no code, no URLs.
- If the teacher asks for a change (redraw/correct/simplify), follow it exactly and keep everything else.`;

const MODE_HINT: Record<PlanMode, string> = {
  auto: "Decide if the new speech needs a visual. Prefer \"update\" or \"none\" over \"new\" when the board already fits.",
  simplify: "The teacher asked to SIMPLIFY the board: decision \"simplify\", remove or merge objects, keep the key idea.",
  redraw: "The teacher asked to REDRAW/CORRECT the current visual using the request below. Fix it; decision \"update\" or \"new\".",
  request: "The teacher explicitly asked for this visual. Draw it (decision \"new\" or \"update\"); \"none\" is not allowed.",
};

export interface PlanContext { subject: string; summary: string; concepts: string[]; board: string }
export interface PlanResult { plan: ScenePlan; provider: string; model: string; cached: boolean; dropped: string[]; tokensIn: number; tokensOut: number }

export function buildUserPrompt(mode: PlanMode, speech: string, ctx: PlanContext, request = ""): string {
  return [
    `MODE: ${mode}. ${MODE_HINT[mode]}`,
    `SUBJECT: ${ctx.subject || "not given"}`,
    `LESSON SUMMARY SO FAR: ${ctx.summary || "(lesson just started)"}`,
    `RECENT CONCEPTS: ${ctx.concepts.slice(-8).join("; ") || "-"}`,
    `CURRENT BOARD:\n${ctx.board}`,
    speech ? `NEW SPEECH FROM THE TEACHER: """${speech.slice(-2500)}"""` : "",
    request ? `TEACHER REQUEST: """${request.slice(0, 400)}"""` : "",
  ].filter(Boolean).join("\n\n");
}

/** Parses model text into a plan; throws bad_output (so the router tries the next provider) if it's unusable. */
export function acceptPlan(text: string): { plan: ScenePlan; dropped: string[] } {
  const json = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = json.indexOf("{"), end = json.lastIndexOf("}");
  let raw: unknown;
  try { raw = JSON.parse(start >= 0 && end > start ? json.slice(start, end + 1) : json); }
  catch { throw new ProviderError("bad_output", "model did not return valid JSON"); }
  const { plan, dropped } = parsePlan(raw);
  if (!plan) throw new ProviderError("bad_output", `plan failed validation: ${dropped.join("; ").slice(0, 200)}`);
  if (plan.decision !== "none" && plan.ops.length === 0 && dropped.length)
    throw new ProviderError("bad_output", `every operation was invalid: ${dropped.slice(0, 3).join("; ")}`);
  return { plan, dropped };
}

// ----------------------------------------------------------------------------------- cache (scene reuse / dedup)
const STOP = new Set("the a an and or of to in on for with is are was were be this that these those it its as at by from we you they i so then there here what which how when about into than also just like can will would should could have has had not but if our your their them very really okay ok right now".split(" "));
export function keywords(text: string): string[] {
  return [...new Set(text.toLowerCase().match(/[a-z0-9₀-₉]+/g)?.filter((w) => w.length > 2 && !STOP.has(w)) ?? [])];
}

export class PlanCache {
  private map = new Map<string, { at: number; plan: ScenePlan }>();
  private max: number; private ttlMs: number;
  constructor(max = 300, ttlMs = 24 * 3600_000) { this.max = max; this.ttlMs = ttlMs; }
  key(mode: PlanMode, speech: string, request: string) {
    return createHash("sha256").update(`${mode}|${keywords(speech).sort().join(" ")}|${request.trim().toLowerCase()}`).digest("hex");
  }
  get(k: string): ScenePlan | null {
    const e = this.map.get(k);
    if (!e || Date.now() - e.at > this.ttlMs) { this.map.delete(k); return null; }
    this.map.delete(k); this.map.set(k, e); // LRU
    return e.plan;
  }
  set(k: string, plan: ScenePlan) {
    this.map.set(k, { at: Date.now(), plan });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
}

export class Planner {
  private router: Router; private cache: PlanCache; private opts: { timeoutMs: number; maxTokens: number };
  constructor(router: Router, cache = new PlanCache(), opts = { timeoutMs: 20000, maxTokens: 2500 }) {
    this.router = router; this.cache = cache; this.opts = opts;
  }

  /** Only fresh boards are cached (a "new" scene for the same words); updates depend on the current board. */
  async plan(mode: PlanMode, speech: string, ctx: PlanContext, request = ""): Promise<PlanResult> {
    const k = this.cache.key(mode, speech, request);
    const boardEmpty = ctx.board === "(empty board)";
    if ((mode === "request" || boardEmpty) && mode !== "redraw") {
      const hit = this.cache.get(k);
      if (hit) return { plan: { ...hit, summary: ctx.summary || hit.summary }, provider: "cache", model: "", cached: true, dropped: [], tokensIn: 0, tokensOut: 0 };
    }
    const { value, provider, model, completion } = await this.router.complete(
      { role: "explain", system: SYSTEM_PROMPT, user: buildUserPrompt(mode, speech, ctx, request), maxTokens: this.opts.maxTokens },
      acceptPlan, this.opts.timeoutMs);
    if (value.plan.decision === "new" && provider !== "demo") this.cache.set(k, value.plan); // demo samples are never cached
    return { plan: value.plan, provider, model, cached: false, dropped: value.dropped, tokensIn: completion.tokensIn, tokensOut: completion.tokensOut };
  }
}
