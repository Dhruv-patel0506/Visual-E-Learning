// 3D overlays and whiteboard ink: AI output and teacher strokes are validated before any student sees them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOverlay } from "../shared/overlay.ts";
import { Stroke } from "../shared/ink.ts";
import { OverlayMaker, acceptOverlay, parseOverlayRequest } from "../server/overlay.ts";
import { acceptLesson } from "../server/lessons.ts";
import { Router, ProviderError, type Provider } from "../server/router.ts";

const GOOD = { title: "TCP/IP layers", primitives: [
  { id: "app", shape: "stack", layers: 4, label: "Layers", x: -0.5, animate: "float" },
  { id: "pkt", shape: "sphere", label: "Packet", x: 0.6, y: 5, color: "orange", animate: "pulse" },
  { id: "a1", shape: "arrow", from: "app", to: "pkt" },
] };

test("overlay schema: clamps numbers, fills defaults, rejects unknown shapes, colours, fields and broken arrows", () => {
  const r = parseOverlay(GOOD);
  assert.ok("overlay" in r);
  const pkt = r.overlay.primitives[1];
  assert.equal(pkt.y, 1, "clamped to the stage");
  assert.equal(r.overlay.primitives[0].color, "blue");
  const bad = (p: object) => "error" in parseOverlay({ title: "x", primitives: [p] });
  assert.ok(bad({ id: "a", shape: "hologram" }));
  assert.ok(bad({ id: "a", shape: "box", color: "#ff0000" }), "palette colours only");
  assert.ok(bad({ id: "a", shape: "box", onclick: "x" }), "no unknown fields");
  assert.ok(bad({ id: "a", shape: "arrow", from: "a", to: "nope" }));
  assert.ok("error" in parseOverlay({ title: "x", primitives: [{ id: "a", shape: "box" }, { id: "a", shape: "box" }] }), "duplicate ids");
  assert.ok("error" in parseOverlay({ title: "x", primitives: Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, shape: "box" })) }));
  assert.equal((parseOverlay({ title: "x", primitives: [{ id: "a", shape: "label", label: "<b>hi</b>\n\u0000" }] }) as { overlay: { primitives: { label: string }[] } }).overlay.primitives[0].label, "<b>hi</b>");
});

test("acceptOverlay and the request parser", () => {
  assert.equal(acceptOverlay("```json\n" + JSON.stringify(GOOD) + "\n```").title, "TCP/IP layers");
  assert.throws(() => acceptOverlay("nope"), (e: unknown) => e instanceof ProviderError && e.kind === "bad_output");
  assert.equal(typeof parseOverlayRequest({ topic: "" }), "string");
  assert.deepEqual(parseOverlayRequest({ topic: "Joins", points: ["a", 3, "b"] }), { topic: "Joins", points: ["a", "b"] });
});

test("OverlayMaker: the same beat is generated once, then served from the cache for free", async () => {
  let calls = 0;
  const p: Provider = { name: "gemini", model: "g", configured: true, dailyLimit: 10, async complete() { calls++; return { text: JSON.stringify(GOOD), tokensIn: 50, tokensOut: 80 }; } };
  const m = new OverlayMaker(), router = new Router([p]), req = { topic: "Layers", points: ["a"] };
  const first = await m.make(router, req);
  assert.deepEqual([first.cached, first.tokensIn, first.provider], [false, 50, "gemini"]);
  const again = await m.make(router, req);
  assert.deepEqual([again.cached, again.tokensIn, calls], [true, 0, 1]);
  assert.equal(m.cached({ topic: "Layers", points: ["b"] }), null, "different notes: different overlay");
});

test("Workbench lessons keep valid 3D overlays and drop invalid ones", () => {
  const beat = (title: string, extra = {}) => ({ title, say: ["one", "two"], ...extra });
  const { lesson, dropped } = acceptLesson(JSON.stringify({ title: "Net", beats: [beat("a", { overlay: GOOD }), beat("b", { overlay: { title: "x", primitives: [] } }), beat("c")] }),
    { topic: "Net", level: "beginner", minutes: 20, audience: "", syllabus: "" });
  assert.equal(lesson.beats[0].overlay?.primitives.length, 3);
  assert.equal(lesson.beats[1].overlay, undefined);
  assert.ok(dropped.some((d) => d.startsWith("beat 2 3D overlay")));
});

test("ink strokes: bounded, rounded, palette-free colours must be hex", () => {
  const ok = Stroke.safeParse({ id: "s1", tool: "pen", color: "#112233", width: 99, points: [[-5, 700, 2], [10.123, 20, 0.5]] });
  assert.ok(ok.success);
  assert.deepEqual(ok.data.points, [[0, 600, 1], [10.1, 20, 0.5]]);
  assert.equal(ok.data.width, 40);
  assert.equal(Stroke.safeParse({ id: "s1", tool: "pen", color: "red;x", width: 2, points: [[0, 0, 0]] }).success, false);
  assert.equal(Stroke.safeParse({ id: "s1", tool: "laser", color: "#000000", width: 2, points: [[0, 0, 0]] }).success, false);
  assert.equal(Stroke.safeParse({ id: "s1", tool: "pen", color: "#000000", width: 2, points: Array(2001).fill([0, 0, 0]) }).success, false);
});
