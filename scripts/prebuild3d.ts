/**
 * Pre-build the 3D scenes of every ready and generated lesson through the API engine chain
 * (LESSON_SCENE_ENGINES, default qwen → gemini → claude → sol). Cached scenes are skipped,
 * so re-running only fills gaps.   npm run prebuild:3d [lessonId ...]
 */
import "../src/server/env.js";
import fs from "node:fs";
import path from "node:path";
import { Lesson, type LessonT } from "../src/shared/lessonSchema.js";
import { AUTHORED } from "../src/content/lessons/index.js";
import { DATA_DIR } from "../src/server/data.js";
import { engineStatus } from "../src/server/engines/index.js";
import { prebuildLesson } from "../src/server/scenes.js";

const lessons = new Map<string, LessonT>(Object.entries(AUTHORED));
const dir = path.join(DATA_DIR, "lessons");
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const r = Lesson.safeParse(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  if (r.success) lessons.set(r.data.id, r.data);
}
const only = process.argv.slice(2);
const engines = engineStatus().lesson_scene_engines;
if (!engines.length) {
  console.error("No 3D engine configured. Set GEMINI_API_KEY, QWEN_API_KEY, SOL_API_KEY or Anthropic credentials in .env");
  process.exit(1);
}
console.log(`engines: ${engines.join(" → ")}`);
let total = { built: 0, skipped: 0, failed: 0 };
for (const l of lessons.values()) {
  if (only.length && !only.includes(l.id)) continue;
  if (!l.segments.some((s) => s.kind === "overlay3d")) continue;
  const r = await prebuildLesson(l);
  total = { built: total.built + r.built, skipped: total.skipped + r.skipped, failed: total.failed + r.failed };
}
console.log(`done: ${total.built} built, ${total.skipped} already cached, ${total.failed} failed`);
process.exit(total.failed ? 2 : 0);
