// Live Explainer: AI scenes, plans and transcripts are checked before anyone sees them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_SCENE_JSON, parseScene } from "../shared/sketch.ts";
import { Explainer, acceptGrill, acceptPlan, acceptScene, isCoding, chunks, parsePlanRequest, parseSceneRequest, sceneUserPrompt, transcriptText } from "../server/explainer.ts";
import { Router, ProviderError, type Provider } from "../server/router.ts";

const SCENE = {
  title: "How a for loop runs",
  steps: [{ say: "Why loops matter.", line: "", vars: {}, out: "" }, { say: "Line 1 sets total.", line: 1, vars: { total: "0" }, focus: ["code", "ghost"] },
    { say: "Line 2 takes n = 1.", line: 2, vars: { total: "0", n: "1" } }, { say: "Line 3 adds it.", line: 3, vars: { total: "1", n: "1" } },
    { say: "The loop repeats for 2 and 3." }, { say: "It prints.", out: "6" }],
  elements: [
    { id: "code", kind: "code", x: 40, y: 40, lines: ["total = 0", "for n in [1, 2, 3]:", "    total += n", "print(total)"], at: 1 },
    { id: "arr", kind: "array", x: 600, y: 100, cells: ["1", "2", "3"], at: 0 },
    { id: "jet", kind: "path", d: "M100 300 C 200 250, 300 250, 400 300 L 380 320 Z", flow: true, at: 2 },
    { id: "bad", kind: "path", d: "M0 0 L 10 10\"/><script>alert(1)</script>" },
    { id: "huh", kind: "hologram" },
    { id: "arr", kind: "text", x: 1, y: 1, text: "duplicate id" },
    { id: "far", kind: "box", x: 5000, y: -9, w: 10, h: 10, at: 19, onclick: "x", label: "" },
    { id: "late", kind: "box", x: 5000, y: -9, w: 10, h: 10, at: 99 },
  ],
  check: { question: "What is printed?", options: ["3", "6"], answer: 1, why: "1+2+3" },
};

test("scene: keeps valid elements, drops unsafe or unknown ones, clamps, filters focus", () => {
  const r = parseScene(SCENE);
  assert.ok("scene" in r);
  const { scene } = r;
  assert.deepEqual(scene.elements.map((e) => e.id), ["code", "arr", "jet", "far"]);
  assert.equal(scene.dropped, 4);
  const far = scene.elements[3] as { x: number; y: number; at: number; onclick?: string };
  assert.deepEqual([far.x, far.y, far.at, far.onclick], [1000, 0, 5, undefined], "clamped to the board and the last step; unknown keys stripped");
  assert.deepEqual(scene.steps[1].focus, ["code"], "focus only on real elements");
  assert.equal(acceptScene(JSON.stringify(SCENE)).steps.length, 6);
  assert.throws(() => acceptScene(JSON.stringify({ ...SCENE, steps: SCENE.steps.slice(0, 4) })), /too shallow/);
  const drawn = acceptScene(JSON.stringify(SCENE), false);
  assert.ok(!drawn.elements.some((e) => e.kind === "code") && !drawn.steps.some((x) => x.line || x.vars || x.out), "no code in a non-programming scene");
  const req = (topic: string) => parseSceneRequest({ topic }) as Exclude<ReturnType<typeof parseSceneRequest>, string>;
  assert.deepEqual([isCoding(req("How a Python for loop works")), isCoding(req("NumPy broadcasting")), isCoding(req("How can an F-35B hover?")), isCoding(req("Blood circulation"))], [true, true, false, false]);
  assert.match(sceneUserPrompt(req("Blood circulation")), /NOT a programming topic/);
  assert.throws(() => acceptScene(JSON.stringify({ ...SCENE, steps: SCENE.steps.map(({ line, ...x }) => (void line, x)) })), /walked line by line/);
  assert.equal(scene.check?.answer, 1);
  assert.ok("error" in parseScene({ ...SCENE, steps: [{ say: "only one" }] }));
  assert.ok("error" in parseScene({ ...SCENE, elements: [] }));
  assert.ok("error" in parseScene({ ...SCENE, check: { question: "q", options: ["a", "b"], answer: 3, why: "" } }) === false, "a bad quiz is dropped, not fatal");
  const bad = parseScene({ ...SCENE, check: { question: "q", options: ["a", "b"], answer: 3, why: "" } }) as { scene: { check?: unknown } };
  assert.equal(bad.scene.check, undefined);
  const vars = parseScene({ ...SCENE, steps: [{ say: "a" }, { say: "b" }, { say: "c", vars: { "__proto__ x": "1" } }] }) as { scene: { steps: { vars?: object }[] } };
  assert.equal(vars.scene.steps.length, 2, "a step with a malformed variable name is dropped");
});

test("scene: always fits one live message; the longest paths are dropped first", () => {
  const long = (id: string, n: number) => ({ id, kind: "path", d: `M0 0 ${"L10 10 ".repeat(n)}`.slice(0, 3990) });
  const r = parseScene({ ...SCENE, elements: [...SCENE.elements.slice(0, 2), ...Array.from({ length: 30 }, (_, i) => long(`p${i}`, 600))] });
  assert.ok("scene" in r);
  assert.ok(JSON.stringify(r.scene).length <= MAX_SCENE_JSON);
  assert.ok(r.scene.elements.some((e) => e.id === "code") && r.scene.elements.some((e) => e.kind === "path"));
});

test("plan: parts in module order, paragraph ranges clamped, at most 48 parts", () => {
  const plan = acceptPlan(JSON.stringify({ title: "LLMs", modules: [
    { title: "Basics", parts: [{ title: "Tokens", goal: "g", paras: [0, 3] }, { title: "Embeddings", paras: [5, 999] }, { title: "Attention", paras: ["P4", "P6"] }, { goal: "no title" }] },
    { title: "Training", parts: Array.from({ length: 60 }, (_, i) => ({ title: `p${i}` })) }],
    concepts: [{ term: "Token", meaning: "a piece of text", example: "\"un\" + \"able\"" }, { term: "x" }] }), 10);
  assert.equal(plan.parts.length, 48);
  assert.deepEqual(plan.parts[0], { title: "Tokens", goal: "g", module: "Basics", paras: [1, 3] });
  assert.deepEqual(plan.parts[1].paras, [5, 10]);
  assert.deepEqual(plan.parts[2].paras, [4, 6], "\"P4\" style references");
  assert.equal(plan.concepts.length, 1);
  assert.throws(() => acceptPlan('{"modules":[]}'), (e: unknown) => e instanceof ProviderError);
});

test("transcripts: subtitle files become plain text; long text splits at sentence ends", () => {
  const srt = "WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\n<v Lecturer>Hola a todos.</v>\n\n2\n00:00:04,500 --> 00:00:06,000\nHoy: NumPy.\n";
  assert.equal(transcriptText(srt), "Hola a todos.\n\nHoy: NumPy.");
  const text = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
  const parts = chunks(text, 1000);
  assert.ok(parts.every((c) => c.length <= 1000 && c.endsWith(".")));
  assert.equal(parts.join(" "), text);
});

test("scene requests are bounded, and source text is quoted as material", () => {
  assert.equal(typeof parseSceneRequest({ topic: "x" }), "string");
  assert.equal(typeof parseSceneRequest({ topic: "Loops", source: "a".repeat(12_001) }), "string");
  const r = parseSceneRequest({ topic: "Loops", part: 999, of: -1, covered: Array(30).fill("c"), question: "why?", source: "lecture" });
  assert.ok(typeof r === "object");
  assert.deepEqual([r.part, r.of, r.covered.length, r.level], [240, 1, 10, "beginner"]);
  assert.match(sceneUserPrompt(r), /A STUDENT ASKED[^\n]*<<<why\?>>>[\s\S]*SOURCE[\s\S]*<<<\nlecture\n>>>/);
});

test("Explainer: scenes are cached; a transcript is translated in chunks, then planned from numbered paragraphs", async () => {
  const seen: string[] = []; let busy = 1;
  const p: Provider = { name: "gemini", model: "g", configured: true, dailyLimit: 100, async complete(r) {
    seen.push(r.system.slice(0, 20));
    if (r.system.includes("lecture transcript into clean English") && busy-- > 0) throw new ProviderError("transient", "503 busy");
    if (r.system.includes("lecture transcript into clean English")) return { text: JSON.stringify({ language: "Hindi", paragraphs: [`EN ${r.user.length}`] }), tokensIn: 1, tokensOut: 1 };
    if (r.system.includes("sequential live course")) {
      assert.match(r.user, /\[P1\] EN/);
      return { text: JSON.stringify({ title: "T", modules: [{ title: "M", parts: [{ title: "a", paras: [1, 1] }, { title: "b", paras: [2, 2] }] }] }), tokensIn: 1, tokensOut: 1 };
    }
    return { text: JSON.stringify(SCENE), tokensIn: 5, tokensOut: 7 };
  } };
  const ex = new Explainer(undefined, 0), router = new Router([p], new Set(), () => (clock += 20_000)); // time moves faster than the 15 s busy pause
  let clock = 0;
  const req = parseSceneRequest({ topic: "Loops" }) as Exclude<ReturnType<typeof parseSceneRequest>, string>;
  assert.equal((await ex.scene(router, req)).cached, false);
  assert.equal((await ex.scene(router, req)).cached, true);
  const t = await ex.transcript(router, "नमस्ते. ".repeat(2000), "beginner");
  assert.equal(t.language, "Hindi");
  assert.equal(busy, -3, "4 translation calls: 3 chunks + 1 retry of the busy one");
  assert.equal(t.paragraphs.length, 3, "16k characters -> 3 chunks of at most 6k");
  assert.deepEqual(t.plan.parts.map((x) => x.paras), [[1, 1], [2, 2]]);
});

test("charts: formulas are checked, and the live fit really converges to the least-squares line", async () => {
  const { parseScene, fitLine } = await import("../shared/sketch.ts");
  const base = { title: "Fit", steps: [{ say: "a" }, { say: "b" }] };
  const ok = parseScene({ ...base, elements: [{ id: "c", kind: "chart", x: 10, y: 10, points: [[1, 2], [2, 4]], fn: "0.5x^2-2x+3", fit: true }] });
  assert.ok("scene" in ok && ok.scene.elements[0].kind === "chart");
  const bad = parseScene({ ...base, elements: [{ id: "t", kind: "text", x: 1, y: 1, text: "x" }, { id: "c", kind: "chart", x: 1, y: 1, fn: "alert(1)" }] });
  assert.ok("scene" in bad && bad.scene.elements.length === 1 && bad.scene.dropped === 1, "a formula outside the safe language drops the chart");
  const path = fitLine([[1, 2], [2, 4], [3, 5], [4, 4], [5, 5]]), last = path.at(-1)!;
  assert.ok(Math.abs(last.w - 0.6) < 1e-3 && Math.abs(last.b - 2.2) < 1e-3, JSON.stringify(last)); // least squares: y = 0.6x + 2.2
  assert.ok(path[0].cost > last.cost && Math.abs(last.cost - 0.48) < 1e-3);
});

test("explain my code: values on screen come from the real run, never from the AI", async () => {
  const { codeWalkScene, CodeRunSchema } = await import("../shared/codewalk.ts");
  const { parseCodeRequest, acceptCodeWalk } = await import("../server/explainer.ts");
  const code = "total = 0\nfor n in [4, 5]:\n    total += n\nprint(total)";
  const run = CodeRunSchema.parse({ stdout: "9\n", steps: [
    { line: 1, fn: "<module>", vars: {} }, { line: 2, fn: "<module>", vars: { total: "0" } },
    { line: 3, fn: "<module>", vars: { total: "0", n: "4" } }, { line: 2, fn: "<module>", vars: { total: "4", n: "4" } },
    { line: 3, fn: "<module>", vars: { total: "4", n: "5" } }, { line: 4, fn: "<module>", vars: { total: "9", n: "5" } },
    { line: 4, fn: "<end>", vars: { total: "9", n: "5" }, out: "9\n" }] });
  const narration = { title: "Summing", steps: [
    { i: 0, say: "Why we add things up." }, { i: 2, say: "First pass.", vars: { total: "999" }, line: 1, out: "lies" },
    { i: 2, say: "duplicate index is dropped" }, { i: 99, say: "outside the trace is dropped" },
    { i: 4, say: "Second pass." }, { i: 6, say: "It printed 9.", phase: "recap" }] };
  const r = codeWalkScene(code, run, narration, "Python test");
  assert.ok("scene" in r, JSON.stringify(r));
  const s = r.scene.steps;
  assert.equal(s.length, 4);
  assert.deepEqual([s[1].line, s[1].vars, s[1].out], [3, { total: "0", n: "4" }, undefined], "AI-written vars/line/out are replaced by the trace");
  assert.equal(s[3].line, undefined, "after the end no line is running");
  assert.equal(s[3].out, "9", "output collected from the run");
  assert.deepEqual([r.scene.code?.length, r.scene.ran, r.scene.elements.length], [4, "Python test", 0]);

  const req = parseCodeRequest({ code, run, level: "beginner" });
  assert.ok(typeof req === "object");
  assert.equal(parseCodeRequest({ code, run: { steps: [] } }), "The run trace is not valid.");
  assert.match(String(parseCodeRequest({ code: "x\n".repeat(201), run })), /too long/);
  assert.throws(() => acceptCodeWalk(JSON.stringify({ title: "t", steps: narration.steps.slice(0, 2) }), req), /too shallow/);
});

test("a long code walk is trimmed to fit one live message", async () => {
  const { codeWalkScene, CodeRunSchema } = await import("../shared/codewalk.ts");
  const { MAX_SCENE_JSON } = await import("../shared/sketch.ts");
  const code = Array.from({ length: 200 }, (_, i) => `v${i} = ${"1 + ".repeat(14)}1`).join("\n");
  const run = CodeRunSchema.parse({ steps: Array.from({ length: 20 }, (_, i) => ({ line: i + 1, fn: "<module>",
    vars: Object.fromEntries(Array.from({ length: 12 }, (_, k) => [`v${k}`, "x".repeat(40)])), out: "o".repeat(400) })) });
  const card = { title: "t".repeat(80), phase: "how", key: "k".repeat(220), points: Array(4).fill("p".repeat(160)), example: "e".repeat(300), ask: { q: "q".repeat(200), a: "a".repeat(300) } };
  const r = codeWalkScene(code, run, { title: "Long", steps: Array.from({ length: 16 }, (_, i) => ({ i, say: "s".repeat(600), ...card })) }, "test");
  assert.ok("scene" in r && JSON.stringify(r.scene).length <= MAX_SCENE_JSON, "fits");
  assert.equal(r.scene.steps.length, 16, "no step is lost");
});

test("code labs: requests are checked, programs are bounded, the trace shows each line's source", async () => {
  const { parseLabRequest, acceptLab } = await import("../server/explainer.ts");
  const { traceText, CodeRunSchema } = await import("../shared/codewalk.ts");
  assert.equal(parseLabRequest({ mode: "run", topic: "Lists" }), "mode must be write, fix or improve");
  assert.match(String(parseLabRequest({ mode: "fix", topic: "Lists" })), /program to fix/);
  assert.equal((parseLabRequest({ mode: "write", topic: "Lists", level: "expert" }) as { level: string }).level, "beginner");
  assert.deepEqual(acceptLab('{"code":"xs = [1, 2]\\nprint(xs)","note":"lists"}'), { code: "xs = [1, 2]\nprint(xs)", stdin: "", note: "lists" });
  assert.throws(() => acceptLab('{"code":"x"}'), /no program/);
  assert.throws(() => acceptLab(JSON.stringify({ code: "print(1)\n".repeat(201) })), /too long/);
  const run = CodeRunSchema.parse({ steps: [{ line: 1, fn: "<module>" }, { line: 2, fn: "<module>", vars: { xs: "[1, 2]" } }, { line: 2, fn: "<end>", out: "[1, 2]\n" }] });
  assert.match(traceText(run, ["xs = [1, 2]", "print(xs)"]), /#1 about to run line 2: print\(xs\).*values now: xs=\[1, 2\]\n#2 program finished/);
});

test("multi-day course: an arc, then every day planned with the days before it; modes and the brief reach the AI", async () => {
  const users: string[] = [];
  const p: Provider = { name: "claude", model: "c", configured: true, dailyLimit: 100, async complete(r) {
    if (r.system.includes("split a multi-day course")) return { text: JSON.stringify({ title: "ML", days: [{ title: "Basics" }, { title: "Models" }, { title: "Project" }], concepts: [{ term: "loss", meaning: "error" }] }), tokensIn: 2, tokensOut: 2 };
    users.push(r.user);
    const day = /THIS IS DAY (\d)/.exec(r.user)?.[1] ?? "1";
    return { text: JSON.stringify({ title: "x", modules: [{ title: `M${day}`, parts: [{ title: `a${day}`, mode: "3d" }, { title: `b${day}`, mode: "hologram" }] }] }), tokensIn: 1, tokensOut: 1 };
  } };
  const router = new Router([p], new Set(), () => 0), ex = new Explainer(undefined, 0);
  const r = parsePlanRequest({ topic: "Machine learning", days: 3, hours: 2, brief: "Learners: 2nd-year engineers" }) as Exclude<ReturnType<typeof parsePlanRequest>, string>;
  const out = await ex.plan(router, r);
  assert.deepEqual(out.plan.parts.map((x) => x.module), ["Day 1 · M1", "Day 1 · M1", "Day 2 · M2", "Day 2 · M2", "Day 3 · M3", "Day 3 · M3"]);
  assert.deepEqual(out.plan.parts.map((x) => x.mode), ["3d", undefined, "3d", undefined, "3d", undefined], "unknown modes are dropped");
  assert.equal(out.plan.concepts[0].term, "loss");
  assert.equal(out.tokensIn, 2 + 3);
  assert.ok(users.every((u) => u.includes("2nd-year engineers")), "the brief goes into every day");
  assert.match(users.find((u) => u.includes("DAY 3"))!, /EARLIER DAYS.*Day 1: Basics; Day 2: Models/);
  assert.equal((parsePlanRequest({ topic: "x y", days: 99 }) as { days: number }).days, 10);
});

test("grilling: 3-5 questions with default answers; a scene request keeps its cache key unless mode or variant is set", () => {
  const g = acceptGrill(JSON.stringify({ questions: Array.from({ length: 7 }, (_, i) => ({ q: `Q${i}?`, answer: "A" })) }));
  assert.equal(g.questions.length, 5);
  assert.throws(() => acceptGrill(JSON.stringify({ questions: [{ q: "only one" }] })), /fewer than 3/);
  const plain = parseSceneRequest({ topic: "Loops" }) as Exclude<ReturnType<typeof parseSceneRequest>, string>;
  assert.ok(!("mode" in plain) && !("variant" in plain), "old saved scenes keep their key");
  const fresh = parseSceneRequest({ topic: "Loops", mode: "3d", variant: 7 }) as Exclude<ReturnType<typeof parseSceneRequest>, string>;
  assert.deepEqual([fresh.mode, fresh.variant], ["3d", 7]);
  assert.match(sceneUserPrompt(fresh), /VISUAL MODE: 3d[\s\S]*DESIGN VARIANT/);
  const s = parseScene({ ...SCENE, view3d: 3 }), bad = parseScene({ ...SCENE, view3d: 40 });
  assert.ok("scene" in s && s.scene.view3d === 3 && "scene" in bad && bad.scene.view3d === undefined);
});
