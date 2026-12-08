/**
 * One real 3D request per engine, to check keys, model ids and speed. Each run costs one small
 * call per engine listed.   npm run check:engines            (tries gemini,qwen,claude,sol)
 *                           TRY=gemini npm run check:engines
 */
import "../src/server/env.js";
import { compileScene } from "../src/server/engines/index.js";
const req = { course_id: "data-science", beat_id: "x#1", t: 0, teacher_context_summary: "NumPy broadcasting: a has shape (3,1), b has shape (4,)", transcript_window: "Adding a (3,1) array to a (4,) array gives a (3,4) result.", visible_code: "a = np.array([[10],[20],[30]])\nb = np.array([1,2,3,4])\nprint((a+b).shape)  # (3, 4)", request: "show broadcasting in 3D", viewport_aspect: "16:9" as const, device_tier: "desktop" as const };
for (const e of (process.env.TRY ?? "gemini,qwen,claude,sol").split(",")) {
  process.env.SCENE_ENGINES = e;
  const t = Date.now();
  try {
    const r = await compileScene(req, AbortSignal.timeout(60000), "live");
    console.log(`${e}: OK ${((Date.now() - t) / 1000).toFixed(1)}s · ${r.engine} · "${r.scene.title}" · ${r.scene.primitives.length} primitives, ${r.scene.steps.length} steps: ${r.scene.primitives.map((p) => p.type).join(",")}`);
  } catch (err) { console.log(`${e}: FAILED ${(Date.now() - t) / 1000}s · ${(err as Error).message.slice(0, 300)}`); }
}
