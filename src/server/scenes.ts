import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LessonT } from "../shared/lessonSchema.js";
import { parseScene } from "../shared/sceneSchema.js";
import type { LiveOverlayRequestT, SceneT } from "../shared/types.js";
import { readJson, writeJson, scenePath } from "./data.js";
import { compileScene } from "./engines/index.js";

/**
 * A lesson's 3D part carries only a brief. Scenes are built through the API engine chain and
 * saved per (lesson, part, aspect, device tier), so each costs one engine call, ever.
 * "Pre-building" = making those calls right after a lesson is generated (or via
 * `npm run prebuild:3d`) instead of when the first student opens the part.
 */
export type Aspect = "16:9" | "9:16";
export type Tier = "mobile_low" | "mobile_high" | "desktop";
/** The variants built ahead of time; anything else is built on first open. */
export const PREBUILD_VARIANTS: [Aspect, Tier][] = [["16:9", "desktop"], ["9:16", "mobile_high"]];

export const sceneFile = (lessonId: string, index: number, aspect: Aspect, tier: Tier) =>
  scenePath(`${lessonId}-${index}-${aspect === "9:16" ? "v" : "h"}-${tier}`);

/**
 * Read-only scenes shipped with the site (prebuilt/scenes/*.json), made by the API engine with
 * `DATA_DIR=prebuilt npm run prebuild:3d`. Used when the writable cache has no copy — on
 * serverless hosts that cache is temporary, so shipped scenes avoid a cold rebuild per instance.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED = [path.resolve(here, "../../prebuilt"), path.resolve(process.cwd(), "prebuilt")].find((d) => fs.existsSync(d));
function readBundled(file: string): unknown {
  if (!BUNDLED) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(BUNDLED, file), "utf8"));
  } catch {
    return null;
  }
}

export function cachedScene(file: string): { scene: SceneT; engine: string } | null {
  const c = (readJson<{ scene: unknown; engine: string } | null>(file, null) ?? readBundled(file)) as { scene: unknown; engine: string } | null;
  if (!c) return null;
  try {
    return { scene: parseScene(c.scene), engine: c.engine };
  } catch {
    return null; // stale shape: rebuild
  }
}

export function segmentRequest(lesson: LessonT, index: number, aspect: Aspect, tier: Tier): LiveOverlayRequestT {
  const seg = lesson.segments[index];
  if (seg?.kind !== "overlay3d") throw new Error("no 3D segment there");
  const code = lesson.segments.find((s) => s.kind === "code");
  return {
    course_id: lesson.curriculum,
    beat_id: `${lesson.id}#${index}`,
    t: 0,
    teacher_context_summary: `Lesson "${lesson.title}". Objectives: ${lesson.objectives.join("; ")}\nWhy 3D here: ${seg.why_3d}`,
    transcript_window: seg.narration.join(" "),
    visible_code: code && code.kind === "code" ? code.code.slice(0, 4000) : undefined,
    request: seg.brief,
    viewport_aspect: aspect,
    device_tier: tier,
  };
}

export async function buildLessonScene(lesson: LessonT, index: number, aspect: Aspect, tier: Tier, signal: AbortSignal, fresh = false) {
  const file = sceneFile(lesson.id, index, aspect, tier);
  const hit = fresh ? null : cachedScene(file);
  if (hit) return { ...hit, cached: true };
  const out = await compileScene(segmentRequest(lesson, index, aspect, tier), signal, "lesson");
  try {
    writeJson(file, out);
  } catch (e) {
    console.warn(`[3d] cache write failed: ${(e as Error).message}`);
  }
  return { ...out, cached: false };
}

/** Build every 3D part of a lesson for the common screen shapes. Never throws. */
export async function prebuildLesson(lesson: LessonT, log = console.log) {
  let built = 0, skipped = 0, failed = 0;
  for (const [index, seg] of lesson.segments.entries()) {
    if (seg.kind !== "overlay3d") continue;
    for (const [aspect, tier] of PREBUILD_VARIANTS) {
      if (cachedScene(sceneFile(lesson.id, index, aspect, tier))) { skipped++; continue; }
      try {
        const r = await buildLessonScene(lesson, index, aspect, tier, AbortSignal.timeout(120_000));
        built++;
        log(`[3d] ${lesson.id}#${index} ${aspect} ${tier} ← ${r.engine}`);
      } catch (e) {
        failed++;
        log(`[3d] ${lesson.id}#${index} ${aspect} ${tier} failed: ${(e as Error).message}`);
      }
    }
  }
  return { built, skipped, failed };
}
