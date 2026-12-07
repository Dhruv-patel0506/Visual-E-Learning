import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clipConfig, Clips } from "../server/clips.ts";
import { testService } from "../server/keytest.ts";
import { Router } from "../server/router.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "voice-"));

test("Veo clips: submit, poll the operation, download with the key only from Google", async () => {
  assert.equal(clipConfig({})?.provider, undefined);
  assert.equal(clipConfig({ GEMINI_API_KEY: "g" })!.provider, "veo", "Veo Fast on the Gemini key by default");
  assert.equal(clipConfig({ GEMINI_API_KEY: "g", VIDEO_PROVIDER: "veo" })!.provider, "veo");
  assert.equal(clipConfig({ GEMINI_API_KEY: "g", VEO_MODEL: "m", HIGGSFIELD_API_KEY: "a", HIGGSFIELD_API_SECRET: "b" })!.provider, "higgsfield");
  const seen: { url: string; key?: string }[] = []; let polls = 0;
  const f = (async (url: string, init: RequestInit = {}) => {
    seen.push({ url, key: (init.headers as Record<string, string> | undefined)?.["x-goog-api-key"] });
    if (url.endsWith(":predictLongRunning")) return new Response(JSON.stringify({ name: "models/veo-x/operations/op1" }));
    if (url.endsWith("/operations/op1")) return new Response(JSON.stringify(++polls < 2 ? { done: false }
      : { done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: "https://cdn.other/v.mp4" } }] } } }));
    return new Response(new Uint8Array([1]));
  }) as typeof fetch;
  const router = new Router([]), clips = new Clips(tmp(), f, 1), cfg = { ...clipConfig({ GEMINI_API_KEY: "gk", VIDEO_PROVIDER: "veo", VEO_MODEL: "veo-x" })!, baseUrl: "https://g.test/v1beta" };
  clips.start("Tides", cfg, router);
  for (let i = 0; i < 200 && clips.state("tides")?.status !== "ready"; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(clips.state("tides")?.status, "ready");
  assert.equal(seen[0].url, "https://g.test/v1beta/models/veo-x:predictLongRunning");
  assert.equal(seen[0].key, "gk");
  assert.equal(seen.at(-1)!.url, "https://cdn.other/v.mp4");
  assert.equal(seen.at(-1)!.key, undefined, "the Gemini key is never sent to another host");
});

test("key tests: report what works, list video models, catch bad keys", async () => {
  const f = (async (url: string) => {
    if (url.includes("generativelanguage")) return new Response(JSON.stringify({ models: [{ name: "models/veo-9", supportedGenerationMethods: ["predictLongRunning"] }, { name: "models/gemini-x", supportedGenerationMethods: ["generateContent"] }] }));
    if (url.includes("higgsfield")) return new Response("", { status: 401 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const veo = await testService("veo", { GEMINI_API_KEY: "k" }, f);
  assert.equal(veo.ok, false); assert.match(veo.detail, /veo-9/); assert.doesNotMatch(veo.detail, /gemini-x/);
  assert.equal((await testService("veo", { GEMINI_API_KEY: "k", VEO_MODEL: "veo-9" }, f)).ok, true);
  assert.match((await testService("higgsfield", { HIGGSFIELD_API_KEY: "a", HIGGSFIELD_API_SECRET: "b" }, f)).detail, /rejected/);
  assert.equal((await testService("nope", {}, f)).ok, false);
});

test("AI key tests are free: they list models and never generate", async () => {
  const seen: string[] = [];
  const f = (async (url: string) => { seen.push(url);
    if (url.startsWith("https://api.anthropic.com/v1/models")) return new Response(JSON.stringify({ data: [{ id: "claude-haiku-5-5" }, { id: "claude-sonnet-5-5" }] }));
    if (url.includes("generativelanguage")) return new Response(JSON.stringify({ models: [{ name: "models/gemini-9" }] }));
    return new Response("", { status: 401 });
  }) as typeof fetch;
  assert.equal((await testService("anthropic", { ANTHROPIC_API_KEY: "k" }, f)).ok, true);
  const g = await testService("gemini", { GEMINI_API_KEY: "k" }, f);
  assert.equal(g.ok, false); assert.match(g.detail, /gemini-9/, "says which models the key can use instead");
  assert.match((await testService("openai", { OPENAI_API_KEY: "k" }, f)).detail, /401 \(the key is wrong/);
  assert.ok(seen.every((u) => !/generateContent|messages$|chat\/completions/.test(u)), "no paid endpoint is ever called");
});
