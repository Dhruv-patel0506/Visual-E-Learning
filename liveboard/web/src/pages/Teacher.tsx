import { useEffect, useRef, useState } from "react";
import { useLive } from "../live.ts";
import { Board } from "../Board.tsx";
import { TemplatePicker } from "../TemplatePicker.tsx";
import { SummaryView } from "./SummaryPage.tsx";
import { api, keyFor, saveKey } from "../api.ts";
import { browserSpeechSupported, startBrowserSpeech, startServerSpeech, type Capture, type Engine } from "../speech.ts";

function teacherKey(id: string) {
  const k = new URLSearchParams(location.hash.slice(1)).get("k");
  if (k) { saveKey(id, k); history.replaceState(null, "", location.pathname); } // drop it from the address bar
  return k ?? keyFor(id);
}
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

export function Teacher({ id }: { id: string }) {
  const [key] = useState(() => teacherKey(id));
  const live = useLive(id, "teacher", key);
  const [engine, setEngine] = useState<Engine>(browserSpeechSupported() ? "browser" : "server");
  const [lang, setLang] = useState(navigator.language || "en-US");
  const [mic, setMic] = useState("off");
  const [interim, setInterim] = useState("");
  const [micError, setMicError] = useState("");
  const [typed, setTyped] = useState("");
  const [ask, setAsk] = useState("");
  const [now, setNow] = useState(Date.now());
  const cap = useRef<Capture | null>(null);
  const { send, info, status } = live;
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => () => cap.current?.stop(), []);
  useEffect(() => { if (info?.status === "ended") stopMic(); }, [info?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!key) return <main className="center"><p className="error">This page needs the teacher link you got when starting the lesson.</p><a href="/">Home</a></main>;
  if (live.error) return <main className="center"><p className="error">{live.error}</p><a href="/">Home</a></main>;

  const shareUrl = `${location.origin}/s/${id}`;
  const ended = info?.status === "ended";
  const cb = { onChunk: (text: string) => send({ t: "transcript", text }), onInterim: setInterim, onState: setMic, onError: setMicError };

  async function startMic() {
    setMicError("");
    try {
      cap.current = engine === "browser" ? startBrowserSpeech(lang, cb)
        : await startServerSpeech(async (clip) => (await api<{ text: string }>(`/api/sessions/${id}/transcribe?lang=${encodeURIComponent(lang.split("-")[0])}`,
          { method: "POST", headers: { "content-type": clip.type, "x-teacher-key": key }, body: clip })).text, { ...cb, onChunk: () => {} }); // server forwards its own text
      send({ t: "capture", on: true });
    } catch (e) { setMicError((e as Error).message); setMic("off"); }
  }
  function stopMic() { cap.current?.stop(); cap.current = null; send({ t: "capture", on: false }); }
  const control = (action: string, text = "") => send({ t: "control", action, text });

  return (
    <main className="teacher">
      <header className="bar">
        <strong>{info?.subject || "Live lesson"}</strong>
        <span className={`chip ${live.conn}`}>{ended ? "ended" : live.conn}</span>
        {info && !ended && <span className="chip">⏱ {mmss(info.endsAt - now)} left</span>}
        <span className="chip">👥 {info?.students ?? 0}</span>
        <span className={`chip ai-${status?.ai ?? "idle"}`}>AI: {status?.ai ?? "…"}{status ? ` · ${status.aiCalls} calls` : ""}</span>
        <span className="grow" />
        {!ended && <button className="danger" onClick={() => { if (confirm("End the lesson for everyone?")) send({ t: "end" }); }}>End lesson</button>}
      </header>

      {ended && live.summary ? <SummaryView s={live.summary} /> : (
        <div className="layout">
          <section className="stage">
            <Board scene={live.scene} event={live.event} />
            <div className="row controls">
              <button onClick={() => control("prev")} title="Previous step">◀ Step</button>
              <button onClick={() => control("next")} title="Next step">Step ▶</button>
              <button onClick={() => control("simplify")}>Simplify</button>
              <button onClick={() => control("redraw")}>Redraw</button>
              <button onClick={() => control("clear")}>Clear</button>
            </div>
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (ask.trim()) { control("request", ask); setAsk(""); } }}>
              <input value={ask} onChange={(e) => setAsk(e.target.value)} maxLength={400} placeholder='Ask for a visual, e.g. "draw the water cycle" or "make the arrows bigger"' aria-label="Ask for a visual" />
              <button disabled={status?.ai === "unavailable"}>Ask AI</button>
            </form>
            {status?.note && <p className="muted small">{status.note}</p>}
          </section>

          <aside className="side">
            <div className="card">
              <h3>Share with students</h3>
              <div className="row"><input readOnly value={shareUrl} aria-label="Student link" onFocus={(e) => e.target.select()} /><button onClick={() => navigator.clipboard?.writeText(shareUrl)}>Copy</button></div>
            </div>
            <div className="card">
              <h3>Voice</h3>
              <div className="row">
                <select value={engine} onChange={(e) => setEngine(e.target.value as Engine)} disabled={mic !== "off"} aria-label="Speech engine">
                  <option value="browser" disabled={!browserSpeechSupported()}>Browser speech{browserSpeechSupported() ? "" : " (unsupported)"}</option>
                  <option value="server">Server (Whisper)</option>
                </select>
                <input value={lang} onChange={(e) => setLang(e.target.value)} disabled={mic !== "off"} aria-label="Language" style={{ width: "6em" }} />
              </div>
              {mic === "off"
                ? <button className="primary" onClick={startMic} disabled={ended}>🎙 Start listening</button>
                : <button onClick={stopMic}>⏸ Pause listening ({mic})</button>}
              {micError && <p className="error small">{micError}</p>}
              {interim && <p className="muted small">… {interim}</p>}
              <form className="row" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { send({ t: "transcript", text: typed }); setTyped(""); } }}>
                <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="…or type what you're explaining" aria-label="Typed transcript" maxLength={2000} />
                <button>Send</button>
              </form>
            </div>
            <div className="card">
              <h3>Templates (no AI needed)</h3>
              <TemplatePicker onPick={(plan) => send({ t: "manual", plan })} />
            </div>
            <div className="card log">
              <h3>Transcript</h3>
              <div className="lines" aria-live="off">{live.lines.slice(-8).map((l, i) => <p key={i}>{l}</p>)}</div>
              {live.notes.length > 0 && <ul className="notes">{live.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
