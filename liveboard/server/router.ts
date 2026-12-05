// Provider abstraction + router. One interface for every LLM; the router walks the configured providers in order,
// skipping any that are cooling down or over their daily budget, and moves on after an eligible failure.
// No retry loops: each provider is tried at most once per request. Keys stay here; nothing secret is logged.
import type { ProviderConfig } from "./config.ts";

export interface CompletionRequest { system: string; user: string; maxTokens: number; temperature?: number }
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
          contents: [{ role: "user", parts: [{ text: r.user }] }],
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
          model: c.model, temperature: r.temperature ?? 0.3, max_tokens: r.maxTokens,
          messages: [{ role: "system", content: r.system }, { role: "user", content: r.user }],
          ...(c.jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
      }, timeoutMs) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const text = data.choices?.[0]?.message?.content ?? "";
      if (!text) throw new ProviderError("bad_output", "empty response");
      return { text, tokensIn: data.usage?.prompt_tokens ?? 0, tokensOut: data.usage?.completion_tokens ?? 0 };
    },
  };
}

export function makeProvider(c: ProviderConfig, fetchImpl: Fetch = fetch): Provider {
  return c.kind === "gemini" ? geminiProvider(c, fetchImpl) : openAiProvider(c, fetchImpl);
}

interface Health {
  enabled: boolean; cooldownUntil: number; failures: number; lastError: string;
  day: string; requests: number; errors: number; tokensIn: number; tokensOut: number; latencyMs: number;
}

export class Router {
  private health = new Map<string, Health>();
  private providers: Provider[]; private now: () => number;
  constructor(providers: Provider[], disabled: Set<string> = new Set(), now: () => number = Date.now) {
    this.providers = providers; this.now = now;
    for (const p of providers) this.health.set(p.name, { enabled: !disabled.has(p.name), cooldownUntil: 0, failures: 0, lastError: "",
      day: "", requests: 0, errors: 0, tokensIn: 0, tokensOut: 0, latencyMs: 0 });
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
    if (!h.enabled) return "disabled";
    if (h.cooldownUntil > this.now()) return `cooling down ${Math.ceil((h.cooldownUntil - this.now()) / 1000)}s`;
    if (h.requests >= p.dailyLimit) return "daily budget used";
    return "";
  }

  get anyAvailable(): boolean { return this.providers.some((p) => !this.unavailable(p)); }

  /** Calls providers in order until one returns output that `accept` approves (accept may throw bad_output). */
  async complete<T>(req: CompletionRequest, accept: (text: string) => T, timeoutMs: number): Promise<{ value: T; provider: string; model: string; completion: Completion }> {
    const attempts: AllProvidersFailed["attempts"] = [];
    for (const p of this.providers) {
      const why = this.unavailable(p);
      if (why) { attempts.push({ provider: p.name, kind: "skipped", message: why }); continue; }
      const h = this.health.get(p.name)!, started = this.now();
      h.requests++;
      try {
        const completion = await p.complete(req, timeoutMs);
        h.tokensIn += completion.tokensIn; h.tokensOut += completion.tokensOut;
        h.latencyMs = this.now() - started;
        const value = accept(completion.text);
        h.failures = 0; h.lastError = "";
        return { value, provider: p.name, model: p.model, completion };
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError("bad_output", (e as Error).message);
        h.errors++; h.failures++; h.lastError = `${err.kind}: ${err.message}`.slice(0, 200);
        h.cooldownUntil = this.now() + this.cooldownMs(err, h.failures);
        attempts.push({ provider: p.name, kind: err.kind, message: err.message });
      }
    }
    throw new AllProvidersFailed(attempts);
  }

  private cooldownMs(e: ProviderError, failures: number): number {
    switch (e.kind) {
      case "rate_limit": return Math.min(600, e.retryAfterSec ?? 60) * 1000;      // respect Retry-After
      case "transient": return Math.min(600_000, 15_000 * 2 ** Math.min(failures - 1, 6)); // 15 s, 30 s, … up to 10 min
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
