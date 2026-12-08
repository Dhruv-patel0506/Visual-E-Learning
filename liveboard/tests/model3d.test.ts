// 3D engine models: AI output is checked before any screen builds it; made once, reused from the store.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_MODEL_JSON, parseModel } from "../shared/model3d.ts";
import { Explainer, acceptModel, modelUserPrompt, parseModelRequest } from "../server/explainer.ts";
import { FileStore } from "../server/store.ts";
import { Router, ProviderError, type Provider } from "../server/router.ts";

export const JET = {
  title: "F-35B hover system",
  parts: [
    { id: "body", shape: "lathe", label: "Fuselage", profile: [[0, -4], [0.6, -3], [0.8, 2], [0.3, 4], [0, 4.2]], rot: [0, 0, 90], color: "#94a3b8", opacity: 1 },
    { id: "fan", parent: "body", shape: "rotor", label: "Lift fan", info: "Pushes cool air straight down", radius: 0.6, blades: 9, pos: [0, 2, 0] },
    { id: "duct", shape: "tube", path: [[2, 0.5, 0], [2, -2, 0]], tube: 0.2, label: "Cold air" },
    { id: "nozzle", shape: "cylinder", radius: 0.4, height: 0.8, pos: [-3.5, -0.5, 0], color: "orange", label: "Swivel nozzle" },
    { id: "bad", shape: "lathe" },                               // a lathe without a profile
    { id: "orphan", parent: "nobody", shape: "box" },             // parent must come first
    { id: "fan", shape: "box" },                                  // duplicate id
    { id: "x", shape: "warp-drive" },
  ],
  anims: [{ id: "spin", part: "fan", kind: "spin", speed: 40 }, { id: "air", part: "duct", kind: "flow", count: 10 },
    { id: "nope", part: "nozzle", kind: "flow" }, { id: "ghost", part: "zzz", kind: "spin" }],
  shots: [{ step: 1, focus: ["fan", "zzz"], view: "inside", xray: ["body"], show: ["nozzle"], play: ["spin", "bogus"] }, { step: 0, view: "iso", zoom: 99 }],
};

test("model: keeps valid parts, drops broken ones, clamps numbers, cleans references", () => {
  const r = parseModel(JET);
  assert.ok("model" in r);
  const { model } = r;
  assert.deepEqual(model.parts.map((p) => p.id), ["body", "fan", "duct", "nozzle"]);
  assert.deepEqual(model.anims.map((a) => a.id), ["spin", "air"], "flow needs a path; animations need a real part");
  assert.equal(model.anims[0].speed, 10, "clamped");
  assert.equal(model.dropped, 6);
  assert.deepEqual(model.shots.map((s) => s.step), [0, 1], "shots in step order");
  assert.equal(model.shots[0].zoom, 4);
  assert.deepEqual(model.shots[1].focus, ["fan"]);
  assert.deepEqual(model.shots[1].play, ["spin"]);
  assert.deepEqual(model.hidden, ["nozzle"], "shown at step 1, so hidden before it");
  assert.equal(model.parts[3].color, "#ea580c", "palette names become hex");
  assert.ok("error" in parseModel({ title: "x", parts: [{ id: "a", shape: "box" }] }));
  assert.ok("error" in parseModel({ ...JET, parts: [{ id: "a", shape: "box", color: "red; background:url(x)" }, { id: "b", shape: "box" }] }), "colours are hex or palette only");
});

test("model: always fits one live message", () => {
  const big = { title: "Big", parts: Array.from({ length: 80 }, (_, i) => ({ id: `p${i}`, shape: "tube", label: "x".repeat(40), info: "y".repeat(240),
    path: Array.from({ length: 40 }, (_, j) => [j / 5, Math.sin(j), Math.cos(j)]) })) };
  const r = parseModel(big);
  assert.ok("model" in r && JSON.stringify(r.model).length <= MAX_MODEL_JSON && r.model.parts.length >= 2);
});

test("model requests and acceptance", () => {
  assert.equal(typeof parseModelRequest({ topic: "" }), "string");
  const r = parseModelRequest({ topic: "Jet", steps: ["a", 3, "b"], question: "why?" });
  assert.ok(typeof r === "object");
  assert.match(modelUserPrompt(r), /A STUDENT ASKED: <<<why\?>>>[\s\S]*0\. a\n1\. b/);
  assert.equal(acceptModel(JSON.stringify(JET)).parts.length, 4);
  assert.throws(() => acceptModel(JSON.stringify({ ...JET, parts: JET.parts.slice(0, 2) })), (e: unknown) => e instanceof ProviderError);
});

test("made once: a model (and a scene) is saved, and a fresh server reuses it with no AI call", async () => {
  let calls = 0;
  const p: Provider = { name: "gemini", model: "g", configured: true, dailyLimit: 100, async complete() { calls++; return { text: JSON.stringify(JET), tokensIn: 1, tokensOut: 1 }; } };
  const dir = mkdtempSync(join(tmpdir(), "lb-store-")), req = parseModelRequest({ topic: "Jet", steps: ["a"] }) as Exclude<ReturnType<typeof parseModelRequest>, string>;
  const first = await new Explainer(new FileStore(dir)).model(new Router([p]), req);
  assert.equal(first.cached, false);
  await new Promise((r) => setTimeout(r, 20)); // the save runs after the reply
  const later = new Explainer(new FileStore(dir)); // another day, another process
  const again = await later.model(new Router([p]), req);
  assert.deepEqual([again.cached, calls], [true, 1]);
  assert.equal(again.model3d.parts.length, 4);
  assert.equal(await new FileStore(dir).get("model", "../../etc/passwd"), null, "keys are hashes only");
});

test("realism: particle clouds, expand/orbit animations and a backdrop parse; unknown backdrop is ignored", async () => {
  const m = parseModel({ title: "Supernova", backdrop: "space", parts: [
    { id: "core", shape: "sphere", radius: 0.5, glow: true }, { id: "ej", shape: "particles", spread: "shell", count: 99999, radius: 3, color: "orange", color2: "#ef4444" },
    { id: "neb", shape: "particles", spread: "galaxy" }],
    anims: [{ id: "b", part: "ej", kind: "expand", period: 4, from: 0.1 }, { id: "o", part: "core", kind: "orbit" }] });
  assert.ok("model" in m);
  assert.equal(m.model.backdrop, "space");
  assert.deepEqual(m.model.parts.map((p) => p.id), ["core", "ej"], "an unknown spread drops that part");
  assert.equal(m.model.parts[1].count, 4000, "particle count is capped");
  assert.deepEqual(m.model.anims.map((a) => a.kind), ["expand", "orbit"]);
  const plain = parseModel({ title: "x", backdrop: "disco", parts: [{ id: "a", shape: "box" }, { id: "b", shape: "box" }] });
  assert.ok("model" in plain && plain.model.backdrop === undefined);
});

test("teaching primitives: grid, stack, surface + roll, colorspace and panel parse; bad ones are dropped", () => {
  const m = parseModel({ title: "GD", parts: [
    { id: "w", shape: "grid", dims: [4, 3, 1] }, { id: "n", shape: "stack", layers: 99 }, { id: "l", shape: "surface", fn: "bowl" },
    { id: "c", shape: "colorspace", space: "hsl" }, { id: "p", shape: "panel", lines: ["w = w - lr * g"] },
    { id: "g0", shape: "grid" }, { id: "p0", shape: "panel" }, { id: "s0", shape: "surface", fn: "doom" }],
    anims: [{ id: "r", part: "l", kind: "roll", to: [2, 0, 2] }, { id: "r2", part: "w", kind: "roll" }] });
  assert.ok("model" in m);
  assert.deepEqual(m.model.parts.map((p) => p.id), ["w", "n", "l", "c", "p"], "a grid needs dims, a panel needs lines, a surface a known fn");
  assert.equal(m.model.parts[1].layers, 24, "layers are capped");
  assert.deepEqual(m.model.anims.map((a) => a.id), ["r"], "roll works only on a surface");
});
