import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../server/config.ts";
import { Sessions, type Client } from "../server/sessions.ts";
import type { Planner, PlanMode } from "../server/planner.ts";
import { AllProvidersFailed } from "../server/router.ts";
import { parsePlan } from "../shared/schema.ts";

const cfg = (over = {}) => ({ ...config, dataDir: mkdtempSync(join(tmpdir(), "lb-test-")), aiMinIntervalSec: 15, aiMaxCallsPerSession: 120, ...over });
const planOf = (topic: string) => parsePlan({ schemaVersion: "1", decision: "update", topic, summary: `about ${topic}`,
  ops: [{ op: "add", object: { id: "p", type: "process", steps: [topic, "b"] } }] }).plan!;

function fakePlanner(fail = false) {
  const calls: PlanMode[] = [];
  return { calls, planner: { async plan(mode: PlanMode) {
    calls.push(mode);
    if (fail) throw new AllProvidersFailed([{ provider: "x", kind: "rate_limit", message: "429" }]);
    return { plan: planOf(`topic ${calls.length}`), provider: "fake", model: "m", cached: false, dropped: [] };
  } } as unknown as Planner };
}
function client(role: "teacher" | "student") {
  const got: { t: string; summary?: { transcript?: string[] } }[] = [];
  return { got, c: { role, send: (m: object) => got.push(m as never), close() {} } satisfies Client };
}
const flush = () => new Promise((r) => setImmediate(r));
const TOPICS = ["valves", "arteries", "veins", "capillaries", "plasma", "platelets", "atrium", "ventricle", "aorta", "pulse", "pressure", "haemoglobin"];
const lesson = (i: number) => `next consider how the ${TOPICS[i % 12]} and ${TOPICS[(i * 5 + 3) % 12]} work: blood flows ${i % 7} times because of ${TOPICS[(i * 7 + 1) % 12]} pressure ${i}`;
const SPEECH = "first the heart pumps blood to the lungs, then oxygen-rich blood returns and flows to the body because cells need energy";

test("teacher key is required and compared safely", () => {
  const s = new Sessions(cfg(), fakePlanner().planner, () => true);
  const { session, teacherKey } = s.create("bio", 60, false);
  assert.ok(s.isTeacher(session, teacherKey));
  assert.ok(!s.isTeacher(session, "wrong"));
  assert.ok(!s.isTeacher(session, undefined));
  s.end(session);
});

test("manual templates work with no AI; students get scene updates but no transcript", async () => {
  const s = new Sessions(cfg(), fakePlanner().planner, () => false);
  const { session } = s.create("bio", 60, true);
  const t = client("teacher"), st = client("student");
  s.join(session, t.c); s.join(session, st.c);
  assert.equal(s.manual(session, { decision: "new", topic: "Cell", ops: [{ op: "add", object: { id: "c", type: "cell" } }] }), null);
  assert.match(s.manual(session, { decision: "new", ops: [{ op: "add", object: { id: "c", type: "laser" } }] }) ?? "", /./);
  await s.transcript(session, SPEECH);
  await s.control(session, "simplify");
  assert.equal(session.aiCalls, 0, "no AI calls without a provider");
  assert.ok(st.got.some((m) => m.t === "scene"));
  assert.ok(!st.got.some((m) => m.t === "transcript"), "students never receive transcript text");
  s.end(session);
  assert.equal(st.got.find((m) => m.t === "ended")!.summary!.transcript, undefined);
  assert.ok(t.got.find((m) => m.t === "ended")!.summary!.transcript?.length);
});

test("AI outage: the lesson continues and the teacher is told", async () => {
  const f = fakePlanner(true), s = new Sessions(cfg(), f.planner, () => true);
  const { session } = s.create("bio", 60, false);
  const t = client("teacher"); s.join(session, t.c);
  await s.transcript(session, SPEECH);
  assert.equal(session.status, "live");
  assert.match(session.aiNote, /unavailable/);
  assert.equal(s.manual(session, { decision: "new", topic: "Heart", ops: [{ op: "add", object: { id: "h", type: "circulation" } }] }), null);
  s.end(session);
});

test("a full 60-minute lesson: rate limited, budget respected, ends on time with a summary, nothing unsaved on disk", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_750_000_000_000 });
  try {
    const f = fakePlanner(), c = cfg({ aiMaxCallsPerSession: 120 }), s = new Sessions(c, f.planner, () => true);
    const { session } = s.create("biology", 60, false);
    const t = client("teacher"); s.join(session, t.c);
    for (let sec = 0; sec < 61 * 60; sec += 8) {           // a chunk of speech every 8 s for the whole hour
      if (session.status === "live") await s.transcript(session, lesson(sec / 8));
      mock.timers.tick(8000); await flush();
    }
    assert.equal(session.status, "ended");
    assert.ok(f.calls.length >= 100 && f.calls.length <= 241, `AI calls: ${f.calls.length}`); // ~1 per 15 s at most
    assert.ok(session.aiCalls <= c.aiMaxCallsPerSession);
    assert.ok(t.got.some((m) => m.t === "warn"), "5-minute warning sent");
    const summary = JSON.parse(readFileSync(join(c.dataDir, "summaries", `${session.id}.json`), "utf8"));
    assert.equal(summary.reason, "time limit reached");
    assert.equal(summary.transcript, undefined);
    assert.ok(summary.lessonSummary.length > 0);
    assert.ok(session.transcript.length <= 3 && session.pending.length <= 3000, "memory stays bounded");
    assert.deepEqual(readdirSync(join(c.dataDir, "live")), [], "live snapshot removed after the lesson");
  } finally { mock.timers.reset(); }
});

test("snapshots survive a restart and contain no unsaved speech", () => {
  const c = cfg(), a = new Sessions(c, fakePlanner().planner, () => false);
  const { session, teacherKey } = a.create("chem", 60, false);
  a.manual(session, { decision: "new", topic: "Atoms", ops: [{ op: "add", object: { id: "x", type: "circle", x: 100, y: 100, r: 30 } }] });
  session.pending = "private words"; session.transcript = ["private words"];
  (a as unknown as { snapshot(s: unknown): void }).snapshot(session);
  const raw = readFileSync(join(c.dataDir, "live", `${session.id}.json`), "utf8");
  assert.ok(!raw.includes("private words"));
  const b = new Sessions(c, fakePlanner().planner, () => false);
  const restored = b.get(session.id)!;
  assert.equal(restored.scene.objects.length, 1);
  assert.ok(b.isTeacher(restored, teacherKey));
  a.end(session); b.end(restored);
  assert.ok(existsSync(join(c.dataDir, "summaries", `${session.id}.json`)));
});

test("live quiz: anonymous votes, teacher-only tally, reveal, results in the summary", () => {
  const s = new Sessions(cfg(), fakePlanner().planner, () => false);
  const { session } = s.create("web", 60, false);
  const t = client("teacher"), a = client("student"), b = client("student");
  [t, a, b].forEach((x) => s.join(session, x.c));
  assert.match(s.startPoll(session, { question: "Q?", options: ["x"], answer: 0 }) ?? "", /./, "needs 2+ options");
  assert.match(s.startPoll(session, { question: "Q?", options: ["x", "y"], answer: 3 }) ?? "", /answer/);
  assert.equal(s.startPoll(session, { question: "Which tag makes a link?", options: ["<a>", "<p>", "<div>"], answer: 0, why: "anchor" }), null);
  const poll = (a.got.find((m) => m.t === "poll") as unknown as { poll: { id: string; answer?: number } }).poll;
  assert.equal(poll.answer, undefined, "students don't get the answer before the reveal");
  const A = "voter-aaaa", B = "voter-bbbb";
  s.vote(session, A, poll.id, 0); s.vote(session, B, poll.id, 2); s.vote(session, B, poll.id, 1); // B changes their mind
  s.vote(session, B, poll.id, 1);                                     // B again after a reconnect: still one vote
  s.vote(session, "x", poll.id, 0); s.vote(session, A, "old", 1); s.vote(session, A, poll.id, 9); // ignored
  assert.deepEqual(s.quizFor(session)?.reveal, null, "polling students see the question, not the answer");
  assert.equal((s.quizFor(session)?.poll as { answer?: number }).answer, undefined);
  assert.ok(!a.got.some((m) => m.t === "tally"), "students don't see the live tally");
  s.reveal(session);
  const r = a.got.find((m) => m.t === "reveal") as unknown as { answer: number; counts: number[]; total: number };
  assert.deepEqual([r.answer, r.counts, r.total], [0, [1, 1, 0], 2]);
  s.vote(session, B, poll.id, 0); // too late
  assert.deepEqual(s.end(session).quizzes, [{ question: "Which tag makes a link?", answered: 2, correct: 1 }]);
});
