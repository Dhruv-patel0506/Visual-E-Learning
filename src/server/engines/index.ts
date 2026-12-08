import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { Scene, parseScene } from "../../shared/sceneSchema.js";
import type { LiveOverlayRequestT, SceneT } from "../../shared/types.js";
import { generateFast, MODELS } from "../claude.js";
import { skill } from "../skills.js";
import { httpCompiler } from "./http.js";
import { compatJSON } from "./openaiCompat.js";
import { GEMINI, geminiConfigured, geminiJSON } from "./gemini.js";
import { QWEN, SOL } from "./sol.js";
import type { SceneCompiler } from "./types.js";

/**
 * Engine routing. Every 3D scene and design template is produced at runtime by an
 * API-key-backed model — there are no prebuilt scenes. Each list is a fallback chain;
 * engines without a key are skipped.
 *
 *   SCENE_ENGINES=gemini,qwen,claude,sol         live: X / "Show in 3D" (latency first)
 *   LESSON_SCENE_ENGINES=qwen,gemini,claude,sol  a lesson's 3D part: built once, cached,
 *                                                geometry-heavy → the coder model first
 *   TEMPLATE_ENGINES=gemini,claude,sol           design and marketing templates
 *
 * "http" joins the scene/template chains first when SCENE_ENGINE_URL / TEMPLATE_ENGINE_URL is set.
 * CLAUDE_ENGINE=off removes Claude from all chains.
 */
export const claudeConfigured = () => process.env.CLAUDE_ENGINE !== "off";

export type EngineId = "gemini" | "qwen" | "claude" | "sol";
interface JsonEngine {
  id: EngineId;
  label: string;
  run(o: { system: string; text: string; schema: z.ZodType; name: string; image?: string; signal: AbortSignal }): Promise<unknown>;
}

/** The lesson-3D route may use a stronger Gemini (GEMINI_LESSON_MODEL / GEMINI_LESSON_REASONING). */
const geminiFor = (route: "live" | "lesson"): JsonEngine | null => {
  if (!geminiConfigured()) return null;
  const model = route === "lesson" ? process.env.GEMINI_LESSON_MODEL ?? GEMINI.model : GEMINI.model;
  const reasoning = route === "lesson" ? process.env.GEMINI_LESSON_REASONING : undefined;
  return {
    id: "gemini",
    label: `Gemini · ${model}`,
    run: (o) => geminiJSON({ model, reasoning, system: o.system, text: o.text, schema: o.schema, imageJpegBase64: o.image, signal: o.signal }),
  };
};

const ENGINES: Record<EngineId, (route: "live" | "lesson") => JsonEngine | null> = {
  gemini: geminiFor,
  qwen: () =>
    QWEN.key ? { id: "qwen", label: QWEN.label, run: (o) => compatJSON(QWEN, { ...o, imageJpegBase64: undefined }) } : null, // coder model: text only
  sol: () => (SOL.key ? { id: "sol", label: SOL.label, run: (o) => compatJSON(SOL, { ...o, imageJpegBase64: o.image }) } : null),
  claude: () =>
    claudeConfigured()
      ? {
          id: "claude",
          label: `Claude · ${MODELS.live}`,
          run: (o) => {
            const content: Anthropic.ContentBlockParam[] = [];
            if (o.image) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: o.image } });
            content.push({ type: "text", text: o.text });
            return generateFast({ system: o.system, content, schema: o.schema, signal: o.signal });
          },
        }
      : null,
};

function chain(envName: string, fallback: string, route: "live" | "lesson" = "live"): JsonEngine[] {
  return (process.env[envName] ?? fallback)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is EngineId => s in ENGINES)
    .map((id) => ENGINES[id](route))
    .filter((e): e is JsonEngine => !!e);
}

/** SCENE_DETAIL=max: use the engine's full budget instead of the compact default. */
const DETAIL_MAX =
  process.env.SCENE_DETAIL === "max"
    ? "\n\nDetail level: MAX. Overrides the size rule: use 6-12 primitives and 3-4 steps, label every primitive, use every pin a step allows, and show real values from the lesson. Engine limits still apply (12 primitives, 4 steps, 5 pins per step, 6 words per pin, 512 tensor cells; mobile_low still ≤ 4 primitives)."
    : "";

const asCompiler = (e: JsonEngine): SceneCompiler => ({
  id: e.id,
  name: e.label,
  async compile(req, signal) {
    const { frame_jpeg_base64, ...ctx } = req;
    // Stable system prompt first (cache-friendly), small per-request context after it.
    const raw = await e.run({
      system: skill("live-overlay-compiler"),
      text: `Live overlay request:\n${JSON.stringify(ctx, null, 2)}${DETAIL_MAX}`,
      schema: Scene,
      name: "scene",
      image: frame_jpeg_base64,
      signal,
    });
    return parseScene(raw);
  },
});

export type SceneRoute = "live" | "lesson";
export function sceneEngines(route: SceneRoute = "live"): SceneCompiler[] {
  const list =
    route === "live" ? chain("SCENE_ENGINES", "gemini,qwen,claude,sol") : chain("LESSON_SCENE_ENGINES", "qwen,gemini,claude,sol", "lesson");
  const out = list.map(asCompiler);
  const url = process.env.SCENE_ENGINE_URL;
  if (url) out.unshift(httpCompiler(url, process.env.SCENE_ENGINE_TOKEN));
  return out;
}

export class NoEngine extends Error {}

/** Try each configured engine in order; the first valid scene wins. */
export async function compileScene(req: LiveOverlayRequestT, signal: AbortSignal, route: SceneRoute = "live"): Promise<{ scene: SceneT; engine: string }> {
  const engines = sceneEngines(route);
  if (!engines.length) throw new NoEngine("No 3D engine configured: set GEMINI_API_KEY, QWEN_API_KEY, SOL_API_KEY and/or Anthropic credentials on the server");
  let last: unknown;
  for (const e of engines) {
    if (signal.aborted) break;
    try {
      return { scene: await e.compile(req, signal), engine: e.name };
    } catch (err) {
      last = err;
      console.warn(`[3d:${route}] ${e.id} failed: ${err instanceof z.ZodError ? "output failed scene validation" : (err as Error)?.message}`);
    }
  }
  throw last ?? new Error("aborted");
}

/** Template generation through the same kind of chain. */
export async function generateTemplateJSON(opts: { system: string; text: string; schema: z.ZodType; signal: AbortSignal }) {
  let last: unknown = new NoEngine("No template engine configured: set GEMINI_API_KEY, SOL_API_KEY and/or Anthropic credentials on the server");
  const url = process.env.TEMPLATE_ENGINE_URL;
  if (url) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(process.env.TEMPLATE_ENGINE_TOKEN ? { authorization: `Bearer ${process.env.TEMPLATE_ENGINE_TOKEN}` } : {}) },
        body: JSON.stringify({ brief: opts.text, schema: z.toJSONSchema(opts.schema) }),
        signal: opts.signal,
      });
      if (!r.ok) throw new Error(`template engine HTTP ${r.status}`);
      const j = (await r.json()) as { template?: unknown };
      return { raw: j.template ?? j, engine: new URL(url).host };
    } catch (err) {
      last = err;
    }
  }
  for (const e of chain("TEMPLATE_ENGINES", "gemini,claude,sol")) {
    if (opts.signal.aborted) break;
    try {
      return { raw: await e.run({ ...opts, name: "template" }), engine: e.label };
    } catch (err) {
      last = err;
      console.warn(`[template] ${e.id} failed: ${(err as Error)?.message}`);
    }
  }
  throw last;
}

/** What /api/health reports: which engines exist and their models — never the keys. */
export function engineStatus() {
  return {
    claude: claudeConfigured() ? { model: MODELS.orchestrator, live_model: MODELS.live } : null,
    gemini: geminiConfigured() ? { model: GEMINI.model } : null,
    qwen: QWEN.key ? { model: QWEN.model } : null,
    sol: SOL.key ? { model: SOL.model, tier: (SOL.extra?.service_tier as string) ?? null } : null,
    scene_engines: sceneEngines("live").map((e) => e.name),
    lesson_scene_engines: sceneEngines("lesson").map((e) => e.name),
  };
}
