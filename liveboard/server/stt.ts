// Server-side speech-to-text (fallback when the browser has no speech recognition): Groq's hosted Whisper.
// Audio is sent once for transcription and never stored or logged.
import type { Config } from "./config.ts";

export class SpeechToText {
  private day = ""; private used = 0;
  private cfg: Config["stt"]; private fetchImpl: typeof fetch;
  constructor(cfg: Config["stt"], fetchImpl: typeof fetch = fetch) { this.cfg = cfg; this.fetchImpl = fetchImpl; }

  get available() { return this.cfg.provider === "groq" && !!this.cfg.apiKey && this.remaining > 0; }
  private get remaining() {
    const d = new Date().toISOString().slice(0, 10);
    if (d !== this.day) { this.day = d; this.used = 0; }
    return this.cfg.dailyLimit - this.used;
  }

  async transcribe(audio: Buffer, mime: string, language?: string): Promise<string> {
    if (!this.available) throw new Error("Server transcription is not configured or today's budget is used up");
    this.used++;
    const form = new FormData();
    const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : mime.includes("wav") ? "wav" : "webm";
    form.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `chunk.${ext}`);
    form.append("model", this.cfg.model);
    form.append("response_format", "json");
    form.append("temperature", "0");
    if (language) form.append("language", language);
    const res = await this.fetchImpl("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { authorization: `Bearer ${this.cfg.apiKey}` }, body: form, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`transcription failed (HTTP ${res.status})`);
    const data = await res.json() as { text?: string };
    return (data.text ?? "").trim();
  }
}
