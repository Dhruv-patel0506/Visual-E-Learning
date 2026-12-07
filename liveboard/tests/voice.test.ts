import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Voice, voiceConfig } from "../server/voice.ts";
import { clipConfig, Clips } from "../server/clips.ts";
import { testService } from "../server/keytest.ts";
import { Router } from "../server/router.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "voice-"));

test("studio voice: picks the provider, speaks once per sentence, bills characters", async () => {
  assert.equal(voiceConfig({}), null);
  assert.equal(voiceConfig({ ELEVENLABS_API_KEY: "e", VOICE_PROVIDER: "browser" }), null);
  assert.equal(voiceConfig({ ELEVENLABS_API_KEY: "e", GOOGLE_TTS_API_KEY: "g" })!.provider, "elevenlabs");
  assert.equal(voiceConfig({ ELEVENLABS_API_KEY: "e", GOOGLE_TTS_API_KEY: "g", VOICE_PROVIDER: "google" })!.provider, "google");
  const seen: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { seen.push({ url, init });
    return url.includes("elevenlabs") ? new Response(new Uint8Array([7, 7])) : new Response(JSON.stringify({ audioContent: Buffer.from([9]).toString("base64") })); }) as typeof fetch;
  const v = new Voice(tmp(), f), billed: number[] = []; v.onUsage = (u) => billed.push(u.chars);
  const eleven = voiceConfig({ ELEVENLABS_API_KEY: "ekey" })!;
  assert.deepEqual([...(await v.speak("Hello class.", eleven)).mp3], [7, 7]);
  assert.equal((await v.speak("Hello class.", eleven)).cached, true, "the same sentence is free the second time");
  assert.equal(seen.length, 1);
  assert.equal((seen[0].init.headers as Record<string, string>)["xi-api-key"], "ekey");
  assert.match(seen[0].url, /\/v1\/text-to-speech\/21m00Tcm4TlvDq8Ikwm\?/);
  const g = await v.speak("Hello class.", voiceConfig({ GOOGLE_TTS_API_KEY: "gkey" })!);
  assert.deepEqual([...g.mp3], [9]);
  assert.equal(JSON.parse(String(seen[1].init.body)).voice.languageCode, "en-US");
  assert.deepEqual(billed, [12, 12]);
  const bad = new Voice(tmp(), (async () => new Response("no", { status: 401 })) as typeof fetch);
  await assert.rejects(bad.speak("x", eleven), /rejected the key/);
});

test("Veo clips: submit, poll the operation, download with the key only from Google", async () => {
  assert.equal(clipConfig({ GEMINI_API_KEY: "g" }), null, "Veo is opt-in (it costs per second)");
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

test("key tests: report what works, list voices and video models, catch bad keys", async () => {
  const f = (async (url: string) => {
    if (url.includes("elevenlabs")) return new Response(JSON.stringify({ voices: [{ voice_id: "v1", name: "Ana" }] }));
    if (url.includes("generativelanguage")) return new Response(JSON.stringify({ models: [{ name: "models/veo-9", supportedGenerationMethods: ["predictLongRunning"] }, { name: "models/gemini-x", supportedGenerationMethods: ["generateContent"] }] }));
    if (url.includes("higgsfield")) return new Response("", { status: 401 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const e = await testService("elevenlabs", { ELEVENLABS_API_KEY: "k" }, f);
  assert.equal(e.ok, true); assert.match(e.detail, /Ana \(v1\)/);
  const veo = await testService("veo", { GEMINI_API_KEY: "k" }, f);
  assert.equal(veo.ok, false); assert.match(veo.detail, /veo-9/); assert.doesNotMatch(veo.detail, /gemini-x/);
  assert.equal((await testService("veo", { GEMINI_API_KEY: "k", VEO_MODEL: "veo-9" }, f)).ok, true);
  assert.match((await testService("higgsfield", { HIGGSFIELD_API_KEY: "a", HIGGSFIELD_API_SECRET: "b" }, f)).detail, /rejected/);
  assert.equal((await testService("google-tts", {}, f)).ok, false);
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
