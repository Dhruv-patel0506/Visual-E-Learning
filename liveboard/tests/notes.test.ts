// Class notes: a bad item from the AI is dropped, not the whole notes; nothing taught means no AI call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptNotes, addTaught, notesMaterial } from "../server/notes.ts";
import type { Session } from "../server/sessions.ts";

test("notes keep the good items and drop the bad ones", () => {
  const n = acceptNotes(`Here: {"title":"Ohm's law","summary":"Current, voltage, resistance.",
    "sections":[{"heading":"The law","points":["V = I × R",""],"formulas":[{"expr":"V = I·R"},{"meaning":"no expr"}]},{"points":["no heading"]}],
    "questions":[{"q":"What is V if I = 2 A and R = 3 Ω?","a":"6 V"},{"q":"no answer"}]}`);
  assert.equal(n.sections.length, 1);
  assert.deepEqual(n.sections[0].points, ["V = I × R"]);
  assert.deepEqual(n.sections[0].formulas, [{ expr: "V = I·R", meaning: "" }]);
  assert.equal(n.questions.length, 1); assert.deepEqual(n.terms, []);
  assert.throws(() => acceptNotes('{"title":"x","summary":"y","sections":[]}'), /no sections/);
  assert.throws(() => acceptNotes("not json"), /valid JSON/);
});

test("the material holds what was taught, each part once; nothing taught means no notes", () => {
  const s = { subject: "Circuits", history: [], concepts: [], summary: "", transcript: [], saveTranscript: false } as unknown as Session;
  assert.equal(notesMaterial(s), "");
  const scene = { title: "Ohm's law", steps: [{ title: "Rule", key: "V = I × R", say: "x" }] } as never;
  addTaught(s, scene); addTaught(s, scene);
  assert.equal(s.taught!.length, 1);
  const m = notesMaterial(s);
  assert.match(m, /^SUBJECT: Circuits/); assert.match(m, /V = I × R/); assert.match(m, />>>$/);
});
