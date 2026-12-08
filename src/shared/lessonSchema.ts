/**
 * Lesson schema: the single contract for every curriculum (data science, marketing, cyber...).
 * Hand-authored lessons and Claude-generated lessons both validate against it, so the player,
 * practice and workbench never care where a lesson came from.
 *
 * Rules baked in:
 *  - every lesson anchors on real-world/market examples, THEN vs NOW, with dated sources
 *  - every term is explained in depth (definition → deep dive → example → misconception)
 *  - API/function references list EVERY parameter with its real default
 *  - 3D is a segment type, used only when the idea is spatial (the orchestrator decides)
 */
import { z } from "zod";

export const Narrated = {
  narration: z.array(z.string()).describe("Spoken lines for this segment, 1-6 sentences each; captions + TTS"),
};

/* ---------------- Segment kinds (the "animated video" scenes) ---------------- */

export const HookSeg = z.object({
  kind: z.literal("hook"),
  title: z.string(),
  story: z.string().describe("A concrete real-world situation that needs this concept"),
  stats: z.array(z.object({ value: z.string(), label: z.string() })).describe("2-4 key figures; each must be sourced in lesson.market"),
  ...Narrated,
});

export const ConceptSeg = z.object({
  kind: z.literal("concept"),
  title: z.string(),
  points: z.array(z.object({ head: z.string(), body: z.string() })).describe("Revealed one by one in sync with narration"),
  visual: z
    .enum(["steps", "layers", "cycle", "split", "grid", "timeline"])
    .describe("Animated 2D layout used for the points"),
  ...Narrated,
});

export const CodeSeg = z.object({
  kind: z.literal("code"),
  title: z.string(),
  language: z.string(),
  code: z.string(),
  walkthrough: z.array(z.object({ lines: z.array(z.number().int()), explain: z.string() })).describe("Line-by-line explanation; lines are 1-based"),
  output: z.string().describe("Exact stdout from actually running the code"),
  verified: z.boolean().describe("true only if the pipeline executed the code and output matched"),
  ...Narrated,
});

export const CompareSeg = z.object({
  kind: z.literal("compare"),
  title: z.string(),
  left: z.object({ label: z.string(), body: z.string(), code: z.string().optional() }),
  right: z.object({ label: z.string(), body: z.string(), code: z.string().optional() }),
  verdict: z.string(),
  ...Narrated,
});

export const SystemSeg = z.object({
  kind: z.literal("system"),
  title: z.string(),
  nodes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      role: z.enum(["client", "service", "store", "queue", "external", "actor", "process"]),
      x: z.number().describe("0-100 percent of stage width"),
      y: z.number().describe("0-100 percent of stage height"),
    }),
  ),
  edges: z.array(z.object({ from: z.string(), to: z.string(), label: z.string().optional() })),
  steps: z.array(z.object({ focus: z.array(z.string()), explain: z.string() })).describe("Each step animates packets along edges between focused nodes"),
  ...Narrated,
});

export const TemplateSpec = z.object({
  name: z.string(),
  format: z.enum(["social_square", "story_9_16", "banner_16_9", "email", "landing_hero", "poster_a4"]),
  palette: z.object({ bg: z.string(), ink: z.string(), accent: z.string(), muted: z.string() }),
  font_pair: z.enum(["grotesk", "editorial", "mono_tech", "rounded", "condensed"]),
  blocks: z.array(
    z.object({
      type: z.enum(["eyebrow", "headline", "body", "button", "price", "badge", "shape", "divider", "stat", "list"]),
      text: z.string().optional(),
      items: z.array(z.string()).optional(),
      align: z.enum(["start", "center", "end"]).optional(),
      emphasis: z.enum(["low", "mid", "high"]).optional(),
      shape: z.enum(["circle", "blob", "stripe", "grid", "arc"]).optional(),
    }),
  ),
  why_it_works: z.array(z.string()).describe("Design principles this template demonstrates"),
});

export const TemplateSeg = z.object({
  kind: z.literal("template"),
  title: z.string(),
  templates: z.array(TemplateSpec),
  ...Narrated,
});

export const CalcSeg = z.object({
  kind: z.literal("calc"),
  title: z.string(),
  inputs: z.array(z.object({ id: z.string(), label: z.string(), value: z.number(), unit: z.string().optional(), step: z.number().optional() })),
  outputs: z.array(
    z.object({
      label: z.string(),
      formula: z.string().describe("Arithmetic over input ids only: + - * / ( ) and numbers. No functions."),
      unit: z.string().optional(),
      digits: z.number().int().optional(),
      good_if: z.string().optional().describe("Plain-English benchmark, e.g. 'LTV:CAC above 3 is healthy'"),
    }),
  ),
  ...Narrated,
});

export const Overlay3DSeg = z.object({
  kind: z.literal("overlay3d"),
  title: z.string(),
  why_3d: z.string().describe("Why this idea genuinely needs 3D"),
  brief: z
    .string()
    .describe("What the 3D view must show, for the runtime 3D engine (Gemini, Qwen, Claude or GPT Sol): the exact variables, shapes, values and 2-3 steps. No scene JSON — the engine builds the scene from this brief when the student opens it."),
  ...Narrated,
});

export const RecapSeg = z.object({
  kind: z.literal("recap"),
  title: z.string(),
  points: z.array(z.string()),
  next_up: z.string(),
  ...Narrated,
});

export const Segment = z.discriminatedUnion("kind", [
  HookSeg,
  ConceptSeg,
  CodeSeg,
  CompareSeg,
  SystemSeg,
  TemplateSeg,
  CalcSeg,
  Overlay3DSeg,
  RecapSeg,
]);

/* ---------------- Depth material ---------------- */

export const Term = z.object({
  term: z.string(),
  short: z.string().describe("One-line definition"),
  deep: z.string().describe("In-depth explanation: how it works, why it exists, where it shows up"),
  example: z.string().describe("Concrete real-world example"),
  misconception: z.string().optional(),
  related: z.array(z.string()).optional(),
});

export const ApiParam = z.object({
  name: z.string(),
  type: z.string(),
  default: z.string().describe("Exact default as in the library signature; 'required' if none"),
  desc: z.string(),
});

export const ApiRef = z.object({
  name: z.string(),
  signature: z.string().describe("Exact signature from the installed/latest library version"),
  summary: z.string(),
  params: z.array(ApiParam),
  returns: z.string(),
  example: z.string(),
  output: z.string(),
  notes: z.array(z.string()).describe("Gotchas, performance notes, version changes"),
});

export const MarketEra = z.object({ period: z.string(), headline: z.string(), detail: z.string() });

export const Market = z.object({
  then: MarketEra,
  now: MarketEra,
  why_it_matters: z.string(),
  sources: z.array(z.object({ label: z.string(), as_of: z.string(), url: z.string().optional() })),
});

/* ---------------- Practice ---------------- */

export const Question = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("mcq"),
    id: z.string(),
    prompt: z.string(),
    options: z.array(z.string()),
    answer: z.number().int().describe("Index of the correct option"),
    explain: z.string(),
  }),
  z.object({
    type: z.literal("predict"),
    id: z.string(),
    prompt: z.string(),
    code: z.string(),
    answer: z.string().describe("Exact expected output"),
    explain: z.string(),
  }),
  z.object({
    type: z.literal("short"),
    id: z.string(),
    prompt: z.string(),
    model_answer: z.string(),
    rubric: z.array(z.string()),
  }),
  z.object({
    type: z.literal("task"),
    id: z.string(),
    prompt: z.string().describe("Hands-on exercise (code, design, campaign, lab)"),
    starter: z.string().optional(),
    hints: z.array(z.string()),
    solution: z.string(),
  }),
]);

/* ---------------- Lesson ---------------- */

export const Lesson = z.object({
  id: z.string().describe("kebab-case, unique"),
  curriculum: z.string(),
  course: z.string(),
  module: z.string(),
  title: z.string(),
  level: z.enum(["foundation", "intermediate", "advanced"]),
  minutes: z.number().int(),
  objectives: z.array(z.string()),
  prerequisites: z.array(z.string()),
  market: Market,
  segments: z.array(Segment),
  terms: z.array(Term),
  api: z.array(ApiRef).describe("Empty when the lesson isn't about a library/API"),
  practice: z.array(Question),
  generated_by: z.string().optional(),
});

export type LessonT = z.infer<typeof Lesson>;
export type SegmentT = z.infer<typeof Segment>;
export type QuestionT = z.infer<typeof Question>;
export type TemplateSpecT = z.infer<typeof TemplateSpec>;
export type TermT = z.infer<typeof Term>;

/* ---------------- Catalog ---------------- */

export interface CatalogLesson {
  id: string;
  title: string;
  depth?: "core" | "deep";
}
export interface CatalogModule {
  title: string;
  lessons: CatalogLesson[];
}
export interface CatalogCourse {
  id: string;
  title: string;
  blurb: string;
  weeks: number;
  modules: CatalogModule[];
}
export interface Curriculum {
  id: string;
  title: string;
  tagline: string;
  accent: string;
  accent2: string;
  motif: "tensor" | "funnel" | "bars" | "browser" | "hex" | "stack" | "shield" | "palette";
  /** How this domain teaches: drives which segment kinds the orchestrator favors. */
  style: { video: number; code: number; templates: number; three_d: number; labs: number };
  courses: CatalogCourse[];
}
