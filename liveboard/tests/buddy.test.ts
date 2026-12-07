import { test } from "node:test";
import assert from "node:assert/strict";
import { anthropicProvider, geminiProvider, openAiProvider } from "../server/router.ts";
import { buddyPrompt, classContext, parseBuddyRequest } from "../server/buddy.ts";
import { emptyScene } from "../shared/scene.ts";

const IMG = "/9j/4AAQSkZJRg==";

test("buddy request: validated, defaults filled, junk refused", () => {
  const r = parseBuddyRequest({ question: " where is the run button? ", images: [IMG] });
  assert.ok(typeof r !== "string");
  assert.equal(r.question, "where is the run button?");
  assert.deepEqual([r.history, r.system], [[], ""]);
  assert.match(parseBuddyRequest({ question: "" }) as string, /question/);
  assert.match(parseBuddyRequest({ question: "q", images: ["not base64!"] }) as string, /base64/);
  assert.match(parseBuddyRequest({ question: "q", images: Array(5).fill(IMG) }) as string, /images/);
  assert.match(parseBuddyRequest({ question: "q", apiKey: "x" }) as string, /Invalid/, "unknown fields refused");
});

test("buddy prompt carries the class context and the conversation", () => {
  const ctx = classContext({ subject: "Python", scene: emptyScene(),
    explain: { scene: { title: "Loops", steps: [{ say: "s", focus: [], title: "for loops", key: "A for loop repeats." }], elements: [], dropped: 0 } as never, step: 0 } });
  assert.match(ctx, /live class on "Python"/);
  assert.match(ctx, /"Loops", now at "for loops": A for loop repeats\./);
  const r = parseBuddyRequest({ question: "why?", system: "Point with [POINT:x,y:label].", history: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }] });
  assert.ok(typeof r !== "string");
  const p = buddyPrompt(r, ctx);
  assert.match(p.system, /^Point with \[POINT/);
  assert.match(p.system, /CLASS CONTEXT[\s\S]*Python/);
  assert.equal(p.user, "Conversation so far:\nStudent: hi\nYou: hello\n\nStudent now: why?");
});

test("adapters send screenshots as images and plain requests skip JSON mode", async () => {
  const bodies: Record<string, unknown>[] = [];
  const respond = (body: unknown) => (async (_u: string | URL, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const req = { system: "sys", user: "where?", maxTokens: 100, images: [IMG], plain: true };
  const base = { apiKey: "K", model: "m", baseUrl: "https://x", dailyLimit: 1, jsonMode: true };

  await geminiProvider({ ...base, name: "gemini", kind: "gemini" }, respond({ candidates: [{ content: { parts: [{ text: "there" }] } }] })).complete(req, 1000);
  const g = bodies.pop() as { contents: { parts: unknown[] }[]; generationConfig: Record<string, unknown> };
  assert.deepEqual(g.contents[0].parts, [{ inlineData: { mimeType: "image/jpeg", data: IMG } }, { text: "where?" }]);
  assert.equal(g.generationConfig.responseMimeType, undefined);

  await openAiProvider({ ...base, name: "groq", kind: "openai" }, respond({ choices: [{ message: { content: "there" } }] })).complete(req, 1000);
  const o = bodies.pop() as { messages: { content: unknown }[]; response_format?: unknown };
  assert.deepEqual(o.messages[1].content, [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${IMG}` } }, { type: "text", text: "where?" }]);
  assert.equal(o.response_format, undefined);

  await anthropicProvider({ ...base, name: "anthropic", kind: "anthropic" }, respond({ id: "m", type: "message", role: "assistant", model: "m",
    stop_reason: "end_turn", content: [{ type: "text", text: "there" }], usage: { input_tokens: 1, output_tokens: 1 } })).complete(req, 1000);
  const a = bodies.pop() as { system: string; messages: { content: { type: string }[] }[] };
  assert.equal(a.system, "sys", "no JSON instruction in plain mode");
  assert.deepEqual(a.messages[0].content.map((c) => c.type), ["image", "text"]);
});
