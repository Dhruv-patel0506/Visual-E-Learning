import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeyStore, Ledger, Settings, toCsv } from "../server/admin.ts";
import { openAiProvider, Router, type Provider } from "../server/router.ts";

const dir = () => mkdtempSync(join(tmpdir(), "lb-admin-"));
const SECRET = "x".repeat(40);

test("keys entered on the admin page are stored encrypted and need KEYS_SECRET", () => {
  const f = join(dir(), "keys.enc"), ks = new KeyStore(f, SECRET);
  ks.save({ ANTHROPIC_API_KEY: "sk-ant-SECRETVALUE", OPENAI_MODEL: "gpt-6.1-sol" });
  assert.ok(!readFileSync(f, "utf8").includes("SECRETVALUE"), "not readable on disk");
  assert.deepEqual(new KeyStore(f, SECRET).load(), { ANTHROPIC_API_KEY: "sk-ant-SECRETVALUE", OPENAI_MODEL: "gpt-6.1-sol" });
  assert.deepEqual(ks.save({ OPENAI_MODEL: "" }), { ANTHROPIC_API_KEY: "sk-ant-SECRETVALUE" }, "empty clears one");
  assert.throws(() => new KeyStore(f, "y".repeat(40)).load(), "another secret cannot read it");
  assert.throws(() => ks.save({ PATH: "/evil" }), /Unknown setting/);
  assert.throws(() => ks.save({ GEMINI_API_KEY: "two words" }), /no spaces/);
  assert.throws(() => new KeyStore(join(dir(), "k"), "short").save({ GEMINI_API_KEY: "k" }), /KEYS_SECRET/);
});

test("who does what: a job tries its providers first; usage is reported for billing", async () => {
  const calls: string[] = [], used: string[] = [];
  const p = (name: string): Provider => ({ name, model: `${name}-m`, configured: true, dailyLimit: 99,
    async complete() { calls.push(name); return { text: "{}", tokensIn: 1000, tokensOut: 100 }; } });
  const r = new Router([p("gemini"), p("anthropic"), p("openai")]);
  r.onUsage = (u) => used.push(`${u.provider}/${u.role}`);
  r.roles = { buddy: ["anthropic"], explain: ["openai", "gemini"] };
  await r.complete({ system: "s", user: "u", maxTokens: 10, role: "buddy" }, (t) => t, 1000);
  await r.complete({ system: "s", user: "u", maxTokens: 10, role: "explain" }, (t) => t, 1000);
  await r.complete({ system: "s", user: "u", maxTokens: 10 }, (t) => t, 1000);
  assert.deepEqual(calls, ["anthropic", "openai", "gemini"]);
  assert.deepEqual(used, ["anthropic/buddy", "openai/explain", "gemini/"]);
  const s = new Settings(join(dir(), "admin.json"));
  assert.throws(() => s.update({ roles: { buddy: ["nobody"] } }, ["gemini"]), /unknown/);
  assert.throws(() => s.update({ prices: { m: [-1, 2] } }, []), /USD/);
  assert.equal(s.update({ markup: 2 }, []).markup, 2);
});

test("the ledger turns tokens into cost and a charge with the markup", () => {
  const f = join(dir(), "usage.json"), l = new Ledger(f, () => new Date("2026-12-07T10:00:00Z"));
  for (let i = 0; i < 4; i++) l.add({ provider: "anthropic", model: "claude-haiku-5-5", role: "buddy", tokensIn: 250_000, tokensOut: 50_000 });
  l.add({ provider: "groq", model: "llama", role: "explain", tokensIn: 5, tokensOut: 5 });
  l.flush();
  const s = new Settings(join(dir(), "admin.json")).value; s.markup = 1.5;
  const rep = new Ledger(f).report("2026-12", s);
  assert.deepEqual(rep.rows[0], { provider: "anthropic", model: "claude-haiku-5-5", role: "buddy", requests: 4, tokensIn: 1_000_000, tokensOut: 200_000,
    priced: true, costUsd: 0.2, chargeUsd: 0.3 }, "1M in x $0.10 + 0.2M out x $0.50 = $0.20");
  assert.equal(rep.rows[1].priced, false, "unknown model flagged, costs 0");
  assert.deepEqual(rep.total, { requests: 5, tokensIn: 1_000_005, tokensOut: 200_005, costUsd: 0.2, chargeUsd: 0.3 });
  assert.equal(toCsv([{ a: "=SUM(A1)", b: 'x,"y"' }]), `a,b\n'=SUM(A1),"x,""y"""\n`, "no spreadsheet formulas");
});

test("GPT-6 on api.openai.com gets max_completion_tokens and low reasoning effort", async () => {
  let body: Record<string, unknown> = {};
  const f = (async (_u: string, init: RequestInit) => { body = JSON.parse(String(init.body)); return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 }); }) as unknown as typeof fetch;
  const c = { name: "openai", kind: "openai" as const, apiKey: "k", model: "gpt-6-sol", baseUrl: "https://api.openai.com/v1", dailyLimit: 1, jsonMode: true };
  await openAiProvider({ ...c, official: true }, f).complete({ system: "s", user: "u", maxTokens: 100, temperature: 0.5 }, 1000);
  assert.deepEqual([body.max_completion_tokens, body.reasoning_effort, body.max_tokens, body.temperature], [2100, "low", undefined, undefined]);
  await openAiProvider(c, f).complete({ system: "s", user: "u", maxTokens: 100 }, 1000);
  assert.deepEqual([body.max_tokens, body.temperature], [100, 0.3], "other OpenAI-compatible services unchanged");
});

test("monthly budget: paid providers pause at the cap, with a clear reason; demo stays free", async () => {
  const p = (name: string): Provider => ({ name, model: "m", configured: true, dailyLimit: 99, async complete() { return { text: "ok", tokensIn: 1, tokensOut: 1 }; } });
  const r = new Router([p("gemini")]);
  let spent = 0; r.paused = () => (spent >= 5 ? "budget used" : "");
  assert.equal((await r.complete({ system: "s", user: "u", maxTokens: 1 }, (t) => t, 1000)).value, "ok");
  spent = 5;
  await assert.rejects(r.complete({ system: "s", user: "u", maxTokens: 1 }, (t) => t, 1000));
  assert.equal(r.whyUnavailable(), "budget used");
  const d = new Router([p("demo")]); d.paused = () => "budget used";
  assert.equal((await d.complete({ system: "s", user: "u", maxTokens: 1 }, (t) => t, 1000)).value, "ok");
  const s = new Settings(join(dir(), "a.json"));
  assert.throws(() => s.update({ budgetUsd: -1 }, []), /budgetUsd/);
  assert.throws(() => s.update({ demo: "maybe" }, []), /demo/);
  assert.deepEqual([s.update({ budgetUsd: 50, demo: "on" }, []).budgetUsd, s.value.demo], [50, "on"]);
});
