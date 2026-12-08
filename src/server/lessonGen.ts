import { z } from "zod";
import { Lesson, type LessonT } from "../shared/lessonSchema.js";
import { findLesson, curriculumById } from "../content/curricula.js";
import { AUTHORED } from "../content/lessons/index.js";
import { generateStructured, research, MODELS } from "./claude.js";
import { skill, curriculumSkill } from "./skills.js";
import { runCode } from "./runCode.js";

export const GenerateRequest = z.object({
  lessonId: z.string().min(1).max(140),
  title: z.string().max(200).optional(),
  curriculum: z.string().max(60).optional(),
  depth: z.enum(["overview", "standard", "deep"]).default("standard"),
  minutes: z.number().int().min(10).max(180).default(45),
  threeD: z.enum(["auto", "always", "never"]).default("auto"),
  market: z.boolean().default(true),
  practice: z.number().int().min(0).max(15).default(6),
  notes: z.string().max(4000).default(""),
});
export type GenerateRequestT = z.infer<typeof GenerateRequest>;

/** One authored lesson per curriculum, used as a quality bar in the (cached) system prompt. */
const EXEMPLAR: Record<string, string> = {
  "data-science": "numpy-creating-arrays",
  "data-analytics": "sql-window-functions",
  "digital-marketing": "cac-ltv-roas",
  nodejs: "node-event-loop",
  "full-stack": "node-event-loop",
  "web-development": "node-event-loop",
  cybersecurity: "sql-injection-defense",
  "graphic-design": "color-contrast-systems",
};

/**
 * Lesson pipeline:
 *  1. research: web search for dated then-vs-now market facts and current library versions
 *  2. write:    structured Lesson from the lesson-author skill + the curriculum expert skill
 *  3. verify:   run every python/JS code sample and replace `output` with what really printed
 *  4. validate: schema-parse, fix walkthrough line ranges
 */
export async function generateLesson(req: GenerateRequestT, setStage: (s: string) => void): Promise<LessonT> {
  const m = findLesson(req.lessonId);
  const curriculumId = m?.curriculum.id ?? req.curriculum ?? "data-science";
  const cur = curriculumById(curriculumId);
  const title = m?.lesson.title ?? req.title ?? req.lessonId;
  const syllabus = m
    ? m.course.modules.map((mod) => `${mod.title}: ${mod.lessons.map((l) => (l.id === req.lessonId ? `**${l.title}** (this lesson)` : l.title)).join(" · ")}`).join("\n")
    : "Custom topic from a teacher's workbench flow.";

  let notes = "";
  if (req.market) {
    setStage("research");
    notes = await research(
      `Topic: "${title}" (${cur?.title ?? curriculumId}).\nFind: (1) how this was done or what the market looked like a few years ago, with dates; (2) how it is done now, with the latest versions, adoption figures or notable recent incidents/cases; (3) one concrete real-world case usable as the lesson's hook. Give each fact a date and a source URL. If you can't verify a figure, say so instead of estimating.`,
      "You are a meticulous research assistant for course authors. Report only facts you found, each with its date and URL, as a compact bullet list.",
    ).catch((e) => `(research unavailable: ${(e as Error).message})`);
  }

  setStage("writing");
  const exemplarId = EXEMPLAR[curriculumId];
  const system = [
    skill("lesson-author"),
    curriculumSkill(curriculumId),
    exemplarId && AUTHORED[exemplarId] ? `## Quality bar: a finished lesson in this curriculum\n\n\`\`\`json\n${JSON.stringify(AUTHORED[exemplarId])}\n\`\`\`` : "",
  ].join("\n\n---\n\n");
  const user = `Write the lesson "${title}".
lesson.id must be "${req.lessonId}"; curriculum "${curriculumId}"; course "${m?.course.id ?? "custom"}"; module "${m?.module.title ?? "Custom"}".

Course syllabus (keep scope tight to this lesson; earlier lessons are prerequisites, later ones are out of scope):
${syllabus}

Teacher settings:
- depth: ${req.depth}${req.depth === "deep" ? " (document EVERY parameter of every function covered, with exact defaults, in lesson.api)" : ""}
- target length: ${req.minutes} minutes
- 3D overlay: ${req.threeD === "auto" ? "include an overlay3d segment ONLY if the idea is genuinely spatial; otherwise none" : req.threeD === "always" ? "include exactly one overlay3d segment" : "do not include overlay3d"}
- practice questions: ${req.practice}
- market context: ${req.market ? "yes, use the research notes below; every stat in the hook must appear in market.sources" : "keep market short and general"}
${req.notes ? `- teacher notes: ${req.notes}` : ""}

Research notes (use only these for dated facts; never invent figures):
${notes || "(none)"}`;

  const lesson = await generateStructured({ system, user, schema: Lesson, effort: req.depth === "deep" ? "high" : "medium", maxTokens: 64000 });

  setStage("verifying");
  for (const s of lesson.segments) {
    if (s.kind !== "code") continue;
    const r = await runCode(s.language, s.code);
    s.verified = r.ok;
    if (r.ok) s.output = r.output;
    const n = s.code.split("\n").length;
    s.walkthrough = s.walkthrough.map((w) => ({ ...w, lines: w.lines.map((x) => Math.max(1, Math.min(n, x))) }));
  }

  setStage("validating");
  const out = Lesson.parse({
    ...lesson,
    id: req.lessonId,
    curriculum: curriculumId,
    generated_by: MODELS.orchestrator,
  });
  return out;
}

