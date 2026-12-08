// The demo samples must pass the same checks real AI answers pass, or the demo breaks in front of a customer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoProvider, useDemo } from "../server/demo.ts";
import { acceptArc, acceptGrill, ARC_PROMPT, GRILL_PROMPT, acceptCodeWalk, acceptLab, acceptModel, acceptPlan, acceptScene, CODE_PROMPT, LAB_PROMPT, MODEL_PROMPT, parseCodeRequest, PLAN_PROMPT, SCENE_PROMPT, TRANSLATE_PROMPT } from "../server/explainer.ts";
import { acceptPlan as acceptBoard, SYSTEM_PROMPT as BOARD_PROMPT } from "../server/planner.ts";
import { acceptBuddy } from "../server/buddy.ts";
import { BUDDY_PROMPT } from "../shared/buddy.ts";
import { CLIP_PROMPT } from "../server/clips.ts";
import { LESSON_PROMPT } from "../server/lessons.ts";
import { acceptNotes, NOTES_PROMPT } from "../server/notes.ts";

const demo = demoProvider();
const say = async (system: string, user: string) => (await demo.complete({ system, user, maxTokens: 1 }, 1)).text;

test("every demo sample passes the real checks, with the topic filled in", async () => {
  const scene = acceptScene(await say(SCENE_PROMPT, "TOPIC: Black holes\nLEVEL: beginner"), false);
  assert.match(scene.title, /Black holes/);
  assert.ok(acceptModel(await say(MODEL_PROMPT, "TOPIC: Black holes")).parts.length >= 4);
  assert.ok(acceptPlan(await say(PLAN_PROMPT, "TOPIC: Black holes")).parts.length >= 3);
  assert.match(acceptLab(await say(LAB_PROMPT, "x")).code, /print/);
  assert.match(acceptGrill(await say(GRILL_PROMPT, "TOPIC: Black holes")).questions[0].q, /Black holes/);
  assert.equal(acceptArc(await say(ARC_PROMPT, "TOPIC: Black holes\nDAYS: 3, 2 hours each"), 3).days.length, 3);
  assert.match(await say(CLIP_PROMPT, "TOPIC: Black holes"), /Black holes/);
  const notes = acceptNotes(await say(NOTES_PROMPT, "SUBJECT: Black holes\nMATERIAL: <<<x>>>"));
  assert.match(notes.title, /Black holes/); assert.ok(notes.questions.length >= 4);
  assert.deepEqual(JSON.parse(await say(TRANSLATE_PROMPT, "One.\n\nTwo.")).paragraphs, ["One.", "Two."]);
  assert.equal(acceptBoard(await say(BOARD_PROMPT, "the teacher says: photosynthesis")).plan.topic, "Photosynthesis");
  const b = acceptBuddy(await say(`${BUDDY_PROMPT}\n\nCLASS CONTEXT: x`, "The screenshot is 800x600 pixels.\n\nStudent now: <<<q>>>"), { w: 800, h: 600 });
  assert.deepEqual(b.marks[0], { kind: "point", x: 400, y: 270, label: "Look here" });
  assert.deepEqual([b.model?.x, b.model?.y], [640, 180]);
  const code = "total = 0\nfor n in [1, 2]:\n    total += n\nprint(total)";
  const run = { steps: [{ line: 1, fn: "<module>", vars: {} }, { line: 2, fn: "<module>", vars: { total: "0" } }, { line: 3, fn: "<module>", vars: { total: "0", n: "1" } },
    { line: 3, fn: "<module>", vars: { total: "1", n: "2" } }, { line: 4, fn: "<module>", vars: { total: "3" } }, { line: 4, fn: "<end>", vars: { total: "3" }, out: "3\n" }] };
  const req = parseCodeRequest({ code, run, level: "beginner" });
  assert.ok(typeof req !== "string", String(req));
  assert.equal(acceptCodeWalk(await say(CODE_PROMPT, "x"), req as Exclude<typeof req, string>).steps.length, 6);
  await assert.rejects(demo.complete({ system: LESSON_PROMPT, user: "x", maxTokens: 1 }, 1), /no sample/);
});

test("demo is used only when asked, or while no key is set", () => {
  assert.deepEqual([useDemo("auto", false), useDemo("auto", true), useDemo("on", true), useDemo("off", false)], [true, false, true, false]);
});
