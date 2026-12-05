import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../server/triggers.ts";

const fresh = { lastPlanAt: 0, lastKeywords: [], concepts: [] };
const NOW = 1_000_000;

test("voice commands are handled locally", () => {
  assert.deepEqual(decide("okay let's clear the board now", fresh, NOW, 15000), { action: "command", command: "clear" });
  assert.deepEqual(decide("now the next step please", fresh, NOW, 15000), { action: "command", command: "next" });
  assert.deepEqual(decide("can you simplify the diagram", fresh, NOW, 15000), { action: "command", command: "simplify" });
});

test("short, admin and repeated speech is skipped", () => {
  assert.equal(decide("okay so yes", fresh, NOW, 15000).action, "skip");
  assert.equal(decide("good morning everyone, let me take attendance before we begin today", fresh, NOW, 15000).action, "skip");
  const kw = ["photosynthesis", "plants", "sunlight", "glucose", "oxygen"];
  assert.equal(decide("plants use sunlight in photosynthesis to make glucose and oxygen", { ...fresh, lastKeywords: kw }, NOW, 15000).action, "skip");
});

test("explanations with visual cues trigger, but respect the minimum interval", () => {
  const text = "first water evaporates, then it condenses into clouds, and finally it falls as rain in the water cycle";
  assert.equal(decide(text, fresh, NOW, 15000).action, "plan");
  assert.equal(decide(text, { ...fresh, lastPlanAt: NOW - 5000 }, NOW, 15000).action, "hold");
});
