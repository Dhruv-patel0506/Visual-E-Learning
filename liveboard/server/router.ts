// Provider abstraction + router. One interface for every LLM; the router walks the configured providers in order,
// skipping any that are cooling down or over their daily budget, and moves on after an eligible failure.
// No retry loops: each provider is tried at most once per request. Keys stay here; nothing secret is logged.
import Anthropic from "@anthropic-ai/sdk";
import type { ProviderConfig } from "./config.ts";

/** `images`: base64 JPEGs sent with the user text (LiveBoard Buddy's screenshots). */
export interface CompletionRequest { system: string; user: string; maxTokens: number; temperature?: number; images?: string[]; role?: Role }
/** The jobs an admin can give to a preferred provider (admin page, "Who does what"). */
export const ROLES = ["buddy", "explain", "model3d"] as const;
export type Role = (typeof ROLES)[number];
export interface UsageEvent { provider: string; model: string; role: Role | "" | "voice"; tokensIn: number; tokensOut: number }
export interface Completion { text: string; tokensIn: number; tokensOut: number }
export type FailureKind = "rate_limit" | "transient" | "auth" | "bad_request" | "bad_output";

export class ProviderError extends Error {
  kind: FailureKind; retryAfterSec?: number; status?: number;
  constructor(kind: FailureKind, message: string, retryAfterSec?: number, status?: number) {
    super(message); this.kind = kind; this.retryAfterSec = retryAfterSec; this.status = status;
  }
}
export class AllProvidersFailed extends Error {
  attempts: { provider: string; kind: FailureKind | "skipped"; message: string }[];
  constructor(attempts: AllProvidersFailed["attempts"]) {
    super(attempts.length ? attempts.map((a) => `${a.provider}: ${a.kind}`).join(", ") : "no AI provider configured");
    this.attempts = attempts;
  }
}

export interface Provider { name: string; model: string; configured: boolean; dailyLimit: number; complete(r: CompletionRequest, timeoutMs: number): Promise<Completion> }
type Fetch = typeof fetch;

function classify(status: number, body: string, retryAfter: string | null): ProviderError {
  const ra = retryAfter && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) : undefined;
  const msg = `HTTP ${status}: ${body.replace(/\s+/g, " ").slice(0, 160)}`;
  if (status === 429) return new ProviderError("rate_limit", msg, ra, status);
  if (status === 401 || status === 403) return new ProviderError("auth", msg, undefined, status);
  if (status >= 500 || status === 408) return new ProviderError("transient", msg, ra, status);
  return new ProviderError("bad_request", msg, undefined, status);
}

async function call(fetchImpl: Fetch, url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const name = (e as Error).name;
    throw new ProviderError("transient", name === "TimeoutError" ? `timed out after ${timeoutMs} ms` : `network: ${(e as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw classify(res.status, text, res.headers.get("retry-after"));
  try { return JSON.parse(text); } catch { throw new ProviderError("bad_output", "response was not JSON"); }
}

/** Google Gemini (AI Studio key; for Vertex AI express keys set GEMINI_BASE_URL to the aiplatform publisher URL). */
export function geminiProvider(c: ProviderConfig, fetchImpl: Fetch = fetch): Provider {
  return {
    name: c.name, model: c.model, configured: !!c.apiKey, dailyLimit: c.dailyLimit,
    async complete(r, timeoutMs) {
      const data = await call(fetchImpl, `${c.baseUrl}/models/${encodeURIComponent(c.model)}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": c.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: r.system }] },
          contents: [{ role: "user", parts: [...(r.images ?? []).map((data) => ({ inlineData: { mimeType: "image/jpeg", data } })), { text: r.user }] }],
          generationConfig: { temperature: r.temperature ?? 0.3, maxOutputTokens: r.maxTokens, ...(c.jsonMode ? { responseMimeType: "application/json" } : {}) },
        }),
      }, timeoutMs) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }; promptFeedback?: { blockReason?: string } };
      const cand = data.candidates?.[0];
      const text = (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
      if (!text) throw new ProviderError("bad_output", `empty response${data.promptFeedback?.blockReason ? ` (blocked: ${data.promptFeedback.blockReason})` : cand?.finishReason ? ` (${cand.finishReason})` : ""}`);
      return { text, tokensIn: data.usageMetadata?.promptTokenCount ?? 0, tokensOut: data.usageMetadata?.candidatesTokenCount ?? 0 };
    },
  };
}

/** Any OpenAI-compatible chat API: Groq, OpenRouter, Cloudflare Workers AI (/ai/v1), and others. */
export function openAiProvider(c: ProviderConfig, fetchImpl: Fetch = fetch): Provider {
  return {
    name: c.name, model: c.model, configured: !!c.apiKey && !c.baseUrl.includes("/missing/"), dailyLimit: c.dailyLimit,
    async complete(r, timeoutMs) {
      const data = await call(fetchImpl, `${c.baseUrl}/chat/completions`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${c.apiKey}`, ...c.extraHeaders },
        body: JSON.stringify({
          model: c.model, ...(c.official // GPT-5/6 on api.openai.com: these replace max_tokens and temperature
            ? { max_completion_tokens: r.maxTokens + 2000, reasoning_effort: "low" } : { temperature: r.temperature ?? 0.3, max_tokens: r.maxTokens }),
          messages: [{ role: "system", content: r.system }, { role: "user", content: r.images?.length
            ? [...r.images.map((d) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${d}` } })), { type: "text", text: r.user }]
            : r.user }],
          ...(c.jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
      }, timeoutMs) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const text = data.choices?.[0]?.message?.content ?? "";
      if (!text) throw new ProviderError("bad_output", "empty response");
      return { text, tokensIn: data.usage?.prompt_tokens ?? 0, tokensOut: data.usage?.completion_tokens ?? 0 };
    },
  };
}

/** Anthropic Claude (default model: Claude Haiku 5.5) through the official SDK. The router owns fallback and cooldowns,
 *  so the SDK's own retries are off. No temperature: current Claude models reject non-default sampling values. */
export function anthropicProvider(c: ProviderConfig, fetchImpl: Fetch = fetch): Provider {
  const client = new Anthropic({ apiKey: c.apiKey || "unset", maxRetries: 0, fetch: fetchImpl, ...(c.baseUrl ? { baseURL: c.baseUrl } : {}) });
  return {
    name: c.name, model: c.model, configured: !!c.apiKey, dailyLimit: c.dailyLimit,
    async complete(r, timeoutMs) {
      let msg: Anthropic.Message;
      try {
        msg = await client.messages.create({
          model: c.model,
          max_tokens: r.maxTokens + 4000,            // headroom: adaptive thinking tokens count toward max_tokens
          output_config: { effort: "low" },          // structured JSON drafting, not deep reasoning; keeps it fast and cheap
          system: `${r.system}\n\nReply with the JSON object only.`,
          messages: [{ role: "user", content: r.images?.length
            ? [...r.images.map((data) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data } })), { type: "text" as const, text: r.user }]
            : r.user }],
        }, { timeout: timeoutMs });
      } catch (e) { throw anthropicError(e); }
      if (msg.stop_reason === "refusal") throw new ProviderError("bad_output", `refused${msg.stop_details?.category ? ` (${msg.stop_details.category})` : ""}`);
      if (msg.stop_reason === "max_tokens") throw new ProviderError("bad_output", "output cut off at max_tokens");
      const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      if (!text) throw new ProviderError("bad_output", "empty response");
      return { text, tokensIn: msg.usage.input_tokens, tokensOut: msg.usage.output_tokens };
    },
  };
}
function anthropicError(e: unknown): ProviderError {
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError("transient", "timed out");
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError("transient", `network: ${e.message}`);
  if (e instanceof Anthropic.APIError && typeof e.status === "number") {
    return classify(e.status, e.message, e.headers?.get("retry-after") ?? null); // 429 rate limit, 401/403 auth, 5xx/529 transient
  }
  return new ProviderError("transient", (e as Error).message);
}

export function makeProvider(c: ProviderConfig, fetchImpl: Fetch = fetch): Provider {
  if (c.kind === "anthropic") return anthropicProvider(c, fetchImpl);
  return c.kind === "gemini" ? geminiProvider(c, fetchImpl) : openAiProvider(c, fetchImpl);
}

interface Health {
  enabled: boolean; cooldownUntil: number; failures: number; lastError: string;
  day: string; requests: number; errors: number; tokensIn: number; tokensOut: number; latencyMs: number;
}

export class Router {
  private health = new Map<string, Health>();
  private providers: Provider[] = []; private now: () => number; private disabled: Set<string>;
  /** Per job, the providers to try first (in order); the rest follow in the usual order. */
  roles: Partial<Record<Role, string[]>> = {};
  /** Every completion the providers billed (also when the output was then rejected): for the cost report. */
  onUsage: (u: UsageEvent) => void = () => {};
  /** Why paid providers must not be called now (e.g. the monthly budget is reached), or "". The demo provider is free. */
  paused: () => string = () => "";
  constructor(providers: Provider[], disabled: Set<string> = new Set(), now: () => number = Date.now) {
    this.now = now; this.disabled = disabled; this.replace(providers);
  }

  /** New providers (keys changed on the admin page). Health and today's counts carry over for names that stay. */
  replace(providers: Provider[]) {
    this.providers = providers;
    for (const p of providers) if (!this.health.has(p.name)) this.health.set(p.name, { enabled: !this.disabled.has(p.name), cooldownUntil: 0, failures: 0,
      lastError: "", day: "", requests: 0, errors: 0, tokensIn: 0, tokensOut: 0, latencyMs: 0 });
  }

  private order(role?: Role): Provider[] {
    const first = (role && this.roles[role]) || [];
    const rank = (p: Provider) => { const i = first.findIndex((n) => p.name === n || p.name.startsWith(`${n}:`)); return i < 0 ? first.length : i; };
    return [...this.providers].sort((a, b) => rank(a) - rank(b)); // stable: ties keep the configured order
  }

  private today(h: Health) {
    const day = new Date(this.now()).toISOString().slice(0, 10); // provider free quotas mostly reset daily (UTC or PT)
    if (h.day !== day) Object.assign(h, { day, requests: 0, errors: 0, tokensIn: 0, tokensOut: 0 });
    return h;
  }

  /** Why a provider would be skipped right now, or "" if it's usable. */
  private unavailable(p: Provider): string {
    const h = this.today(this.health.get(p.name)!);
    if (!p.configured) return "no key";
    if (p.name !== "demo") { const why = this.paused(); if (why) return why; }
    if (!h.enabled) return "disabled";
    if (h.cooldownUntil > this.now()) return `cooling down ${Math.ceil((h.cooldownUntil - this.now()) / 1000)}s`;
    if (h.requests >= p.dailyLimit) return "daily budget used";
    return "";
  }

  get anyAvailable(): boolean { return this.providers.some((p) => !this.unavailable(p)); }

  /** Why no provider can take a request right now ("" when one can), in words a teacher can act on. */
  whyUnavailable(): string {
    if (this.anyAvailable) return "";
    const live = this.providers.filter((p) => p.configured && this.health.get(p.name)!.enabled);
    if (live.length && this.paused()) return this.paused();
    if (!live.length) return "No AI key is set on the server. Set GEMINI_API_KEY (or ANTHROPIC_API_KEY) in the server's environment.";
    const waits = live.map((p) => this.health.get(p.name)!.cooldownUntil - this.now()).filter((ms) => ms > 0);
    if (waits.length) return `The AI provider is busy right now (overloaded or rate-limited), not missing. Try again in ${Math.ceil(Math.min(...waits) / 1000)} s.`;
    return "Today's AI budget on this server is used up. It resets at midnight UTC.";
  }

  /** Calls providers in order until one returns output that `accept` approves (accept may throw bad_output). */
  async complete<T>(req: CompletionRequest, accept: (text: string) => T, timeoutMs: number): Promise<{ value: T; provider: string; model: string; completion: Completion }> {
    const attempts: AllProvidersFailed["attempts"] = [];
    for (const p of this.order(req.role)) {
      const why = this.unavailable(p);
      if (why) { attempts.push({ provider: p.name, kind: "skipped", message: why }); continue; }
      const h = this.health.get(p.name)!, started = this.now();
      h.requests++;
      try {
        const completion = await p.complete(req, timeoutMs);
        h.tokensIn += completion.tokensIn; h.tokensOut += completion.tokensOut;
        this.onUsage({ provider: p.name, model: p.model, role: req.role ?? "", tokensIn: completion.tokensIn, tokensOut: completion.tokensOut });
        h.latencyMs = this.now() - started;
        const value = accept(completion.text);
        h.failures = 0; h.lastError = "";
        return { value, provider: p.name, model: p.model, completion };
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError("bad_output", (e as Error).message);
        h.errors++; h.failures++; h.lastError = `${err.kind}: ${err.message}`.slice(0, 200);
        h.cooldownUntil = p.name === "demo" ? 0 : this.now() + this.cooldownMs(err, h.failures); // demo: a feature without a sample must not pause the rest
        attempts.push({ provider: p.name, kind: err.kind, message: err.message });
      }
    }
    throw new AllProvidersFailed(attempts);
  }

  private cooldownMs(e: ProviderError, failures: number): number {
    switch (e.kind) {
      case "rate_limit": return Math.min(600, e.retryAfterSec ?? 60) * 1000;      // respect Retry-After
      case "transient": return 15_000 * 2 ** Math.min(failures - 1, 2);           // 15 s, 30 s, then 60 s: a live class can't wait longer
      case "auth": return 15 * 60_000;                                            // wrong key: don't hammer it
      case "bad_request": return 60_000;
      case "bad_output": return failures >= 3 ? 120_000 : 0;                       // one bad answer isn't an outage
    }
  }

  setEnabled(name: string, enabled: boolean): boolean {
    const h = this.health.get(name);
    if (!h) return false;
    h.enabled = enabled; if (enabled) { h.cooldownUntil = 0; h.failures = 0; }
    return true;
  }

  /** Health and usage per provider. No keys, no prompts. */
  report() {
    return this.providers.map((p) => {
      const h = this.today(this.health.get(p.name)!);
      return { name: p.name, model: p.model, configured: p.configured, enabled: h.enabled, available: !this.unavailable(p),
        status: this.unavailable(p) || "ready", today: { requests: h.requests, errors: h.errors, tokensIn: h.tokensIn, tokensOut: h.tokensOut },
        dailyLimit: p.dailyLimit, lastError: h.lastError, lastLatencyMs: h.latencyMs };
    });
  }
}
