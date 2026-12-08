/**
 * Offline smoke tests (no API key needed): schemas convert to structured-output formats,
 * the safe calculator, the API-key 3D engine chain (against a mock Sol server), and the tutor's offline retrieval.
 */
import assert from "node:assert/strict";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { Scene, LiveOverlayRequest, parseScene } from "../src/shared/sceneSchema.js";
import { Lesson, TemplateSpec } from "../src/shared/lessonSchema.js";
import http from "node:http";
import { evaluate, fmt } from "../src/app/calc.js";
import { AUTHORED } from "../src/content/lessons/index.js";

for (const [n, s] of Object.entries({ Scene, Lesson, TemplateSpec, LiveOverlayRequest })) {
  const f = zodOutputFormat(s as never) as { schema?: unknown };
  const js = JSON.stringify(f.schema ?? f);
  assert(!js.includes("prefixItems"), `${n} has tuples`);
  console.log(`✓ ${n} → structured output schema (${js.length} bytes)`);
}

const v = { spend: 50000, customers: 400, arpu: 40, margin: 0.3, churn: 0.12 };
assert.equal(evaluate("spend / customers", v), 125);
assert.equal(Math.round(evaluate("(arpu * margin / churn) / (spend / customers)", v) * 100) / 100, 0.8);
assert.equal(evaluate("-(2 + 3) * 4", {}), -20);
assert.throws(() => evaluate("alert(1)", {}));
assert.throws(() => evaluate("constructor", {}));
assert.equal(fmt(2.4, 2, "×"), "2.4×");
console.log("✓ calc evaluator is safe and correct");

for (const l of Object.values(AUTHORED)) {
  for (const s of l.segments) {
    if (s.kind !== "overlay3d") continue;
    assert(!("scene" in s), `${l.id}: prebuilt 3D scene found — 3D must come from the API engine`);
    assert(s.brief.length > 40, `${l.id}: 3D brief too thin`);
  }
}
console.log("✓ authored lessons carry 3D briefs only, no prebuilt scenes");

// Engine chain against one mock server that speaks both the Gemini REST shape and the
// OpenAI-compatible shape (Qwen / GPT Sol). Gemini returns junk first → the chain falls through.
const good = {
  version: 1, title: "Mock", primitives: [{ id: "a", type: "TensorBlock", shape: [2, 3], position: [0, 0, 0] }],
  steps: [{ label: "s", caption: "c", pins: [{ target: "a", text: "hello" }, { target: "ghost", text: "dropped" }] }],
  camera: { desktop_16_9: { position: [0, 0, 8], target: [0, 0, 0] }, mobile_9_16: { position: [0, 0, 12], target: [0, 0, 0] } },
};
type Seen = { url: string; headers: http.IncomingHttpHeaders; body: Record<string, any> };
const seen: Seen[] = [];
let geminiJunk = true;
const mock = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    seen.push({ url: req.url ?? "", headers: req.headers, body: JSON.parse(b) });
    res.setHeader("content-type", "application/json");
    if (req.url?.includes(":generateContent")) {
      const text = geminiJunk ? JSON.stringify({ nope: true }) : "```json\n" + JSON.stringify(good) + "\n```";
      return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
    }
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(good) } }] }));
  });
});
await new Promise<void>((r) => mock.listen(0, r));
const port = (mock.address() as { port: number }).port;
Object.assign(process.env, {
  GEMINI_API_KEY: "g-key", GEMINI_BASE_URL: `http://127.0.0.1:${port}/v1beta`, GEMINI_MODEL: "gemini-test",
  QWEN_API_KEY: "q-key", QWEN_BASE_URL: `http://127.0.0.1:${port}/qwen/v1`, QWEN_MODEL: "qwen-test",
  SOL_API_KEY: "s-key", SOL_BASE_URL: `http://127.0.0.1:${port}/sol/v1`, SOL_MODEL: "sol-test", SOL_SERVICE_TIER: "ultrafast",
  CLAUDE_ENGINE: "off",
});
const { compileScene, engineStatus } = await import("../src/server/engines/index.js");
const req = { course_id: "c", beat_id: "b", t: 1, teacher_context_summary: "", transcript_window: "", request: "shape (2,3)", viewport_aspect: "16:9" as const, device_tier: "desktop" as const };

// live route: gemini (junk, rejected) → qwen
const live = await compileScene(req, AbortSignal.timeout(5000), "live");
assert.equal(live.engine, "Qwen · qwen-test");
assert.equal(live.scene.steps[0].pins.length, 1, "pins to unknown ids are clamped away");
const g = seen[0], q = seen[1];
assert.match(g.url, /\/v1beta\/models\/gemini-test:generateContent$/);
assert.equal(g.headers["x-goog-api-key"], "g-key");
assert.equal(g.body.generationConfig.responseMimeType, "application/json");
assert(g.body.generationConfig.responseJsonSchema, "Gemini gets the scene JSON Schema");
assert(g.body.systemInstruction.parts[0].text.startsWith("---") || g.body.systemInstruction.parts[0].text.length > 500, "skill is the stable system prefix");
assert.equal(q.url, "/qwen/v1/chat/completions");
assert.equal(q.headers.authorization, "Bearer q-key");
assert.equal(q.body.response_format.type, "json_object");
assert.match(q.body.messages[0].content, /JSON Schema/);

// Gemini now healthy: it wins the live route and its ```json fences are stripped
geminiJunk = false;
assert.equal((await compileScene(req, AbortSignal.timeout(5000), "live")).engine, "Gemini · gemini-test");
// lesson route starts with the coder model
seen.length = 0;
assert.equal((await compileScene(req, AbortSignal.timeout(5000), "lesson")).engine, "Qwen · qwen-test");
// GPT Sol as an explicit chain
process.env.SCENE_ENGINES = "sol";
seen.length = 0;
assert.equal((await compileScene(req, AbortSignal.timeout(5000), "live")).engine, "GPT Sol · sol-test (ultrafast)");
assert.equal(seen[0].body.service_tier, "ultrafast");
assert.equal(seen[0].body.response_format.type, "json_schema");
delete process.env.SCENE_ENGINES;

const st = JSON.stringify(engineStatus());
for (const k of ["g-key", "q-key", "s-key"]) assert(!st.includes(k), "health must never expose keys");
mock.close();
console.log("✓ engines: Gemini → Qwen → GPT Sol chains, request shapes, validation + clamping, keys never in /api/health");

// offline tutor retrieval (DOM-free import)
const { localAnswer } = await import("../src/app/companion.js");
const np = AUTHORED["numpy-creating-arrays"];
const a = localAnswer("what is the default dtype of np.zeros", { lesson: np, seg: 2, line: "" });
assert.match(a, /zeros/);
console.log("✓ offline tutor answers from lesson notes");
