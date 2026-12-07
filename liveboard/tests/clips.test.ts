import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clips, clipKey, type ClipConfig } from "../server/clips.ts";
import { Ledger, Settings } from "../server/admin.ts";
import { Router } from "../server/router.ts";

const cfg: ClipConfig = { provider: "higgsfield", keyId: "id1", secret: "sec1", path: "bytedance/seedance-2.0/text-to-video", seconds: 5, resolution: "720p", baseUrl: "https://hf.test" };
const router = new Router([{ name: "gemini", model: "m", configured: true, dailyLimit: 9,
  async complete() { return { text: "A slow orbit around a beating human heart, cutaway, documentary lighting.", tokensIn: 1, tokensOut: 1 }; } }]);
const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(f(), "timed out"); };

function fakeHiggsfield(final: object) {
  const seen: { url: string; init?: RequestInit }[] = []; let polls = 0;
  const f = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    if (url === `https://hf.test/${cfg.path}`) return new Response(JSON.stringify({ request_id: "r1", status: "queued" }));
    if (url === "https://hf.test/requests/r1/status") return new Response(JSON.stringify(++polls < 2 ? { status: "in_progress" } : final));
    if (url === "https://cdn.test/v.mp4") return new Response(new Uint8Array([1, 2, 3]));
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
  return { f, seen };
}

test("a clip is submitted, polled, saved once per topic and billed by the second", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clips-")), hf = fakeHiggsfield({ status: "completed", video: { url: "https://cdn.test/v.mp4" } });
  const clips = new Clips(dir, hf.f, 1), ledger = new Ledger(join(dir, "u.json"));
  clips.onUsage = (u) => ledger.add(u);
  assert.equal(clips.start("The Heart", cfg, router).status, "working");
  await until(() => clips.state("the heart ")?.status === "ready"); // same topic, any case or spacing
  assert.deepEqual(clips.state("The Heart"), { status: "ready", url: `/clips/${clipKey("the heart")}.mp4` });
  assert.deepEqual([...readFileSync(join(dir, `${clipKey("the heart")}.mp4`))], [1, 2, 3]);
  const sub = hf.seen[0], h = sub.init!.headers as Record<string, string>;
  assert.equal(h.authorization, "Key id1:sec1");
  assert.ok(h["idempotency-key"]);
  assert.match(JSON.parse(String(sub.init!.body)).prompt, /heart/);
  const n = hf.seen.length; clips.start("the heart", cfg, router); // reused: no second Higgsfield call
  assert.equal(hf.seen.length, n);
  const r = ledger.report(new Date().toISOString().slice(0, 7), new Settings(join(dir, "a.json")).value).rows[0];
  assert.equal(r.seconds, 5); assert.equal(r.costUsd, 1.25); // 5 s × $0.25
  ledger.flush();
});

test("a refused clip fails with a clear reason and can be tried again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clips-")), clips = new Clips(dir, fakeHiggsfield({ status: "nsfw" }).f, 1);
  clips.start("x topic", cfg, router);
  await until(() => clips.state("x topic")?.status === "failed");
  assert.match((clips.state("x topic") as { error: string }).error, /content filter/);
  const bad = new Clips(mkdtempSync(join(tmpdir(), "clips-")), (async () => new Response("", { status: 401 })) as typeof fetch, 1);
  bad.start("y", cfg, router);
  await until(() => bad.state("y")?.status === "failed");
  assert.match((bad.state("y") as { error: string }).error, /rejected the key/);
});
