// Speech capture for the teacher. Two engines behind one interface:
//  - "browser": the Web Speech API (Chrome, Edge, Safari). Free, but the browser vendor processes the audio, it
//    isn't available everywhere, and it stops by itself after silences; we restart it and say so in the UI.
//  - "server": short MediaRecorder clips sent to our server, which forwards them to Whisper (Groq) and discards them.
// Both deliver finished text in chunks of a few seconds; nothing is recorded or stored in the browser.
export type Engine = "browser" | "server";
export interface SpeechCallbacks { onChunk(text: string): void; onInterim(text: string): void; onState(state: string): void; onError(msg: string): void }

type Recognition = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

export const browserSpeechSupported = () =>
  typeof window !== "undefined" && ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

export interface Capture { stop(): void }

/** Browser speech recognition, chunked: flush after ~8 s of speech, 30+ words, or a 1.5 s pause. */
export function startBrowserSpeech(lang: string, cb: SpeechCallbacks): Capture {
  const Ctor = (window as unknown as Record<string, new () => Recognition>).SpeechRecognition
    ?? (window as unknown as Record<string, new () => Recognition>).webkitSpeechRecognition;
  let buf = "", startedAt = 0, stopped = false, pause: ReturnType<typeof setTimeout> | undefined;
  const flush = () => { clearTimeout(pause); const t = buf.trim(); buf = ""; startedAt = 0; if (t) cb.onChunk(t); };
  const rec = new Ctor();
  rec.lang = lang; rec.continuous = true; rec.interimResults = true;
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) { buf += " " + r[0].transcript; startedAt ||= Date.now(); } else interim += r[0].transcript;
    }
    cb.onInterim(interim);
    clearTimeout(pause);
    if (buf && (Date.now() - startedAt > 8000 || buf.split(/\s+/).length > 30)) flush();
    else if (buf) pause = setTimeout(flush, 1500);
  };
  rec.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { stopped = true; cb.onError("Microphone permission was denied."); cb.onState("off"); return; }
    if (e.error === "network") stopped = true; // Chrome would otherwise restart and fail in a tight loop
    cb.onError(e.error === "network" ? "Browser speech service unreachable (network). Switch to server transcription or type." : `Speech recognition error: ${e.error}`);
  };
  rec.onend = () => { if (!stopped) { cb.onState("restarting"); try { rec.start(); cb.onState("listening"); } catch { cb.onState("off"); } } }; // Chrome stops after silence
  try { rec.start(); cb.onState("listening"); } catch (e) { cb.onError(`Could not start speech recognition: ${(e as Error).message}`); }
  return { stop() { stopped = true; flush(); rec.stop(); cb.onState("off"); } };
}

/** Server transcription: record ~10 s clips; skip silent clips so the Whisper quota isn't spent on silence. */
export async function startServerSpeech(upload: (clip: Blob) => Promise<string>, cb: SpeechCallbacks, clipMs = 10000): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext(), analyser = ctx.createAnalyser();
  ctx.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let loud = 0, stopped = false, rec: MediaRecorder | null = null;
  const meter = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((s, v) => s + v * v, 0) / samples.length);
    if (rms > 0.015) loud++;
  }, 200);
  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  const cycle = () => {
    if (stopped) return;
    const chunks: Blob[] = [];
    loud = 0;
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      const spoke = loud >= 3; // ~0.6 s of sound
      if (!stopped) cycle();
      if (!spoke || !chunks.length) return;
      cb.onInterim("transcribing…");
      try { const text = await upload(new Blob(chunks, { type: (mime || "audio/webm").split(";")[0] })); cb.onInterim(""); if (text) cb.onChunk(text); }
      catch (e) { cb.onInterim(""); cb.onError((e as Error).message); }
    };
    rec.start();
    setTimeout(() => rec?.state === "recording" && rec.stop(), clipMs);
  };
  cycle();
  cb.onState("listening");
  return { stop() { stopped = true; clearInterval(meter); if (rec?.state === "recording") rec.stop(); stream.getTracks().forEach((t) => t.stop()); void ctx.close(); cb.onState("off"); } };
}
