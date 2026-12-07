import { test } from "node:test";
import assert from "node:assert/strict";
import { Router, ProviderError, AllProvidersFailed, anthropicProvider, geminiProvider, openAiProvider, type Provider } from "../server/router.ts";
import { acceptPlan, Planner, PlanCache, buildUserPrompt } from "../server/planner.ts";

const GOOD = JSON.stringify({ schemaVersion: "1", decision: "new", topic: "Cells", summary: "s", ops: [{ op: "add", object: { id: "c", type: "cell" } }] });
const req = { system: "s", user: "u", maxTokens: 100 };

function fake(name: string, behave: () => string | Error, dailyLimit = 100): Provider & { calls: number } {
  return { name, model: `${name}-m`, configured: true, dailyLimit, calls: 0,
    async complete() { this.calls++; const r = behave(); if (r instanceof Error) throw r; return { text: r, tokensIn: 10, tokensOut: 5 }; } };
}
const clock = () => { let t = 1_700_000_000_000; return { now: () => t, add: (ms: number) => { t += ms; } }; };

test("falls back to the next provider on rate limit and honours Retry-After", async () => {
  const c = clock();
  const a = fake("a", () => new ProviderError("rate_limit", "429", 30)), b = fake("b", () => GOOD);
  const r = new Router([a, b], new Set(), c.now);
  assert.equal((await r.complete(req, acceptPlan, 1000)).provider, "b");
  await r.complete(req, acceptPlan, 1000);
  assert.equal(a.calls, 1, "a is cooling down, not retried");
  c.add(31_000);
  await r.complete(req, acceptPlan, 1000);
  assert.equal(a.calls, 2, "a is tried again after Retry-After");
});

test("auth failures cool down for 15 minutes; transient back off exponentially", async () => {
  const c = clock();
  const bad = fake("bad", () => new ProviderError("auth", "401")), flaky = fake("flaky", () => new ProviderError("transient", "503")), ok = fake("ok", () => GOOD);
  const r = new Router([bad, flaky, ok], new Set(), c.now);
  await r.complete(req, acceptPlan, 1000);
  c.add(16_000); await r.complete(req, acceptPlan, 1000);   // flaky retried after 15 s, fails again -> 30 s
  c.add(16_000); await r.complete(req, acceptPlan, 1000);
  assert.deepEqual([bad.calls, flaky.calls], [1, 2]);
  c.add(15 * 60_000); await r.complete(req, acceptPlan, 1000);
  assert.equal(bad.calls, 2);
});

test("invalid model output moves on to the next provider", async () => {
  const junk = fake("junk", () => "sorry, I can't do JSON"), ok = fake("ok", () => GOOD);
  const out = await new Router([junk, ok]).complete(req, acceptPlan, 1000);
  assert.equal(out.provider, "ok");
  assert.equal(out.value.plan.topic, "Cells");
});

test("daily budget and disabled providers are skipped; all failing raises AllProvidersFailed", async () => {
  const a = fake("a", () => GOOD, 1), b = fake("b", () => GOOD);
  const r = new Router([a, b], new Set(["b"]));
  await r.complete(req, acceptPlan, 1000);
  await assert.rejects(r.complete(req, acceptPlan, 1000), (e) => e instanceof AllProvidersFailed && /daily budget/.test(JSON.stringify(e.attempts)));
  assert.equal(r.anyAvailable, false);
  r.setEnabled("b", true);
  assert.equal((await r.complete(req, acceptPlan, 1000)).provider, "b");
  assert.ok(!JSON.stringify(r.report()).includes("key"), "report has no secrets");
});

test("provider adapters: request shape, error classification, no key in errors", async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(JSON.stringify(body), { status, headers }); }) as unknown as typeof fetch;
  const cfg = { name: "gemini", kind: "gemini" as const, apiKey: "SECRET", model: "m", baseUrl: "https://g", dailyLimit: 1, jsonMode: true };
  const g = geminiProvider(cfg, respond(200, { candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: GOOD }] } }] }));
  assert.equal((await g.complete(req, 1000)).text, GOOD);
  assert.equal(seen!.url, "https://g/models/m:generateContent");
  assert.equal((seen!.init.headers as Record<string, string>)["x-goog-api-key"], "SECRET");
  const limited = openAiProvider({ ...cfg, name: "groq", kind: "openai" }, respond(429, { error: "slow down" }, { "retry-after": "12" }));
  await assert.rejects(limited.complete(req, 1000), (e) => e instanceof ProviderError && e.kind === "rate_limit" && e.retryAfterSec === 12 && !e.message.includes("SECRET"));
  const down = openAiProvider({ ...cfg, kind: "openai" }, respond(503, {}));
  await assert.rejects(down.complete(req, 1000), (e) => e instanceof ProviderError && e.kind === "transient");
  const slow = openAiProvider({ ...cfg, kind: "openai" }, (async (_u: string, init: RequestInit) => new Promise((_, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason)))) as unknown as typeof fetch);
  const keepAlive = setTimeout(() => {}, 1000); // AbortSignal.timeout doesn't hold the event loop open by itself
  await assert.rejects(slow.complete(req, 50), (e) => e instanceof ProviderError && e.kind === "transient" && /timed out/.test(e.message));
  clearTimeout(keepAlive);
});

test("acceptPlan strips fences, rejects garbage", () => {
  assert.equal(acceptPlan("```json\n" + GOOD + "\n```").plan.topic, "Cells");
  assert.throws(() => acceptPlan("no"), (e) => e instanceof ProviderError && e.kind === "bad_output");
  assert.throws(() => acceptPlan(JSON.stringify({ schemaVersion: "1", decision: "new", ops: [{ op: "add", object: { type: "nope" } }] })), /invalid/);
});

test("planner caches fresh 'new' scenes and never caches redraws", async () => {
  const p = fake("p", () => GOOD);
  const planner = new Planner(new Router([p]), new PlanCache());
  const ctx = { subject: "bio", summary: "", concepts: [], board: "(empty board)" };
  await planner.plan("auto", "the plant cell has a wall", ctx);
  const again = await planner.plan("auto", "the plant cell has a wall", ctx);
  assert.equal(again.cached, true); assert.equal(p.calls, 1);
  await planner.plan("redraw", "the plant cell has a wall", ctx, "bigger");
  assert.equal(p.calls, 2);
  assert.ok(buildUserPrompt("auto", "x".repeat(5000), ctx).length < 3500, "prompt stays bounded");
});

test("anthropic adapter (official SDK): request shape, stop reasons, error classification", async () => {
  const seen: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    (async (url: string | URL, init: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
    }) as unknown as typeof fetch;
  const msg = (stop: string, text: string) => ({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: stop,
    content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }], usage: { input_tokens: 10, output_tokens: 20 } });
  const cfg = { name: "anthropic", kind: "anthropic" as const, apiKey: "SECRET", model: "claude-haiku-5-5", baseUrl: "https://a.example", dailyLimit: 1, jsonMode: true };
  const ok = anthropicProvider(cfg, respond(200, msg("end_turn", GOOD)));
  const out = await ok.complete(req, 1000);
  assert.deepEqual([out.text, out.tokensIn, out.tokensOut], [GOOD, 10, 20], "thinking blocks are skipped; text is returned");
  assert.equal(seen[0].url, "https://a.example/v1/messages");
  assert.ok([seen[0].headers.get("x-api-key"), seen[0].headers.get("authorization")].some((v) => v?.includes("SECRET")), "key sent in an auth header");
  assert.equal(seen[0].body.model, "claude-haiku-5-5");
  assert.equal(seen[0].body.temperature, undefined, "no sampling parameters");
  assert.ok((seen[0].body.max_tokens as number) > req.maxTokens, "headroom for thinking");
  await assert.rejects(anthropicProvider(cfg, respond(200, msg("max_tokens", "{\"partial"))).complete(req, 1000), (e) => e instanceof ProviderError && e.kind === "bad_output");
  await assert.rejects(anthropicProvider(cfg, respond(200, { ...msg("refusal", ""), stop_details: { type: "refusal", category: "cyber" } })).complete(req, 1000),
    (e) => e instanceof ProviderError && e.kind === "bad_output" && /refused/.test(e.message));
  await assert.rejects(anthropicProvider(cfg, respond(429, { type: "error", error: { type: "rate_limit_error", message: "slow" } }, { "retry-after": "30" })).complete(req, 1000),
    (e) => e instanceof ProviderError && e.kind === "rate_limit" && e.retryAfterSec === 30 && !e.message.includes("SECRET"));
  await assert.rejects(anthropicProvider(cfg, respond(529, { type: "error", error: { type: "overloaded_error", message: "busy" } })).complete(req, 1000),
    (e) => e instanceof ProviderError && e.kind === "transient");
  await assert.rejects(anthropicProvider(cfg, respond(401, { type: "error", error: { type: "authentication_error", message: "bad key" } })).complete(req, 1000),
    (e) => e instanceof ProviderError && e.kind === "auth");
  assert.equal(anthropicProvider({ ...cfg, apiKey: "" }).configured, false);
});

test("says 'busy, try again in N s' when keys are set but cooling down, and 'no key' only when none is set", async () => {
  const c = clock(), flaky = fake("flaky", () => new ProviderError("transient", "503"));
  const r = new Router([flaky], new Set(), c.now);
  assert.equal(r.whyUnavailable(), "");
  await assert.rejects(r.complete(req, acceptPlan, 1000), AllProvidersFailed);
  assert.match(r.whyUnavailable(), /busy.*not missing.*15 s/);
  c.add(15_001); assert.equal(r.whyUnavailable(), "");
  const none = new Router([{ ...fake("x", () => GOOD), configured: false }]);
  assert.match(none.whyUnavailable(), /No AI key is set/);
});

test("a Gemini fallback model is its own provider, tried after the main one", async () => {
  process.env.GEMINI_API_KEY = "k"; process.env.AI_PROVIDERS = "gemini"; delete process.env.GEMINI_FALLBACK_MODELS;
  const { config } = await import(`../server/config.ts?fallback=${Date.now()}`);
  assert.deepEqual(config.providers.map((p: { name: string; model: string }) => [p.name, p.model]),
    [["gemini", "gemini-3.5-flash-lite"], ["gemini:gemini-3.5-flash", "gemini-3.5-flash"]]);
  assert.deepEqual(config.providers.map((p: { dailyLimit: number }) => p.dailyLimit), [200, 200], "one key, one daily budget");
  process.env.AI_DISABLED = "gemini";
  const off = (await import(`../server/config.ts?off=${Date.now()}`)).config;
  assert.deepEqual(off.providers.map((p: { name: string }) => p.name), ["gemini"], "disabling gemini disables its backups");
  delete process.env.AI_DISABLED;
});
