// Institutions, seats and metering against a real PostgreSQL. Set TEST_DATABASE_URL to run (each run uses its own
// throwaway schema); without it the test is skipped and says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { Tenants } from "../server/tenants.ts";

const URL_ = process.env.TEST_DATABASE_URL;

test("tenants: seats, revocation, seat limit under concurrency, monthly quota, report", { skip: !URL_ && "set TEST_DATABASE_URL to run" }, async () => {
  const schema = `t_${Date.now().toString(36)}_${process.pid}`, admin = new pg.Client({ connectionString: URL_ });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(URL_!); url.searchParams.set("options", `-c search_path=${schema}`);
  const t = await Tenants.connect(url.toString());
  try {
    await Tenants.connect(url.toString()).then((x) => x.close()); // schema creation is idempotent
    const id = await t.createInstitution({ slug: "uni-a", name: "University A", tier: "department", maxSeats: 2, monthlyTokenQuota: 1000 });
    await assert.rejects(t.createInstitution({ slug: "Bad Slug!", name: "x", tier: "pilot", maxSeats: 1, monthlyTokenQuota: 1 }));

    // Two seats allowed; five concurrent requests must not exceed that (row lock).
    const issued = await Promise.all([1, 2, 3, 4, 5].map((n) => t.issueSeat("uni-a", `seat ${n}`)));
    const ok = issued.filter((x) => typeof x !== "string") as { token: string; seatId: string }[];
    assert.equal(ok.length, 2);
    assert.match(issued.find((x) => typeof x === "string") as string, /all 2 seats are in use/);
    assert.equal(await t.issueSeat("nope", "x"), 'no institution "nope"');

    const seat = await t.seat(ok[0].token);
    assert.deepEqual(seat, { seatId: ok[0].seatId, institutionId: id, institution: "University A", active: true });
    for (const bad of ["", "lbs_short", ok[0].token.slice(0, -1) + "A", 42, null]) assert.equal(await t.seat(bad), null);

    // Quota: 1000 tokens a month. Below it AI is allowed; at it, refused.
    assert.equal(await t.denyAi(id), "");
    await t.record(id, ok[0].seatId, "sess1", "board", { provider: "gemini", tokensIn: 600, tokensOut: 300 });
    assert.equal(await t.denyAi(id), "");
    await t.record(id, ok[0].seatId, "sess1", "lesson", { provider: "anthropic", tokensIn: 50, tokensOut: 50 });
    assert.match(await t.denyAi(id), /allowance for this month is used up/);
    await t.record(id, undefined, "sess2", "sandbox");
    await t.record(id, undefined, "sess2", "board", { provider: "veo", seconds: 8 }); // a video clip, billed per second
    const month = new Date().toISOString().slice(0, 7), veo = (await t.usageByProvider(month)).find((u) => u.provider === "veo");
    assert.deepEqual([veo?.seconds, veo?.events], [8, 1]);
    await t.record("00000000-0000-0000-0000-000000000000", undefined, "x", "board"); // unknown institution: logged, not thrown

    // Revoking frees a seat; a revoked token stops working. Suspending an institution blocks AI.
    assert.equal(await t.revokeSeat(ok[1].seatId), true);
    assert.equal(await t.seat(ok[1].token), null);
    assert.equal(typeof (await t.issueSeat("uni-a", "replacement")), "object");
    assert.equal(await t.setActive("uni-a", false), true);
    assert.match(await t.denyAi(id), /not active/);
    assert.equal((await t.seat(ok[0].token))?.active, false);

    // The lesson library is per institution: another campus can't list, read or delete it.
    const other = await t.createInstitution({ slug: "uni-z", name: "University Z", tier: "pilot", maxSeats: 1, monthlyTokenQuota: 1 });
    const lesson = { id: "ai-0123456789ab", title: "Joins", minutes: 30, beats: [{ title: "a", say: ["x"] }] };
    await t.saveLesson(id, ok[0].seatId, lesson);
    await t.saveLesson(id, ok[0].seatId, { ...lesson, title: "Joins v2" }); // same id: updated, not duplicated
    assert.deepEqual(await t.listLessons(id), [{ id: lesson.id, title: "Joins v2", minutes: 30, beats: 1 }]);
    assert.deepEqual(await t.listLessons(other), []);
    assert.equal(await t.lesson(other, lesson.id), null);
    assert.equal(await t.deleteLesson(other, lesson.id), false);
    assert.equal(((await t.lesson(id, lesson.id)) as { title: string }).title, "Joins v2");
    assert.equal(await t.deleteLesson(id, lesson.id), true);

    const [r] = await t.report();
    assert.deepEqual({ slug: r.slug, seats: r.seats, tokens: r.tokens, board: r.board_calls, lessons: r.lesson_drafts, sandbox: r.sandbox_runs, sessions: r.sessions },
      { slug: "uni-a", seats: 2, tokens: 1000, board: 2, lessons: 1, sandbox: 1, sessions: 2 });
  } finally {
    await t.close();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
