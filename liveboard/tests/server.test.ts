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
  const srv = spawn(process.execPath, ["server/index.ts"], { env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "lb-srv-")) }, stdio: ["ignore", "pipe", "pipe"] });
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
    assert.equal((await fetch(`${base}/api/health`)).status, 200, "server is still up");
  } finally { srv.kill(); }
});
