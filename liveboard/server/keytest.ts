// "Test" buttons on the admin page: one small live call per service, to show whether a key works before a class
// depends on it. Every test is free: it lists what the key can use (models, voices) and never generates anything.
import { providers } from "./config.ts";

type Fetch = typeof fetch;
export interface TestResult { ok: boolean; ms: number; detail: string }
export const TESTS = [
  ...["anthropic", "gemini", "openai", "groq", "openrouter", "cloudflare"].map((id) => ({ id, group: "teaching" })),
  { id: "elevenlabs", group: "voice" }, { id: "google-tts", group: "voice" },
  { id: "higgsfield", group: "video" }, { id: "veo", group: "video" },
] as const;

export async function testService(id: string, keys: Record<string, string | undefined>, fetchImpl: Fetch = fetch): Promise<TestResult> {
  const t0 = Date.now(), done = (ok: boolean, detail: string): TestResult => ({ ok, ms: Date.now() - t0, detail: detail.slice(0, 400) });
  const get = async (url: string, headers: Record<string, string>) => {
    const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20_000) });
    return { status: r.status, body: await r.text() };
  };
  try {
    switch (id) {
      case "elevenlabs": {
        if (!keys.ELEVENLABS_API_KEY) return done(false, "No ElevenLabs key.");
        const r = await get("https://api.elevenlabs.io/v1/voices", { "xi-api-key": keys.ELEVENLABS_API_KEY });
        if (r.status !== 200) return done(false, `HTTP ${r.status}: ${r.body}`);
        const v = (JSON.parse(r.body) as { voices?: { voice_id: string; name: string }[] }).voices ?? [];
        return done(true, `Key works. Voices: ${v.slice(0, 12).map((x) => `${x.name} (${x.voice_id})`).join(", ") || "none"}`);
      }
      case "google-tts": {
        if (!keys.GOOGLE_TTS_API_KEY) return done(false, "No Google TTS key.");
        const r = await get("https://texttospeech.googleapis.com/v1/voices?languageCode=en-US", { "x-goog-api-key": keys.GOOGLE_TTS_API_KEY });
        if (r.status !== 200) return done(false, `HTTP ${r.status} (is the Cloud Text-to-Speech API enabled for this key's project?): ${r.body}`);
        const v = ((JSON.parse(r.body) as { voices?: { name: string }[] }).voices ?? []).map((x) => x.name).filter((n) => /Chirp3-HD/.test(n));
        return done(true, `Key works. Chirp 3 HD voices: ${v.slice(0, 10).join(", ") || "none listed"}`);
      }
      case "veo": {
        if (!keys.GEMINI_API_KEY) return done(false, "Veo uses the Gemini API key: set GEMINI_API_KEY.");
        const r = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": keys.GEMINI_API_KEY });
        if (r.status !== 200) return done(false, `HTTP ${r.status}: ${r.body}`);
        const ms = ((JSON.parse(r.body) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }).models ?? [])
          .filter((m) => m.supportedGenerationMethods?.includes("predictLongRunning")).map((m) => m.name.replace(/^models\//, ""));
        const want = keys.VEO_MODEL || "veo-3.1-fast-generate-preview";
        return done(ms.includes(want), `${ms.includes(want) ? `Key works and ${want} is available.` : `${want} is not available to this key: set VEO_MODEL to one of the list.`} Video models: ${ms.join(", ") || "none"}`);
      }
      case "higgsfield": {
        if (!keys.HIGGSFIELD_API_KEY || !keys.HIGGSFIELD_API_SECRET) return done(false, "Set both the Higgsfield key id and secret.");
        // No free "who am I" endpoint is documented: ask for a request that doesn't exist. 401/403 = bad key; 404 = key accepted.
        const r = await get("https://api.higgsfield.ai/requests/00000000-0000-0000-0000-000000000000/status", { authorization: `Key ${keys.HIGGSFIELD_API_KEY}:${keys.HIGGSFIELD_API_SECRET}` });
        return r.status === 401 || r.status === 403 ? done(false, `Higgsfield rejected the key (HTTP ${r.status}).`)
          : done(true, `Key accepted (HTTP ${r.status} for a test request). Make one clip to be sure.`);
      }
      default: { // AI providers: list the models the key can use (free), and check the chosen model is among them
        const c = providers(keys as Record<string, string>).find((p) => p.name === id);
        if (!c) return done(false, "Unknown service.");
        if (!c.apiKey) return done(false, "No key set.");
        if (c.name === "cloudflare") {
          const r = await get("https://api.cloudflare.com/client/v4/user/tokens/verify", { authorization: `Bearer ${c.apiKey}` });
          return r.status === 200 ? done(!c.baseUrl.includes("/missing/"), c.baseUrl.includes("/missing/") ? "Token works; set CLOUDFLARE_ACCOUNT_ID too." : `Token works. Model: ${c.model}.`)
            : done(false, `HTTP ${r.status}: ${r.body}`);
        }
        if (c.name === "openrouter") { // its model list is public, so ask about the key itself
          const r = await get("https://openrouter.ai/api/v1/key", { authorization: `Bearer ${c.apiKey}` });
          return r.status === 200 ? done(true, `Key works. Model: ${c.model}.`) : done(false, `HTTP ${r.status}: ${r.body}`);
        }
        const r = c.kind === "anthropic" ? await get("https://api.anthropic.com/v1/models?limit=1000", { "x-api-key": c.apiKey, "anthropic-version": "2023-06-01" })
          : c.kind === "gemini" ? await get(`${c.baseUrl}/models?pageSize=1000`, { "x-goog-api-key": c.apiKey })
          : await get(`${c.baseUrl}/models`, { authorization: `Bearer ${c.apiKey}`, ...c.extraHeaders });
        if (r.status !== 200) return done(false, `HTTP ${r.status}${r.status === 401 || r.status === 403 ? " (the key is wrong or has no access)" : ""}: ${r.body}`);
        const v = JSON.parse(r.body) as { data?: { id: string }[]; models?: { name: string }[] };
        const ids = (v.data?.map((m) => m.id) ?? v.models?.map((m) => m.name.replace(/^models\//, "")) ?? []);
        return ids.includes(c.model) ? done(true, `Key works and ${c.model} is available (${ids.length} models).`)
          : done(false, `Key works, but ${c.model} is not in its model list: set the model to one of ${ids.slice(0, 15).join(", ")}${ids.length > 15 ? ", …" : ""}`);
      }
    }
  } catch (e) {
    const m = (e as Error).message; // undici says only "fetch failed" when the host can't be reached
    return done(false, m === "fetch failed" ? "Could not reach the service from this server (network blocked, DNS or the service is down)." : m);
  }
}
