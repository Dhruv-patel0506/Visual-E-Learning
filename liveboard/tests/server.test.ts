// Starts the real server and throws hostile input at it: it must stay up and refuse politely.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import WebSocket from "ws";

test("server survives malformed WebSocket input and checks the teacher key", async () => {
  const port = 9100 + Math.floor(Math.random() * 500), base = `http://localhost:${port}`;
  const srv = spawn(process.execPath, ["server/index.ts"], { env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "lb-srv-")), AI_DEMO: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise<void>((ok, fail) => { srv.stdout!.on("data", (d) => String(d).includes("LiveBoard on") && ok()); srv.on("exit", fail); });
    const { session, teacherKey } = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"consent":true}' })).json();
    const ws = `ws://localhost:${port}/ws?session=${session.id}`;
    const closeCode = (msgs: string[], opts?: WebSocket.ClientOptions) => new Promise<number>((ok) => {
      const w = new WebSocket(ws, opts);
      w.on("open", () => msgs.forEach((m) => w.send(m)));
      w.on("close", (c) => ok(c)); w.on("error", () => {});
      setTimeout(() => { w.close(); }, 800);
    });
    await closeCode(["null", "[]", "42", '{"t":null}']);
    await closeCode([], { headers: { origin: "garbage" } });
    await new Promise<void>((ok) => request(`${base}/ws?session=x`, { headers: { connection: "Upgrade", upgrade: "websocket", origin: "::bad" } }).on("error", () => ok()).on("close", () => ok()).end());
    assert.equal(await closeCode(['{"t":"join","role":"teacher","key":"wrong"}']), 4403);
    const lesson = (key: string, b: object) => fetch(`${base}/api/sessions/${session.id}/lesson`, { method: "POST",
      headers: { "content-type": "application/json", "x-teacher-key": key }, body: JSON.stringify(b) });
    assert.equal((await lesson("wrong", { topic: "SQL" })).status, 403, "Workbench is teacher-only");
    assert.equal((await lesson(teacherKey, { topic: "" })).status, 400);
    assert.equal((await lesson(teacherKey, { topic: "SQL" })).status, 503, "no AI key configured: a clear error, not a crash");
    const buddy = (b: object) => fetch(`${base}/api/sessions/${session.id}/buddy`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    assert.equal((await buddy({ question: "q", images: ["<script>"] })).status, 400, "desktop buddy: screenshots must be base64");
    const noAi = await buddy({ question: "where is the run button?" });
    assert.deepEqual([noAi.status, (await noAi.json()).error.startsWith("No AI key is set")], [503, true]);
    const nb = await fetch(`${base}/notebooks/sql/sq-2-1.ipynb`);
    assert.equal(nb.status, 200);
    assert.equal(JSON.parse(await nb.text()).metadata.liveboard.lesson, "sq-2-1");
    assert.notEqual((await fetch(`${base}/notebooks/sql/..%2F..%2Fpackage.ipynb`)).headers.get("content-type"), "application/x-ipynb+json");
    assert.notEqual((await fetch(`${base}/notebooks/__proto__/x.ipynb`)).headers.get("content-type"), "application/x-ipynb+json");
    assert.equal((await fetch(`${base}/api/health`)).status, 200, "server is still up");

    // SQL labs: the teacher opens one, students see it, runs are counted anonymously for the teacher.
    const lab = (b: object) => fetch(`${base}/api/labs/sql`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    assert.equal((await lab({ lab: "nope", query: "SELECT 1" })).status, 404);
    assert.equal((await lab({ lab: "da/select-where", query: " " })).status, 400);
    const seen = (role: string, key?: string) => {
      const w = new WebSocket(ws), got: Record<string, unknown>[] = [];
      w.on("message", (d) => got.push(JSON.parse(String(d))));
      return new Promise<{ w: WebSocket; got: Record<string, unknown>[] }>((ok) => w.on("open", () => { w.send(JSON.stringify({ t: "join", role, key })); setTimeout(() => ok({ w, got }), 200); }));
    };
    const teacher = await seen("teacher", teacherKey), student = await seen("student");
    teacher.w.send(JSON.stringify({ t: "lab", lab: "da/select-where" }));
    await new Promise((r) => setTimeout(r, 200));
    assert.match(String((student.got.find((m) => m.t === "lab")?.lab as { starter: string })?.starter), /FROM orders/);
    const run = await (await lab({ lab: "da/select-where", query: "SELECT product, amount FROM orders WHERE amount > 25 ORDER BY amount DESC LIMIT 3", session: session.id })).json();
    assert.equal(run.matchesReference, true);
    await fetch(`${base}/api/labs/sql`, { method: "POST", headers: { "content-type": "application/json", "x-teacher-key": teacherKey },
      body: JSON.stringify({ lab: "da/select-where", query: "SELECT 1", session: session.id }) }); // the teacher trying it: not in class stats
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(teacher.got.filter((m) => m.t === "labstats").at(-1), { t: "labstats", id: "da/select-where", runs: 1, errors: 0, matched: 1 });
    assert.equal(student.got.some((m) => m.t === "labstats"), false, "lab stats are for the teacher only");
    assert.equal((await (await fetch(`${base}/api/sessions/${session.id}/scene`)).json()).lab.id, "da/select-where");

    // Live Explainer: teacher-only AI endpoints refuse politely; a drawn scene and its steps reach students.
    const ai = (path: string, b: object, key = teacherKey) => fetch(`${base}/api/sessions/${session.id}/${path}`, { method: "POST",
      headers: { "content-type": "application/json", "x-teacher-key": key }, body: JSON.stringify(b) });
    assert.equal((await ai("explain", { topic: "Loops" }, "wrong")).status, 403);
    assert.equal((await ai("explain", { topic: "" })).status, 400);
    assert.equal((await ai("explain", { topic: "Loops" })).status, 503);
    const nokey = await ai("codewalk", { code: "x = 1", run: { steps: [{ line: 1, fn: "<module>" }] } });
    assert.equal(nokey.status, 503); assert.match((await nokey.json()).error, /No AI key is set/, "says the key is missing (not 'busy')");
    assert.equal((await ai("clip", { topic: "The heart" }, "wrong")).status, 403, "cinematic clips are teacher-only");
    assert.match((await (await ai("clip", { topic: "The heart" })).json()).error, /Higgsfield key/);
    assert.equal((await fetch(`${base}/clips/${"0".repeat(24)}.mp4`)).status, 404);
    assert.notEqual((await fetch(`${base}/clips/..%2Fusage.json`)).headers.get("content-type"), "video/mp4");
    assert.equal((await ai("codewalk", { code: "x = 1", run: "nope" })).status, 400);
    const wasm = await fetch(`${base}/pyodide/0.29.5/pyodide.asm.wasm`);
    assert.equal(wasm.headers.get("content-type"), "application/wasm"); await wasm.body?.cancel();
    assert.notEqual((await fetch(`${base}/pyodide/0.29.5/package.json`)).headers.get("content-type"), "application/json", "only Pyodide's core files are served");
    assert.equal((await ai("transcript", { text: "too short" })).status, 400);
    assert.equal((await ai("plan", { topic: "Loops", hours: 3 })).status, 503);
    const sk = { title: "Loops", steps: [{ say: "First." }, { say: "Then.", focus: ["a"] }], elements: [{ id: "a", kind: "box", x: 10, y: 10, w: 100, h: 50, at: 1 }] };
    teacher.w.send(JSON.stringify({ t: "explain", scene: { ...sk, elements: [{ id: "x", kind: "path", d: "M0 0 <script>" }] }, step: 0 }));
    teacher.w.send(JSON.stringify({ t: "explain", scene: sk, step: 0 }));
    teacher.w.send(JSON.stringify({ t: "explain_step", step: 9 }));
    await new Promise((r) => setTimeout(r, 200));
    assert.match(String(teacher.got.find((m) => m.t === "error")?.text), /Explainer scene not valid/);
    const shown = student.got.filter((m) => m.t === "explain");
    assert.equal(shown.length, 1, "only the valid scene reaches students");
    assert.equal(student.got.filter((m) => m.t === "explain_step").at(-1)?.step, 1, "step clamped to the scene");
    assert.equal((await (await fetch(`${base}/api/sessions/${session.id}/scene`)).json()).explain.scene.title, "Loops");
    assert.equal((await ai("model", { topic: "" })).status, 400);
    assert.equal((await ai("model", { topic: "Jet", steps: ["a"] })).status, 503);
    const model = { title: "Loop machine", parts: [{ id: "a", shape: "box" }, { id: "b", shape: "rotor", parent: "a" }], anims: [{ id: "s", part: "b", kind: "spin" }] };
    teacher.w.send(JSON.stringify({ t: "model3d", model: { ...model, parts: [{ id: "a", shape: "box", color: "javascript:x" }] } }));
    teacher.w.send(JSON.stringify({ t: "model3d", model }));
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(teacher.got.some((m) => m.t === "error" && /3D model not valid/.test(String(m.text))));
    assert.equal((student.got.filter((m) => m.t === "model3d").at(-1)?.model as { title: string }).title, "Loop machine");
    assert.equal((await (await fetch(`${base}/api/sessions/${session.id}/scene`)).json()).model3d.parts.length, 2);
    teacher.w.close(); student.w.close();
  } finally { srv.kill(); }
});

test("demo mode: with no key, lessons, 3D models and the buddy work from samples, free and never cached", async () => {
  const port = 9100 + Math.floor(Math.random() * 500), base = `http://localhost:${port}`, dir = mkdtempSync(join(tmpdir(), "lb-demo-"));
  const srv = spawn(process.execPath, ["server/index.ts"], { env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: dir, ADMIN_TOKEN: "t".repeat(20) }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise<void>((ok, fail) => { srv.stdout!.on("data", (d) => String(d).includes("LiveBoard on") && ok()); srv.on("exit", fail); });
    const { session, teacherKey } = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"consent":true}' })).json();
    const post = (path: string, b: object) => fetch(`${base}/api/sessions/${session.id}/${path}`, { method: "POST",
      headers: { "content-type": "application/json", "x-teacher-key": teacherKey }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const scene = await post("explain", { topic: "Volcanoes", level: "beginner" });
    assert.equal(scene.status, 200, JSON.stringify(scene.body));
    assert.equal(scene.body.provider, "demo"); assert.match(scene.body.scene.title, /Volcanoes/);
    assert.equal((await post("explain", { topic: "Volcanoes", level: "beginner" })).body.provider, "demo", "a demo lesson is never served from the cache");
    const model = await post("model", { topic: "Volcanoes", steps: ["a", "b"] });
    assert.equal(model.status, 200, JSON.stringify(model.body)); assert.ok(model.body.model3d.parts.length >= 4);
    const plan = await post("plan", { topic: "Volcanoes", level: "beginner", hours: 1 });
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    const buddy = await post("buddy", { question: "where do I click?", images: ["aGVsbG8="], size: { w: 1000, h: 500 } });
    assert.equal(buddy.status, 200, JSON.stringify(buddy.body));
    assert.deepEqual(buddy.body.answer.marks[0], { kind: "point", x: 500, y: 225, label: "Look here" }, "sample marks scale to the screen");
    const usage = await (await fetch(`${base}/api/admin/usage`, { headers: { authorization: `Bearer ${"t".repeat(20)}` } })).json();
    assert.equal(usage.rows.length, 0, "demo answers cost nothing and are not billed");
    assert.equal((await post("clip", { topic: "Volcanoes" })).body.status, "working", "demo: a free sample video, after a short wait");
    // the class notes: written when the lesson ends, kept on the student's link; a transcript rewrites them
    const sum = () => fetch(`${base}/api/sessions/${session.id}/summary`).then((r) => r.json());
    assert.equal((await post("notes", { text: "short" })).status, 400);
    assert.equal((await post("notes", { text: "The lecture was about magma, plates and pressure building under a volcano." })).body.notesStatus, "later");
    assert.equal((await post("end", {})).status, 200);
    let s = await sum();
    for (let i = 0; i < 50 && s.notesStatus !== "ready"; i++) { await new Promise((r) => setTimeout(r, 100)); s = await sum(); }
    assert.equal(s.notesStatus, "ready", JSON.stringify(s));
    assert.ok(s.notes.sections.length >= 1); assert.equal(s.transcript, undefined, "students never get the transcript");
    assert.equal((await post("notes", { text: "More of the lecture: eruptions, lava flows and the ash cloud afterwards." })).status, 202);
  } finally { srv.kill(); }
});

const DB = process.env.TEST_DATABASE_URL;
test("institutions mode: lessons need a live seat key, labs need a lesson", { skip: !DB && "set TEST_DATABASE_URL to run" }, async () => {
  const pg = (await import("pg")).default, { Tenants } = await import("../server/tenants.ts");
  const schema = `s_${Date.now().toString(36)}_${process.pid}`, admin = new pg.Client({ connectionString: DB });
  await admin.connect(); await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(DB!); url.searchParams.set("options", `-c search_path=${schema}`);
  const t = await Tenants.connect(url.toString());
  const port = 9600 + Math.floor(Math.random() * 300), base = `http://localhost:${port}`;
  const srv = spawn(process.execPath, ["server/index.ts"], { env: { PATH: process.env.PATH, PORT: String(port), AI_DEMO: "off", DATABASE_URL: url.toString(), SEAT_MAX_LIVE_SESSIONS: "1",
    DATA_DIR: mkdtempSync(join(tmpdir(), "lb-srv-")) }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await t.createInstitution({ slug: "uni-b", name: "University B", tier: "pilot", maxSeats: 1, monthlyTokenQuota: 100 });
    const seat = await t.issueSeat("uni-b", "seat 1") as { token: string };
    await new Promise<void>((ok, fail) => { srv.stdout!.on("data", (d) => String(d).includes("LiveBoard on") && ok()); srv.on("exit", fail); });
    const start = (token?: string) => fetch(`${base}/api/sessions`, { method: "POST", body: '{"consent":true}',
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    assert.equal((await (await fetch(`${base}/api/health`)).json()).institutions, true);
    assert.equal((await start()).status, 401);
    assert.equal((await start("lbs_" + "x".repeat(43))).status, 401);
    const ok = await start(seat.token);
    assert.equal(ok.status, 201);
    const { session, teacherKey } = await ok.json();
    assert.equal((await start(seat.token)).status, 429, "one live lesson per seat in this test");
    const lab = (b: object) => fetch(`${base}/api/labs/sql`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    assert.equal((await lab({ lab: "da/select-where", query: "SELECT 1" })).status, 403, "no anonymous labs in institutions mode");
    assert.equal((await lab({ lab: "da/select-where", query: "SELECT 1", session: session.id })).status, 200);
    await new Promise((r) => setTimeout(r, 200));
    const [r] = await t.report();
    assert.equal(r.sandbox_runs, 1);

    // AI-written lab: unknown until the teacher opens it; then students run it by id. Only the teacher may send one in full.
    const custom = { setup: "CREATE TABLE t (n INT); INSERT INTO t VALUES (7);", solution: "SELECT n FROM t;" };
    assert.equal((await lab({ custom, query: "SELECT 1", session: session.id })).status, 404, "students can't bring their own lab");
    const tlab = await fetch(`${base}/api/labs/sql`, { method: "POST", headers: { "content-type": "application/json", "x-teacher-key": teacherKey },
      body: JSON.stringify({ custom, query: "SELECT n FROM t", session: session.id }) });
    assert.equal((await tlab.json()).matchesReference, true);
    const w = new WebSocket(`ws://localhost:${port}/ws?session=${session.id}`);
    await new Promise((ok) => w.on("open", ok));
    w.send(JSON.stringify({ t: "join", role: "teacher", key: teacherKey }));
    w.send(JSON.stringify({ t: "lab", custom }));
    await new Promise((r) => setTimeout(r, 300));
    const opened = (await (await fetch(`${base}/api/sessions/${session.id}/scene`)).json()).lab;
    assert.match(opened.id, /^ai-[0-9a-f]{16}$/);
    assert.equal((await (await lab({ lab: opened.id, query: "SELECT n FROM t", session: session.id })).json()).matchesReference, true);
    w.close();

    const lib = (b?: object) => fetch(`${base}/api/sessions/${session.id}/library`, { method: b ? "POST" : "GET",
      headers: { "content-type": "application/json", "x-teacher-key": teacherKey }, ...(b ? { body: JSON.stringify(b) } : {}) });
    assert.equal((await lib({ lesson: { id: "nope" } })).status, 400);
    assert.equal((await lib({ lesson: { id: "ai-00000000000a", title: "Shared", minutes: 20, beats: [{ title: "a", say: ["x", "y"], lab: custom }] } })).status, 200);
    assert.deepEqual((await (await lib()).json()).map((x: { title: string }) => x.title), ["Shared"]);
    await t.setActive("uni-b", false);
    assert.equal((await start(seat.token)).status, 403);
  } finally {
    srv.kill(); await t.close();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end();
  }
});
