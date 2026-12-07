// Studio voice: narration spoken by a hosted text-to-speech service instead of the device's own voice. ElevenLabs
// sounds most human; Google Cloud TTS (Chirp 3 HD) costs less. Each sentence is made once and saved, so a lesson taught
// again (or replayed) is free. Keys stay on the server; the page gets MP3 bytes.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UsageEvent } from "./router.ts";

type Fetch = typeof fetch;
export interface VoiceConfig { provider: "elevenlabs" | "google"; key: string; voice: string; model: string }
export const MAX_SPEAK = 1500; // characters per request (one narration step)

/** The configured voice, or null (the page then uses the device's voice). VOICE_PROVIDER picks one when both are set. */
export function voiceConfig(k: Record<string, string | undefined>): VoiceConfig | null {
  const want = k.VOICE_PROVIDER?.toLowerCase();
  if (want === "browser") return null;
  const eleven = k.ELEVENLABS_API_KEY ? { provider: "elevenlabs" as const, key: k.ELEVENLABS_API_KEY,
    voice: k.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8Ikwm", model: k.ELEVENLABS_MODEL || "eleven_multilingual_v2" } : null;
  const google = k.GOOGLE_TTS_API_KEY ? { provider: "google" as const, key: k.GOOGLE_TTS_API_KEY,
    voice: k.GOOGLE_TTS_VOICE || "en-US-Chirp3-HD-Charon", model: "google-chirp3-hd" } : null;
  return want === "google" ? google ?? eleven : eleven ?? google;
}

export class Voice {
  private dir: string; private fetch: Fetch;
  onUsage: (u: UsageEvent & { chars: number }) => void = () => {};
  constructor(dir: string, fetchImpl: Fetch = fetch) { this.dir = dir; this.fetch = fetchImpl; mkdirSync(dir, { recursive: true }); }

  /** MP3 for the text; `cached` says whether it cost anything. */
  async speak(text: string, c: VoiceConfig): Promise<{ mp3: Buffer; cached: boolean }> {
    const t = text.trim().slice(0, MAX_SPEAK);
    const file = join(this.dir, `${createHash("sha256").update(`${c.provider}|${c.model}|${c.voice}|${t}`).digest("hex").slice(0, 32)}.mp3`);
    if (existsSync(file)) return { mp3: readFileSync(file), cached: true };
    const mp3 = c.provider === "elevenlabs" ? await this.eleven(t, c) : await this.google(t, c);
    const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, mp3); renameSync(tmp, file);
    this.onUsage({ provider: c.provider === "elevenlabs" ? "elevenlabs" : "google-tts", model: c.model, role: "voice", tokensIn: 0, tokensOut: 0, chars: t.length });
    return { mp3, cached: false };
  }

  private async eleven(text: string, c: VoiceConfig) {
    const r = await this.fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(c.voice)}?output_format=mp3_44100_128`, {
      method: "POST", headers: { "xi-api-key": c.key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: c.model }), signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw voiceError("ElevenLabs", r.status, await r.text());
    return Buffer.from(await r.arrayBuffer());
  }

  private async google(text: string, c: VoiceConfig) {
    const r = await this.fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
      method: "POST", headers: { "x-goog-api-key": c.key, "content-type": "application/json" },
      body: JSON.stringify({ input: { text }, voice: { languageCode: c.voice.split("-").slice(0, 2).join("-"), name: c.voice }, audioConfig: { audioEncoding: "MP3" } }),
      signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw voiceError("Google TTS", r.status, await r.text());
    const { audioContent } = await r.json() as { audioContent?: string };
    if (!audioContent) throw new Error("Google TTS sent no audio.");
    return Buffer.from(audioContent, "base64");
  }
}

function voiceError(who: string, status: number, body: string) {
  return new Error(status === 401 || status === 403 ? `${who} rejected the key (admin page → API keys).`
    : status === 402 || status === 429 ? `${who}: out of credit or too many requests.` : `${who} HTTP ${status}: ${body.slice(0, 200)}`);
}
