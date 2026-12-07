// Cinematic clips: a short generated video for a topic (Higgsfield or Google Veo: submit, poll, download). The AI
// writes the shot description; the video service renders it. Each clip is made once per topic, saved on this server (Higgsfield's own
// links expire) and reused by every later class, so a topic costs once. Keys stay here; the page only sees our URL.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Router, UsageEvent } from "./router.ts";

/** provider "higgsfield": keyId + secret, path = model path. "veo": keyId = the Gemini API key, path = the Veo model id. */
export interface ClipConfig { provider: "higgsfield" | "veo"; keyId: string; secret: string; path: string; seconds: number; resolution: string; baseUrl?: string }

/** From the admin page's keys (or the environment). VIDEO_PROVIDER (veo / higgsfield) picks one when both are set;
 *  otherwise Higgsfield when its keys are set, else Veo Fast on the Gemini key. */
export function clipConfig(k: Record<string, string | undefined>): ClipConfig | null {
  const want = k.VIDEO_PROVIDER?.toLowerCase();
  const hf: ClipConfig | null = k.HIGGSFIELD_API_KEY && k.HIGGSFIELD_API_SECRET ? { provider: "higgsfield", keyId: k.HIGGSFIELD_API_KEY, secret: k.HIGGSFIELD_API_SECRET,
    path: k.HIGGSFIELD_VIDEO_PATH || "bytedance/seedance-2.0/text-to-video", seconds: 5, resolution: "720p" } : null;
  const veo: ClipConfig | null = k.GEMINI_API_KEY ? { provider: "veo", keyId: k.GEMINI_API_KEY, secret: "",
    path: k.VEO_MODEL || "veo-3.1-fast-generate-preview", seconds: 8, resolution: "720p" } : null;
  return want === "veo" ? veo ?? hf : hf ?? veo;
}
export type ClipState = { status: "ready"; url: string } | { status: "working"; since: number } | { status: "failed"; error: string };
type Fetch = typeof fetch;

export const CLIP_PROMPT = `You write ONE text-to-video prompt for a short cinematic clip that helps students understand a topic.
Show the real thing in motion, photoreal and physically accurate (a cutaway, a macro shot, a slow orbit, a time-lapse),
lit like a documentary. No on-screen text or captions, no logos, no real people's faces. At most 600 characters.
Reply with the prompt only.`;

export const clipKey = (topic: string) => createHash("sha256").update(topic.trim().toLowerCase()).digest("hex").slice(0, 24);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Clips {
  private dir: string; private fetch: Fetch; private jobs = new Map<string, ClipState>(); private pollMs: number;
  onUsage: (u: UsageEvent & { seconds: number }) => void = () => {};
  constructor(dir: string, fetchImpl: Fetch = fetch, pollMs = 4000) { this.dir = dir; this.fetch = fetchImpl; this.pollMs = pollMs; mkdirSync(dir, { recursive: true }); }

  /** Where the clip for a topic stands. A saved file wins: it survives restarts. */
  state(topic: string): ClipState | null {
    const k = clipKey(topic);
    if (existsSync(join(this.dir, `${k}.mp4`))) return { status: "ready", url: `/clips/${k}.mp4` };
    return this.jobs.get(k) ?? null;
  }

  /** Starts making the clip unless it exists or is being made. Returns at once; poll state(). */
  /** onMade: once the clip is saved (index.ts bills the school whose lesson asked for it). */
  start(topic: string, cfg: ClipConfig, router: Router, onMade: () => void = () => {}): ClipState {
    const now = this.state(topic);
    if (now && now.status !== "failed") return now;
    if ([...this.jobs.values()].filter((j) => j.status === "working").length >= 3) return { status: "failed", error: "Three clips are already being made. Try again in a minute." };
    const k = clipKey(topic), s: ClipState = { status: "working", since: Date.now() };
    this.jobs.set(k, s);
    this.make(topic, k, cfg, router).then(onMade, (e) => { this.jobs.set(k, { status: "failed", error: String((e as Error).message).slice(0, 300) }); });
    return s;
  }

  private async make(topic: string, k: string, cfg: ClipConfig, router: Router) {
    const prompt = await router.complete({ role: "explain", system: CLIP_PROMPT, user: `TOPIC: ${topic}`, maxTokens: 400, temperature: 0.7 },
      (t) => { const p = t.trim().replace(/^["']|["']$/g, "").slice(0, 600); if (p.length < 20) throw new Error("prompt too short"); return p; }, 30_000)
      .then((r) => r.value).catch(() => `A cinematic, physically accurate visual explanation of ${topic}, slow camera orbit, documentary lighting.`);
    const video = cfg.provider === "veo" ? await this.veo(prompt, cfg) : await this.higgsfield(prompt, cfg);
    const r = await this.fetch(video.url, { headers: video.headers, signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`Could not download the clip (HTTP ${r.status}).`);
    const tmp = join(this.dir, `${k}.${process.pid}.tmp`); writeFileSync(tmp, Buffer.from(await r.arrayBuffer())); renameSync(tmp, join(this.dir, `${k}.mp4`));
    this.jobs.delete(k);
    this.onUsage({ provider: cfg.provider, model: cfg.path, role: "explain", tokensIn: 0, tokensOut: 0, seconds: cfg.seconds });
  }

  private async higgsfield(prompt: string, cfg: ClipConfig): Promise<{ url: string; headers?: Record<string, string> }> {
    const base = cfg.baseUrl ?? "https://api.higgsfield.ai", auth = { authorization: `Key ${cfg.keyId}:${cfg.secret}` };
    const sub = await this.json(`${base}/${cfg.path.replace(/^\/+/, "")}`, { method: "POST",
      headers: { ...auth, "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({ prompt, duration: cfg.seconds, resolution: cfg.resolution, aspect_ratio: "16:9" }) }) as { request_id?: string };
    if (!sub.request_id) throw new Error("Higgsfield did not return a request id.");
    for (let waited = 0; waited < 15 * 60_000; waited += this.pollMs) { // videos take ~1-5 minutes
      await sleep(this.pollMs);
      const st = await this.json(`${base}/requests/${encodeURIComponent(sub.request_id)}/status`, { headers: auth }) as { status?: string; video?: { url?: string }; error?: string };
      if (st.status === "completed") {
        if (!st.video?.url?.startsWith("https://")) throw new Error("Higgsfield finished without a video URL.");
        return { url: st.video.url };
      }
      if (st.status === "failed" || st.status === "nsfw" || st.status === "canceled") throw new Error(st.status === "nsfw" ? "Higgsfield refused this clip (content filter)." : `Higgsfield: ${st.error || st.status}`);
    }
    throw new Error("The clip took longer than 15 minutes.");
  }

  /** Google Veo through the Gemini API: a long-running operation; the finished video's link needs the same key. */
  private async veo(prompt: string, cfg: ClipConfig): Promise<{ url: string; headers?: Record<string, string> }> {
    const base = cfg.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta", auth = { "x-goog-api-key": cfg.keyId };
    const op = await this.json(`${base}/models/${encodeURIComponent(cfg.path)}:predictLongRunning`, { method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ instances: [{ prompt }], parameters: { aspectRatio: "16:9", durationSeconds: cfg.seconds, resolution: cfg.resolution } }) }, "Veo") as { name?: string };
    if (!op.name || !/^[\w./-]+$/.test(op.name)) throw new Error("Veo did not return an operation.");
    for (let waited = 0; waited < 15 * 60_000; waited += this.pollMs) {
      await sleep(this.pollMs);
      const st = await this.json(`${base}/${op.name}`, { headers: auth }, "Veo") as { done?: boolean; error?: { message?: string };
        response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[]; raiMediaFilteredReasons?: string[] } } };
      if (!st.done) continue;
      if (st.error) throw new Error(`Veo: ${st.error.message ?? "failed"}`);
      const g = st.response?.generateVideoResponse, uri = g?.generatedSamples?.[0]?.video?.uri;
      if (!uri?.startsWith("https://")) throw new Error(g?.raiMediaFilteredReasons?.length ? "Veo refused this clip (content filter)." : "Veo finished without a video.");
      return { url: uri, headers: uri.startsWith("https://generativelanguage.googleapis.com/") ? auth : undefined }; // never send the key elsewhere
    }
    throw new Error("The clip took longer than 15 minutes.");
  }

  private async json(url: string, init: RequestInit, who = "Higgsfield"): Promise<unknown> {
    const r = await this.fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    const body = await r.text();
    if (r.status === 401 || r.status === 403) throw new Error(`${who} rejected the key (admin page → API keys).`);
    if (r.status === 402) throw new Error(`The ${who} account is out of credit.`);
    if (!r.ok) throw new Error(`${who} HTTP ${r.status}: ${body.slice(0, 200)}`);
    try { return JSON.parse(body); } catch { throw new Error(`${who} sent a response that was not JSON.`); }
  }
}
