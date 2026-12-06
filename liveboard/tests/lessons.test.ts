// Workbench lesson generator: model output is checked beat by beat; bad parts are dropped, code output is never trusted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptLesson, generateLesson, parseLessonRequest, type LessonRequest } from "../server/lessons.ts";
import { Router, ProviderError, type Provider } from "../server/router.ts";
import { SqlSandbox } from "../server/sandbox.ts";

const REQ: LessonRequest = { topic: "SQL joins", level: "beginner", minutes: 30, audience: "", syllabus: "" };
const beat = (title: string, extra: object = {}) => ({ title, say: ["first point", "second point"], terms: ["JOIN"], ...extra });
const GOOD = {
  title: "SQL joins", goals: ["Combine tables"], prerequisites: ["SELECT basics"],
  beats: [
    beat("Recap: what you need to know", { visual: { topic: "Tables", ops: [{ op: "add", object: { id: "t", type: "table", columns: ["id", "name"], rows: [["1", "Ana"]] } }] } }),
    beat("Inner join", { visual: { topic: "Join", caption: "claims", ops: [{ op: "add", object: { id: "c", type: "code", language: "sql",
      lines: [{ code: "SELECT * FROM a JOIN b ON a.id = b.a_id;", note: "match rows" }], output: ["made-up output"] } }] },
      check: { question: "Which rows does INNER JOIN keep?", options: ["Matches only", "All left rows"], answer: 0, why: "Only matching pairs." } }),
    beat("Bad visual", { visual: { topic: "x", ops: [{ op: "add", object: { id: "z", type: "hologram" } }] },
      check: { question: "q?", options: ["only one"], answer: 3, why: "" } }),
    { title: "too thin", say: ["one"] },
    beat("Summary"),
  ],
};

test("acceptLesson keeps valid beats, drops invalid parts, and strips model-claimed code output", () => {
  const { lesson, dropped } = acceptLesson("```json\n" + JSON.stringify(GOOD) + "\n```", REQ);
  assert.equal(lesson.beats.length, 4, "the beat with one talking point is dropped");
  assert.match(lesson.id, /^ai-[0-9a-f]{12}$/);
  assert.equal(lesson.aiGenerated, true);
  assert.deepEqual(lesson.prerequisites, ["SELECT basics"]);
  const code = (lesson.beats[1].visual!.ops[0] as { object: { output: string[] } }).object;
  assert.deepEqual(code.output, [], "code output the model claims is never shown");
  assert.match(lesson.beats[1].visual!.caption!, /not run/);
  assert.ok(lesson.beats[1].check);
  assert.equal(lesson.beats[2].visual, undefined); assert.equal(lesson.beats[2].check, undefined);
  assert.equal(dropped.length, 3, dropped.join(" | "));
});

test("acceptLesson rejects junk and lessons with fewer than 3 usable beats (so the router tries the next provider)", () => {
  assert.throws(() => acceptLesson("no json here", REQ), (e: unknown) => e instanceof ProviderError && e.kind === "bad_output");
  assert.throws(() => acceptLesson(JSON.stringify({ beats: [beat("a"), beat("b")] }), REQ), /only 2 usable beats/);
});

test("parseLessonRequest clamps input", () => {
  assert.equal(typeof parseLessonRequest({ topic: " " }), "string");
  assert.deepEqual(parseLessonRequest({ topic: "Django ORM", level: "expert", minutes: 500, audience: 42 }),
    { topic: "Django ORM", level: "beginner", minutes: 90, audience: "42", syllabus: "" });
  assert.match(parseLessonRequest({ topic: "x y", syllabus: "a".repeat(12_001) }) as string, /too long/);
  assert.equal((parseLessonRequest({ topic: "x y", syllabus: "Unit 3\n- joins\u0000" }) as LessonRequest).syllabus, "Unit 3\n- joins");
});

test("generateLesson falls back to the next provider when the first returns an unusable lesson", async () => {
  const mk = (name: string, text: string): Provider => ({ name, model: `${name}-m`, configured: true, dailyLimit: 10,
    async complete() { return { text, tokensIn: 1, tokensOut: 1 }; } });
  const r = await generateLesson(new Router([mk("gemini", "{\"beats\":[]}"), mk("anthropic", JSON.stringify(GOOD))]), REQ);
  assert.equal(r.provider, "anthropic");
  assert.equal(r.lesson.beats.length, 4);
});

test("AI-written SQL labs are run: a broken one gets one repair, one still broken is dropped, none without a sandbox", async () => {
  const lab = (setup: string, solution: string) => ({ lab: { setup, solution } });
  const SETUP = "CREATE TABLE o (id INT, amount INT); INSERT INTO o VALUES (1, 10), (2, 30);";
  const lesson = { ...GOOD, beats: [beat("a", lab(SETUP, "SELECT id FROM o WHERE amount > 20;")), beat("b", lab(SETUP, "SELEC id FROM o;")),
    beat("c", lab(SETUP, "SELECT id FROM o WHERE amount > 99;")), beat("d")] };
  const calls: string[] = [];
  const p: Provider = { name: "gemini", model: "g", configured: true, dailyLimit: 10, async complete(req) {
    calls.push(req.user);
    return calls.length === 1 ? { text: JSON.stringify(lesson), tokensIn: 100, tokensOut: 200 }
      : { text: JSON.stringify({ labs: [{ beat: 2, setup: SETUP, solution: "SELECT id FROM o;" }, { beat: 1, setup: "x", solution: "y" }] }), tokensIn: 5, tokensOut: 7 };
  } };
  const r = await generateLesson(new Router([p]), REQ, { sandbox: new SqlSandbox(2) });
  assert.equal(calls.length, 2, "one repair call for all failures");
  assert.match(calls[1], /syntax error/);
  assert.equal(r.lesson.beats[0].lab?.solution, "SELECT id FROM o WHERE amount > 20;", "a passing lab is not touched by the repair");
  assert.equal(r.lesson.beats[1].lab?.solution, "SELECT id FROM o;", "repaired");
  assert.equal(r.lesson.beats[2].lab, undefined, "still returns no rows: dropped");
  assert.ok(r.dropped.some((d) => /beat 3 lab: the solution returned no rows/.test(d)));
  assert.deepEqual([r.tokensIn, r.tokensOut], [105, 207], "the repair call is metered too");
  calls.length = 0;
  const bare = await generateLesson(new Router([p]), REQ);
  assert.ok(bare.lesson.beats.every((b) => !b.lab), "no sandbox, no labs");
});

test("teaching beats the model left without a 3D overlay get one; recap and summary don't", async () => {
  const { OverlayMaker } = await import("../server/overlay.ts");
  const OV = { title: "Idea", primitives: [{ id: "a", shape: "node", label: "A" }] };
  const lesson = { title: "L", beats: [beat("Recap"), beat("Has one", { overlay: { ...OV, title: "Own" } }), beat("Missing"), beat("Summary")] };
  const users: string[] = [];
  const p: Provider = { name: "gemini", model: "g", configured: true, dailyLimit: 10, async complete(req) {
    users.push(req.user);
    return users.length === 1 ? { text: JSON.stringify(lesson), tokensIn: 100, tokensOut: 200 } : { text: JSON.stringify(OV), tokensIn: 3, tokensOut: 4 };
  } };
  const r = await generateLesson(new Router([p]), REQ, { overlays: new OverlayMaker() });
  assert.deepEqual(r.lesson.beats.map((b) => b.overlay?.title ?? null), [null, "Own", "Idea", null]);
  assert.equal(users.length, 2, "one overlay call, for the one missing beat");
  assert.match(users[1], /TOPIC: Missing/);
  assert.deepEqual([r.tokensIn, r.tokensOut], [103, 204], "overlay calls are metered");
});
