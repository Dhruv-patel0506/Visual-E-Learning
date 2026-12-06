// Workbench lesson generator: the teacher picks a topic, the AI router (Gemini first, Claude Haiku when its key is set)
// drafts a whole lesson in the course format, and every beat is checked like a premade one. Anything that fails a
// check is dropped, not shown. Code is never run, and the model's claimed code output is removed: AI code walkthroughs
// show no output and say so.
import { randomBytes } from "node:crypto";
import type { Beat, Lesson } from "../courses/kit.ts";
import { quizProblems, visualProblems } from "../courses/check.ts";
import { sanitizeText } from "../shared/schema.ts";
import { CATALOGUE } from "./planner.ts";
import { ProviderError, type Router } from "./router.ts";

export const LEVELS = ["beginner", "intermediate", "advanced"] as const;
export interface LessonRequest { topic: string; level: (typeof LEVELS)[number]; minutes: number; audience: string }
export interface GeneratedLesson extends Lesson { prerequisites: string[]; aiGenerated: true }
export interface LessonResult { lesson: GeneratedLesson; dropped: string[]; provider: string; model: string; tokensIn: number; tokensOut: number }

export const LESSON_PROMPT = `You write complete, accurate lesson plans for a teacher who teaches live from a shared whiteboard.
The lesson is taught beat by beat: each beat has the teacher's talking points, an optional board visual, an optional quiz
question students answer on their phones, and key terms.

OUTPUT: one JSON object, nothing else (no prose, no markdown fences):
{"title":"<=80 chars","minutes":N,"goals":["<=120 chars", 2-5 items],"prerequisites":["what students must already know", 1-6 items],
 "beats":[{"title":"<=80 chars","say":["talking point <=300 chars", 2-6 items],
   "visual":{"topic":"<=80 chars","caption":"<=160 chars","ops":[{"op":"add","object":{"id":"...","type":"...",...}}]},
   "check":{"question":"<=200 chars","options":["<=100 chars", 2-4 items],"answer":<index of the right option>,"why":"<=300 chars"},
   "terms":["<=40 chars", 0-6 items]}]}

STRUCTURE (end to end, from what students know to what the market uses today)
1. Beat 1 is "Recap: what you need to know": refresh the prerequisites briefly so nobody is lost.
2. Then the fundamentals, one idea per beat, each with a worked example.
3. Then current industry practice: the tools, versions and patterns professionals use now, and common mistakes.
4. The last beat is a summary with a quiz. About half of all beats have a quiz.
Use 1 beat per 4-6 minutes of lesson time (at least 4 beats, at most 14).

VISUALS: "ops" only add objects ({"op":"add","object":{...}}); every object has a unique "id" and a "type" from the catalogue.
Prefer one template per visual. For code use the "code" template with short lines (<=90 chars, <=16 lines) and a note per line;
never include "output" (code is not run). Keep every label within its limit; text that is too long is rejected.
${CATALOGUE}

RULES
- Accuracy first: standard, verifiable facts only. No invented statistics, quotes, prices, dates or sources.
- Plain language for the given level and audience. Talking points are what the teacher says, with examples and questions to ask.
- No student names, no personal data, no URLs.`;

export function lessonUserPrompt(r: LessonRequest): string {
  return `TOPIC: ${r.topic}\nLEVEL: ${r.level}\nLESSON LENGTH: ${r.minutes} minutes\nAUDIENCE: ${r.audience || "general students"}`;
}

/** Reads and clamps the teacher's form; returns an error message for unusable input. */
export function parseLessonRequest(b: Record<string, unknown>): LessonRequest | string {
  const topic = sanitizeText(String(b.topic ?? "").slice(0, 480), 120).trim();
  if (topic.length < 2) return "Give a topic for the lesson.";
  const level = LEVELS.find((l) => l === b.level) ?? "beginner";
  const minutes = Math.min(90, Math.max(10, Math.round(Number(b.minutes) || 30)));
  return { topic, level, minutes, audience: sanitizeText(String(b.audience ?? "").slice(0, 480), 120).trim() };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? sanitizeText(v.slice(0, max * 4), max).trim() : "");
const strs = (v: unknown, max: number, n: number) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);
const AI_CODE_NOTE = "AI-generated code, not run: check it before class.";

/** Code walkthroughs keep no model-claimed output (it was never executed) and say so. */
function stripCodeOutput(visual: { topic: string; caption?: string; ops: object[] }) {
  let code = false;
  const ops = visual.ops.map((op) => {
    const o = (op as { object?: Record<string, unknown> }).object;
    if (!o || o.type !== "code") return op;
    code = true;
    return { ...op, object: { ...o, output: [] } };
  });
  return code ? { ...visual, ops, caption: AI_CODE_NOTE } : { ...visual, ops };
}

/** Turns model text into a lesson, dropping visuals, quizzes and beats that fail the same checks premade courses pass. */
export function acceptLesson(text: string, req: LessonRequest): { lesson: GeneratedLesson; dropped: string[] } {
  const json = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = json.indexOf("{"), end = json.lastIndexOf("}");
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(json.slice(start, end + 1)); } catch { throw new ProviderError("bad_output", "model did not return valid JSON"); }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.beats)) throw new ProviderError("bad_output", "no beats in the lesson");
  const dropped: string[] = [], beats: Beat[] = [];
  for (const [i, rb] of (raw.beats as Record<string, unknown>[]).slice(0, 14).entries()) {
    const at = `beat ${i + 1}`;
    if (!rb || typeof rb !== "object") { dropped.push(`${at}: not an object`); continue; }
    const beat: Beat = { title: str(rb.title, 80), say: strs(rb.say, 300, 6), terms: strs(rb.terms, 40, 6) };
    if (!beat.title || beat.say.length < 2) { dropped.push(`${at}: needs a title and 2+ talking points`); continue; }
    const v = rb.visual as Record<string, unknown> | undefined;
    if (v && typeof v === "object" && Array.isArray(v.ops)) {
      const visual = stripCodeOutput({ topic: str(v.topic, 80) || beat.title, ...(str(v.caption, 160) ? { caption: str(v.caption, 160) } : {}), ops: v.ops.slice(0, 20) });
      const p = visualProblems(visual);
      if (p.length) dropped.push(`${at} visual: ${p.slice(0, 2).join("; ")}`); else beat.visual = visual;
    }
    if (rb.check && typeof rb.check === "object") {
      const c = rb.check as Beat["check"] & object;
      const p = quizProblems(c);
      if (p.length) dropped.push(`${at} quiz: ${p[0].slice(0, 160)}`); else beat.check = { question: c.question, options: c.options, answer: c.answer, why: c.why ?? "" };
    }
    beats.push(beat);
  }
  if (beats.length < 3) throw new ProviderError("bad_output", `only ${beats.length} usable beats (${dropped.slice(0, 2).join("; ")})`);
  const lesson: GeneratedLesson = {
    id: `ai-${randomBytes(6).toString("hex")}`, title: str(raw.title, 80) || req.topic, minutes: req.minutes,
    goals: strs(raw.goals, 120, 5), prerequisites: strs(raw.prerequisites, 120, 6), beats, aiGenerated: true,
  };
  if (!lesson.goals.length) lesson.goals = [`Understand ${req.topic}`];
  return { lesson, dropped };
}

export async function generateLesson(router: Router, req: LessonRequest, timeoutMs = 90_000): Promise<LessonResult> {
  const { value, provider, model, completion } = await router.complete(
    { system: LESSON_PROMPT, user: lessonUserPrompt(req), maxTokens: 12_000 }, (t) => acceptLesson(t, req), timeoutMs);
  return { ...value, provider, model, tokensIn: completion.tokensIn, tokensOut: completion.tokensOut };
}
