import "./env.js"; // must stay first: engines read their keys at import time
/** The API as an Express app: served by index.ts locally, by api/index.ts on Vercel. */
import { randomUUID } from "node:crypto";
import express, { type Request, type Response } from "express";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { LiveOverlayRequest } from "../shared/sceneSchema.js";
import { Lesson, TemplateSpec, type LessonT } from "../shared/lessonSchema.js";
import { AUTHORED } from "../content/lessons/index.js";
import { CURRICULA, findLesson } from "../content/curricula.js";
import { compileScene, generateTemplateJSON, engineStatus, NoEngine, claudeConfigured } from "./engines/index.js";
import { geminiConfigured, geminiStream } from "./engines/gemini.js";
import { EngineError } from "./engines/openaiCompat.js";
import { ModelRefusal, generateStructured, streamAnswer, MODELS } from "./claude.js";
import { skill, curriculumSkill } from "./skills.js";
import { JobQueue } from "./queue.js";
import { GenerateRequest, generateLesson, type GenerateRequestT } from "./lessonGen.js";
import { readJson, writeJson, lessonPath } from "./data.js";
import { buildLessonScene, prebuildLesson } from "./scenes.js";

const app = express();
app.use(express.json({ limit: "4mb" }));

// CORS: the website may be served from another origin (CDN, artifact, institute domain).
const allowed = (process.env.CORS_ORIGINS ?? "http://localhost:5173,http://localhost:4173").split(",").map((s) => s.trim());
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (allowed.includes("*") || allowed.includes(origin))) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-headers", "content-type, authorization");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/api/health", (_req, res) => res.json({ ok: true, orchestrator: claudeConfigured() ? MODELS.orchestrator : null, tutor: tutorEngine(), engines: engineStatus() }));

/* ---------------- lessons ---------------- */
function storedLesson(id: string): LessonT | null {
  if (AUTHORED[id]) return AUTHORED[id];
  const raw = readJson<unknown>(lessonPath(id), null);
  const r = raw ? Lesson.safeParse(raw) : null;
  return r?.success ? r.data : null;
}

app.get("/api/lessons/:id", (req, res) => {
  const l = storedLesson(req.params.id);
  return l ? res.json(l) : res.sendStatus(404);
});

const lessonJobs = new JobQueue<GenerateRequestT, LessonT>(
  async (input, job) => {
    const lesson = await generateLesson(input, (s) => (job.stage = s));
    writeJson(lessonPath(lesson.id), lesson);
    // Pre-build its 3D parts in the background so the first student doesn't wait.
    if (process.env.PREBUILD_3D !== "off") void prebuildLesson(lesson);
    return lesson;
  },
  { concurrency: Number(process.env.GEN_CONCURRENCY ?? 2), attempts: 2 },
);
const inflight = new Map<string, string>(); // lessonId → job id (dedupe double clicks)

app.post("/api/lessons/generate", (req, res) => {
  if (!claudeConfigured()) return res.status(503).json({ error: NEEDS_CLAUDE });
  const p = GenerateRequest.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: z.prettifyError(p.error) });
  if (!findLesson(p.data.lessonId) && !p.data.title) return res.status(400).json({ error: "unknown lesson id; custom topics need a title" });
  const existing = inflight.get(p.data.lessonId);
  const ej = existing ? lessonJobs.get(existing) : undefined;
  if (ej && (ej.state === "queued" || ej.state === "running")) return res.json({ job: ej.id });
  const job = lessonJobs.add(p.data.lessonId, p.data);
  inflight.set(p.data.lessonId, job.id);
  res.json({ job: job.id });
});

app.get("/api/jobs/:id", (req, res) => {
  const j = lessonJobs.get(req.params.id);
  if (!j) return res.sendStatus(404);
  res.json({ id: j.id, state: j.state, stage: j.stage ?? j.state, attempts: j.attempts, error: j.error, lesson: j.state === "done" ? j.result : undefined });
});

/* ---------------- live tutor (server-sent events) ---------------- */
const AskBody = z.object({
  question: z.string().min(1).max(4000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(20000) })).max(20).default([]),
  lessonId: z.string().optional(),
  segment: z.number().int().optional(),
  line: z.string().max(2000).optional(),
  code: z.string().max(20000).optional(),
  lesson: Lesson.optional().nullable(),
});

/** TUTOR_ENGINE=claude|gemini; default Claude when it's on, else Gemini. */
const tutorEngine = () => (process.env.TUTOR_ENGINE ?? (claudeConfigured() ? "claude" : geminiConfigured() ? "gemini" : "claude")).toLowerCase();
const NEEDS_CLAUDE = "Lesson generation and flow suggestions need the Claude key (ANTHROPIC_API_KEY) on the server.";

app.post("/api/ask", async (req, res) => {
  const p = AskBody.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: z.prettifyError(p.error) });
  const b = p.data;
  const lesson = b.lesson ?? (b.lessonId ? storedLesson(b.lessonId) : null);
  const seg = lesson && b.segment !== undefined ? lesson.segments[b.segment] : undefined;
  // Stable parts (skill + lesson) go in the cached system prompt; the moving context goes in the turn.
  const system = [skill("ask-tutor"), lesson ? curriculumSkill(lesson.curriculum) : "", lesson ? `## Current lesson (JSON)\n${JSON.stringify(lesson)}` : ""].filter(Boolean).join("\n\n---\n\n");
  const where = seg ? `[Learner is on part ${b.segment! + 1} (${seg.kind}${"title" in seg ? `: ${seg.title}` : ""}). Narration now: "${b.line ?? ""}"${b.code ? `\nCode on screen:\n${b.code}` : ""}]` : "";
  const messages: Anthropic.Beta.BetaMessageParam[] = [...b.history.map((h) => ({ role: h.role, content: h.content })), { role: "user", content: `${where}\n\n${b.question}`.trim() }];

  res.setHeader("content-type", "text/event-stream");
  res.setHeader("cache-control", "no-cache");
  res.setHeader("connection", "keep-alive");
  res.flushHeaders();
  const ac = new AbortController();
  res.on("close", () => !res.writableEnded && ac.abort());
  const send = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  try {
    const onText = (text: string) => send({ text });
    if (tutorEngine() === "gemini") {
      await geminiStream({ system, messages: messages.map((m) => ({ role: m.role === "assistant" ? ("assistant" as const) : ("user" as const), content: String(m.content) })), signal: ac.signal, onText });
    } else {
      await streamAnswer({ system, messages, signal: ac.signal, onText });
    }
    send({ done: true });
  } catch (e) {
    if (!ac.signal.aborted) send({ error: errorMessage(e) });
  }
  res.end();
});

/* ---------------- 3D: always generated at runtime by an API-key engine ---------------- */
async function runScene(req: Request, res: Response, build: (signal: AbortSignal) => Promise<{ scene: unknown; engine: string; cached?: boolean }>, timeoutMs = Number(process.env.LIVE_TIMEOUT_MS ?? 45_000)) {
  const ac = new AbortController();
  res.on("close", () => !res.writableEnded && ac.abort());
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const out = await build(ac.signal);
    res.json({ ...out, ms: Date.now() - t0 });
  } catch (e) {
    sendError(res, e);
  } finally {
    clearTimeout(timer);
  }
}

// X / "Show in 3D": free-form request from the live context.
app.post("/api/overlay/live", async (req: Request, res: Response) => {
  const parsed = LiveOverlayRequest.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: z.prettifyError(parsed.error) });
  await runScene(req, res, (signal) => compileScene(parsed.data, signal, "live"));
});

// A lesson's 3D segment: the lesson carries only a brief; the engine builds the scene from it.
app.post("/api/overlay/scene", async (req: Request, res: Response) => {
  const p = z.object({
    lessonId: z.string().max(140),
    index: z.number().int().min(0).max(60),
    aspect: z.enum(["16:9", "9:16"]).default("16:9"),
    tier: z.enum(["mobile_low", "mobile_high", "desktop"]).default("desktop"),
    fresh: z.boolean().optional(),
  }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: z.prettifyError(p.error) });
  const { lessonId, index, aspect, tier, fresh } = p.data;
  const lesson = storedLesson(lessonId);
  const seg = lesson?.segments[index];
  if (!lesson || seg?.kind !== "overlay3d") return res.status(404).json({ error: "no 3D segment there" });
  // Lesson scenes are built once and cached, so they get a longer budget than live requests.
  await runScene(req, res, (signal) => buildLessonScene(lesson, index, aspect, tier, signal, fresh), Number(process.env.LESSON_SCENE_TIMEOUT_MS ?? 110_000));
});

/* ---------------- workbench: suggest a flow ---------------- */
const FlowSuggestion = z.object({
  name: z.string(),
  lessons: z.array(z.object({ lessonId: z.string(), title: z.string(), why: z.string() })),
});

app.post("/api/flows/suggest", async (req, res) => {
  if (!claudeConfigured()) return res.status(503).json({ error: NEEDS_CLAUDE });
  const goal = String(req.body?.goal ?? "").trim().slice(0, 2000);
  const cur = String(req.body?.curriculum ?? "");
  if (!goal) return res.status(400).json({ error: "goal required" });
  const catalog = CURRICULA.filter((c) => !cur || c.id === cur)
    .map((c) => `# ${c.title}\n${c.courses.map((co) => co.modules.map((m) => m.lessons.map((l) => `${l.id} | ${l.title}`).join("\n")).join("\n")).join("\n")}`)
    .join("\n\n");
  try {
    const out = await generateStructured({
      system: `${skill("flow-planner")}\n\n## Catalog (lessonId | title)\n${catalog}`,
      user: `Teacher's goal: ${goal}`,
      schema: FlowSuggestion,
      effort: "medium",
      maxTokens: 8000,
    });
    out.lessons = out.lessons.filter((l) => findLesson(l.lessonId)).slice(0, 12);
    res.json(out);
  } catch (e) {
    sendError(res, e);
  }
});

/* ---------------- design templates (Claude or a pluggable external engine) ---------------- */
app.post("/api/templates/generate", async (req, res) => {
  const brief = String(req.body?.brief ?? "").slice(0, 2000);
  const format = TemplateSpec.shape.format.safeParse(req.body?.format);
  if (!brief) return res.status(400).json({ error: "brief required" });
  try {
    const { raw, engine } = await generateTemplateJSON({
      system: skill("template-designer"),
      text: `Brief: ${brief}\nFormat: ${format.success ? format.data : "choose the best"}`,
      schema: TemplateSpec,
      signal: AbortSignal.timeout(Number(process.env.TEMPLATE_TIMEOUT_MS ?? 45_000)),
    });
    res.json({ template: TemplateSpec.parse(raw), engine }); // every engine's output is re-validated
  } catch (e) {
    sendError(res, e);
  }
});

/* ---------------- assignments: share practice with a class ---------------- */
interface Assignment { id: string; lessonId: string; className: string; due: string; created: number; submissions: { student: string; score: number; total: number; at: number; answers: Record<string, string> }[] }
const assignments = () => readJson<Record<string, Assignment>>("assignments.json", {});

app.post("/api/assignments", (req, res) => {
  const p = z.object({ lessonId: z.string().max(140), className: z.string().max(120), due: z.string().max(40) }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: z.prettifyError(p.error) });
  if (!storedLesson(p.data.lessonId)) return res.status(404).json({ error: "lesson not generated yet" });
  const all = assignments();
  const id = randomUUID().slice(0, 8);
  all[id] = { id, ...p.data, created: Date.now(), submissions: [] };
  writeJson("assignments.json", all);
  res.json({ id });
});

app.get("/api/assignments/:id", (req, res) => {
  const a = assignments()[req.params.id];
  if (!a) return res.sendStatus(404);
  res.json({ id: a.id, lessonId: a.lessonId, className: a.className, due: a.due });
});

app.post("/api/assignments/:id/submit", (req, res) => {
  const p = z.object({ student: z.string().min(1).max(120), answers: z.record(z.string(), z.string().max(20000)), score: z.number(), total: z.number() }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: z.prettifyError(p.error) });
  const all = assignments();
  const a = all[req.params.id];
  if (!a) return res.sendStatus(404);
  a.submissions = a.submissions.filter((s) => s.student.toLowerCase() !== p.data.student.toLowerCase());
  a.submissions.push({ ...p.data, at: Date.now() });
  writeJson("assignments.json", all);
  res.json({ ok: true });
});

app.get("/api/assignments/:id/results", (req, res) => {
  const a = assignments()[req.params.id];
  if (!a) return res.sendStatus(404);
  res.json({ submissions: a.submissions.map(({ answers: _a, ...s }) => s).sort((x, y) => y.at - x.at) });
});

/* ---------------- errors ---------------- */
function errorMessage(e: unknown) {
  if (e instanceof NoEngine || e instanceof EngineError) return e.message;
  if (e instanceof ModelRefusal) return `The model declined: ${e.message}`;
  if (e instanceof Anthropic.AuthenticationError) return "Anthropic credentials missing or invalid on the server";
  if (e instanceof Anthropic.RateLimitError) return "Rate limited, try again shortly";
  if (e instanceof Anthropic.APIError) return `Model API error ${e.status}`;
  return (e as Error)?.message ?? "internal error";
}
function sendError(res: Response, e: unknown) {
  if (e instanceof NoEngine) return res.status(503).json({ error: errorMessage(e) });
  if (e instanceof EngineError) return res.status(502).json({ error: errorMessage(e) });
  if (e instanceof ModelRefusal) return res.status(422).json({ error: errorMessage(e) });
  if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: errorMessage(e) });
  if (e instanceof Anthropic.AuthenticationError) return res.status(500).json({ error: errorMessage(e) });
  if (e instanceof Anthropic.APIError) return res.status(502).json({ error: errorMessage(e) });
  if (e instanceof z.ZodError) return res.status(502).json({ error: "engine returned invalid output", detail: z.prettifyError(e) });
  if ((e as Error)?.name === "AbortError" || (e as Error)?.name === "APIUserAbortError") return res.status(504).json({ error: "timed out" });
  console.error(e);
  res.status(500).json({ error: errorMessage(e) });
}

export default app;
