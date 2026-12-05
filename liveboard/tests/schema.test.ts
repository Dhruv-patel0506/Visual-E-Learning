import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { parsePlan, OBJECT_TYPES, SceneObject, EFFECTS } from "../shared/schema.ts";
import { applyPlan, applyOps, emptyScene, describeScene, steppable } from "../shared/scene.ts";
import { expand, bounds, sortingTrace } from "../shared/draw.ts";
import { compile } from "../shared/expr.ts";
import { SYSTEM_PROMPT } from "../server/planner.ts";

const plan = (ops: unknown[], extra = {}) => ({ schemaVersion: "1", decision: "new", topic: "t", ops, ...extra });

test("valid plan parses; defaults are filled", () => {
  const { plan: p, dropped } = parsePlan(plan([{ op: "add", object: { id: "a", type: "process", steps: ["one", "two"] } }]));
  assert.deepEqual(dropped, []);
  assert.equal(p!.ops.length, 1);
});

test("unknown object types, effects and ops are dropped, the rest kept", () => {
  const { plan: p, dropped } = parsePlan(plan([
    { op: "add", object: { id: "ok", type: "circle", x: 100, y: 100, r: 20 } },
    { op: "add", object: { id: "x", type: "hologram" } },
    { op: "animate", id: "ok", effect: "explode" },
    { op: "eval", code: "alert(1)" },
  ]));
  assert.equal(p!.ops.length, 1);
  assert.equal(dropped.length, 3);
});

test("a plan without the required envelope is rejected", () => {
  assert.equal(parsePlan({ decision: "maybe" }).plan, null);
  assert.equal(parsePlan("not json").plan, null);
  assert.equal(parsePlan(plan([], { schemaVersion: "2" })).plan, null);
});

test("text is sanitised: no control chars or overlong labels (markup stays inert text)", () => {
  const { plan: p } = parsePlan(plan([{ op: "add", object: { id: "t", type: "text", x: 10, y: 10, text: "<script>alert(1)</script>\u0000hi\n " + "x".repeat(200) } }]));
  const o = (p!.ops[0] as { object: { text: string } }).object;
  assert.ok(!/[\u0000-\u001f]/.test(o.text), o.text);
  assert.ok(o.text.startsWith("<script>"), "kept verbatim; renderers only ever set it as text");
  assert.ok(o.text.length <= 120);
});

test("coordinates are clamped to the board", () => {
  const { plan: p } = parsePlan(plan([{ op: "add", object: { id: "c", type: "circle", x: -500, y: 99999, r: 20 } }]));
  const o = (p!.ops[0] as { object: { x: number; y: number } }).object;
  assert.ok(o.x >= 0 && o.y <= 600, JSON.stringify(o));
});

test("every example scene is a valid plan and draws", () => {
  const dir = new URL("../examples/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 5);
  for (const f of files) {
    const { plan: p, dropped } = parsePlan(JSON.parse(readFileSync(new URL(f, dir), "utf8")));
    assert.ok(p, f); assert.deepEqual(dropped, [], f);
    const s = applyPlan(emptyScene(), p!).state;
    assert.ok(s.objects.length > 0, f);
    for (const o of s.objects) if (o.type !== "arrow") assert.ok(expand(o).length > 0, `${f}: ${o.id}`);
  }
});

test("every object type has a drawing and stays roughly on the board", () => {
  const samples: Record<string, object> = {
    text: { x: 500, y: 300, text: "hi" }, rect: { x: 10, y: 10, w: 100, h: 50 }, circle: { x: 100, y: 100, r: 30 },
    polygon: { points: [[10, 10], [50, 10], [30, 40]] }, line: { x1: 0, y1: 0, x2: 100, y2: 100 }, step: { x: 50, y: 50, n: 1, text: "a" },
    process: { steps: ["a", "b", "c"] }, timeline: { events: [{ when: "1900", what: "x" }] },
    flowchart: { nodes: [{ id: "a", text: "Start", kind: "start" }, { id: "b", text: "End", kind: "end" }], edges: [{ from: "a", to: "b" }] },
    concept_map: { center: "c", ideas: ["a", "b"] }, function_graph: { expr: "sin(x)", xmin: -5, xmax: 5 }, number_line: { min: 0, max: 10 },
    bar_chart: { bars: [{ label: "a", value: 3 }] }, sorting: { values: [3, 1, 2] }, linked_list: { items: ["a", "b"] },
    stack_queue: { kind: "queue", items: ["a"] }, tree: { nodes: [{ id: "r", text: "root" }, { id: "c", text: "child", parent: "r" }] },
    circuit: { parts: ["battery", "bulb", "switch"], closed: true }, forces: { object: "box", vectors: [{ dir: "up", label: "N" }] },
    wave: { wavelength: 3, amplitude: 2 }, photosynthesis: {}, cell: { kind: "plant" }, circulation: {}, food_chain: { chain: ["grass", "rabbit"] },
    code: { lines: [{ code: "x = 1", note: "assign" }, { code: "print(x)" }], output: ["1"], step: 3 },
    table: { columns: ["a", "b"], rows: [["1", "2"]], highlight: 0 }, funnel: { stages: [{ label: "Aware" }, { label: "Buy", note: "n" }], current: 1 },
    compare: { left: { name: "A", points: ["x"] }, right: { name: "B", points: ["y"] } },
  };
  for (const type of OBJECT_TYPES) {
    if (type === "arrow") continue;
    const r = SceneObject.safeParse({ id: "o", type, ...samples[type] });
    assert.ok(r.success, `${type}: ${r.error?.message}`);
    const b = bounds(expand(r.data!));
    assert.ok(b, type);
    assert.ok(b!.x > -40 && b!.y > -40 && b!.x + b!.w < 1040 && b!.y + b!.h < 640, `${type} off board: ${JSON.stringify(b)}`);
  }
});

test("the system prompt lists exactly the supported object types and effects", () => {
  for (const t of OBJECT_TYPES) assert.match(SYSTEM_PROMPT, new RegExp(`\\b${t} \\{`), `prompt is missing ${t}`);
  for (const e of EFFECTS) assert.ok(SYSTEM_PROMPT.includes(e), `prompt is missing effect ${e}`);
});

test("applyOps: add, update (re-validated), step, remove with dangling arrows", () => {
  let s = applyPlan(emptyScene(), parsePlan(plan([
    { op: "add", object: { id: "p", type: "process", steps: ["a", "b", "c"] } },
    { op: "add", object: { id: "r", type: "rect", x: 10, y: 10, w: 50, h: 50 } },
    { op: "add", object: { id: "ar", type: "arrow", from: "p", to: "r" } },
  ])).plan!).state;
  assert.equal(s.objects.length, 3);
  const bad = applyOps(s, [{ op: "update", id: "r", set: { w: "huge" } }]);
  assert.equal(bad.applied.length, 0); assert.equal(bad.rejected.length, 1);
  s = applyOps(s, [{ op: "step", id: "p", n: 2 }]).state;
  assert.equal(steppable(s)!.value, 2);
  s = applyOps(s, [{ op: "remove", id: "r" }]).state;
  assert.deepEqual(s.objects.map((o) => o.id), ["p"]);
  assert.ok(describeScene(s).includes("process"));
  const v = s.version;
  assert.equal(applyOps(s, [{ op: "clear" }]).state.objects.length, 0);
  assert.equal(applyOps(s, [{ op: "clear" }]).state.version, v + 1);
});

test("a 'new' plan replaces the board and its caption", () => {
  const a = applyPlan(emptyScene(), parsePlan(plan([{ op: "add", object: { id: "a", type: "cell" } }], { caption: "old" })).plan!).state;
  const b = applyPlan(a, parsePlan(plan([{ op: "add", object: { id: "b", type: "wave" } }])).plan!).state;
  assert.deepEqual(b.objects.map((o) => o.id), ["b"]);
  assert.equal(b.caption, "");
});

test("expression parser: maths works, anything else is refused", () => {
  const f = (s: string, x: number) => compile(s)(x);
  assert.equal(f("x^2-3", 2), 1);
  assert.equal(f("-x^2", 3), -9); assert.equal(f("2^-1", 0), 0.5); assert.equal(f("2^3^2", 0), 512);
  assert.equal(f("2x+1", 3), 7);
  assert.ok(Math.abs(f("sin(pi/2)", 0) - 1) < 1e-9);
  for (const bad of ["alert(1)", "x;process.exit()", "constructor", "x".repeat(200), "((((((((((((((((((((((((((((((((((((((((((x))))))))))))))))))))))))))))))))))))))))))"])
    assert.throws(() => compile(bad), bad);
});

test("sorting trace ends sorted", () => {
  for (const alg of ["bubble", "selection", "insertion"] as const) {
    const v = [5, 2, 9, 1, 7];
    assert.deepEqual(sortingTrace(v, alg).at(-1)!.order.map((i) => v[i]), [1, 2, 5, 7, 9], alg);
  }
});
