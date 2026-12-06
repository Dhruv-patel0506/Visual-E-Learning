import { useEffect, useState } from "react";
import { api, saveKey } from "../api.ts";

interface Health { ai: { name: string; configured: boolean; available: boolean }[]; stt: boolean; limits: { sessionMaxMinutes: number }; institutions?: boolean }
const SEAT = "lb-seat";
const readSeat = () => { try { return localStorage.getItem(SEAT) ?? ""; } catch { return ""; } };

export function Home() {
  const [subject, setSubject] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [saveTranscript, setSaveTranscript] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [health, setHealth] = useState<Health | null>(null);
  const [join, setJoin] = useState("");
  const [seat, setSeat] = useState(readSeat);
  useEffect(() => { api<Health>("/api/health").then(setHealth).catch(() => setHealth(null)); }, []);
  const aiOn = health?.ai.some((p) => p.configured);

  async function start(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const r = await api<{ session: { id: string }; teacherKey: string }>("/api/sessions", {
        method: "POST", headers: { "content-type": "application/json", ...(seat ? { authorization: `Bearer ${seat.trim()}` } : {}) }, body: JSON.stringify({ subject, minutes, saveTranscript, consent }) });
      saveKey(r.session.id, r.teacherKey);
      try { if (seat) localStorage.setItem(SEAT, seat.trim()); } catch { /* private mode */ }
      const q = new URLSearchParams(location.search), course = q.get("course"), lesson = q.get("lesson");
      // The key stays in the fragment, which browsers never send to a server.
      location.assign(`/teach/${r.session.id}#k=${r.teacherKey}${course ? `&c=${encodeURIComponent(course)}&l=${encodeURIComponent(lesson ?? "")}` : ""}`);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <main className="home">
      {new URLSearchParams(location.search).get("course") && <p className="notice">You're starting a live lesson from the course library: <strong>{new URLSearchParams(location.search).get("course")}</strong>. It opens on the lesson you picked.</p>}
      <header><h1>LiveBoard</h1><p><a href="/courses">Browse the course library →</a></p><p className="lead">Teach out loud. The board draws the ideas as you explain them, live, for every student.</p></header>
      <section className="card">
        <h2>Start a live lesson</h2>
        <form onSubmit={start}>
          {health?.institutions && <label>Institution seat key <input type="password" value={seat} onChange={(e) => setSeat(e.target.value)} autoComplete="off" required placeholder="lbs_… (from your administrator)" /></label>}
          <label>Subject or topic <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={80} placeholder="e.g. Grade 8 science: photosynthesis" /></label>
          <label>Length (minutes) <input type="number" min={5} max={health?.limits.sessionMaxMinutes ?? 60} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></label>
          <label className="check"><input type="checkbox" checked={saveTranscript} onChange={(e) => setSaveTranscript(e.target.checked)} /> Keep the transcript in the end-of-lesson summary (off by default)</label>
          <div className="notice" role="note">
            <strong>Before you start</strong>
            <ul>
              <li>Your microphone is used only while you press <em>Start listening</em>. Students and anyone nearby may be picked up — tell the class.</li>
              <li>Browser speech recognition (Chrome, Edge, Safari) sends audio to the browser vendor (e.g. Google) to transcribe it. Server transcription sends short clips to Groq. Audio is never stored by LiveBoard.</li>
              <li>Short pieces of transcript text are sent to an AI provider ({aiOn ? health!.ai.filter((p) => p.configured).map((p) => p.name).join(", ") : "none configured — manual templates only"}) to choose visuals. Avoid saying students' full names or private details.</li>
              <li>Check AI visuals before relying on them; you can redraw, simplify or clear at any time.</li>
            </ul>
            <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required /> I understand and will inform my students.</label>
          </div>
          <button className="primary" disabled={!consent || busy}>{busy ? "Starting…" : "Start lesson"}</button>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      </section>
      <section className="card">
        <h2>Joining as a student?</h2>
        <form onSubmit={(e) => { e.preventDefault(); const id = join.trim().split("/").pop(); if (id) location.assign(`/s/${id}`); }}>
          <label>Lesson link or code <input value={join} onChange={(e) => setJoin(e.target.value)} placeholder="paste the link from your teacher" /></label>
          <button>Join</button>
        </form>
      </section>
      {health && <p className="muted small">AI providers: {aiOn ? health.ai.filter((p) => p.configured).map((p) => `${p.name}${p.available ? "" : " (cooling down)"}`).join(" → ") : "none configured"} · speech-to-text on server: {health.stt ? "yes" : "no (browser only)"}</p>}
    </main>
  );
}
