import { Lesson, type LessonT } from "../shared/lessonSchema";
import { parseScene } from "../shared/sceneSchema";
import type { LiveOverlayRequestT, SceneT } from "../shared/types";

/**
 * Backend detection. The site works offline with authored lessons and tutor notes. Everything
 * model-made — lesson generation, the live tutor, every 3D scene, design templates — runs on the
 * CourseCanvas server with its API keys (Gemini, Qwen, Claude, GPT Sol). Keys never reach the browser.
 */
let base: string | null | undefined;
export interface EngineStatus {
  claude: { model: string; live_model: string } | null;
  gemini: { model: string } | null;
  qwen: { model: string } | null;
  sol: { model: string; tier: string | null } | null;
  scene_engines: string[];
  lesson_scene_engines: string[];
}
let engineInfo: EngineStatus | null = null;
export const engines = () => engineInfo;

export async function backend(): Promise<string | null> {
  if (base !== undefined) return base;
  const qp = new URLSearchParams(location.search).get("api");
  const env = import.meta.env.VITE_API_BASE as string | undefined;
  const candidate = qp ?? env ?? "";
  try {
    const r = await fetch(`${candidate}/api/health`, { signal: AbortSignal.timeout(1200) });
    const j = r.ok ? await r.json() : null;
    base = j?.ok ? candidate : null;
    engineInfo = j?.engines ?? null;
  } catch {
    base = null;
  }
  return base;
}

export const online = () => base !== null && base !== undefined;

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const b = await backend();
  if (b === null) throw new Error("offline");
  const r = await fetch(`${b}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

async function get<T>(path: string): Promise<T> {
  const b = await backend();
  if (b === null) throw new Error("offline");
  const r = await fetch(`${b}${path}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

export interface GenerateOptions {
  depth: "overview" | "standard" | "deep";
  minutes: number;
  threeD: "auto" | "always" | "never";
  market: boolean;
  practice: number;
  notes: string;
  /** Needed only for custom workbench topics that are not in the catalog. */
  title?: string;
  curriculum?: string;
}

export const api = {
  generateLesson: (lessonId: string, opts: GenerateOptions) =>
    post<{ job: string }>("/api/lessons/generate", { lessonId, ...opts }),
  job: (id: string) => get<{ state: string; error?: string; lesson?: LessonT; stage?: string }>(`/api/jobs/${id}`),
  lesson: async (id: string) => Lesson.parse(await get<unknown>(`/api/lessons/${id}`)),
  suggestFlow: (goal: string, curriculum: string) =>
    post<{ name: string; lessons: { lessonId: string; title: string; why: string }[] }>("/api/flows/suggest", { goal, curriculum }),
  /** A lesson's 3D segment, built by the server's engine chain from the segment's brief. */
  scene: async (body: { lessonId: string; index: number; aspect: "16:9" | "9:16"; tier: string; fresh?: boolean }, signal?: AbortSignal) => {
    const j = await post<{ scene: unknown; engine: string; ms?: number; cached?: boolean }>("/api/overlay/scene", body, signal);
    return { ...j, scene: parseScene(j.scene) as SceneT };
  },
  /** X / "Show in 3D": a free-form request compiled live. */
  live: async (req: LiveOverlayRequestT, signal?: AbortSignal) => {
    const j = await post<{ scene: unknown; engine: string; ms: number }>("/api/overlay/live", req, signal);
    return { ...j, scene: parseScene(j.scene) as SceneT };
  },
  template: (brief: string, format: string) => post<{ template: unknown; engine?: string }>("/api/templates/generate", { brief, format }),
  createAssignment: (body: { lessonId: string; className: string; due: string }) =>
    post<{ id: string }>("/api/assignments", body),
  assignment: (id: string) => get<{ id: string; lessonId: string; className: string; due: string }>(`/api/assignments/${id}`),
  submit: (id: string, body: { student: string; answers: Record<string, string>; score: number; total: number }) =>
    post<{ ok: boolean }>(`/api/assignments/${id}/submit`, body),
  results: (id: string) =>
    get<{ submissions: { student: string; score: number; total: number; at: number }[] }>(`/api/assignments/${id}/results`),
  /** Streams the tutor's answer as plain text chunks (server-sent events). */
  async ask(body: unknown, onText: (t: string) => void, signal: AbortSignal) {
    const b = await backend();
    if (b === null) throw new Error("offline");
    const r = await fetch(`${b}/api/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const ev = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = ev.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
        if (!data) continue;
        const j = JSON.parse(data) as { text?: string; error?: string; done?: boolean };
        if (j.error) throw new Error(j.error);
        if (j.text) onText(j.text);
      }
    }
  },
};
