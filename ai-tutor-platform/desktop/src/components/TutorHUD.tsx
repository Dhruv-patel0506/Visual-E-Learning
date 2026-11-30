// Minimal floating pill: status, ask (type or hold-to-talk), step timeline with replay, Socratic follow-up.
import { useEffect, useRef, useState } from "react";
import type { TutorRun } from "../hooks/useWebSocketTutor";

export type Panel = "workbench" | "admin" | "lessons";

interface Props {
  connected: boolean;
  email: string;
  role: string;
  run: TutorRun | null;
  current: number;
  playing: boolean;
  focusToken: number;
  courses: { id: string; title: string }[];
  courseId: string;
  onCourse: (id: string) => void;
  onAsk: (text: string, withScreen: boolean) => void;
  onTranscribe: (audio: Blob) => Promise<string>;
  onCancel: () => void;
  controls: { play: () => void; pause: () => void; goto: (i: number) => void; replay: () => void };
  onOpen: (panel: Panel) => void;
  onSignOut: () => void;
  onDraw: () => void;
  onShow3d?: () => void; // set while the current answer has a 3D scene that is closed
}

const STAGE: Record<string, string> = {
  sending: "Thinking…", looking_at_screen: "Looking at your screen…", pointing: "Found it", planning: "Planning…",
  drawing: "Drawing…", replaying: "From your library", done: "Done", error: "Error", off_topic: "Not open yet",
};

export default function TutorHUD(p: Props) {
  const [text, setText] = useState("");
  const [withScreen, setWithScreen] = useState(false);
  const [recording, setRecording] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const rec = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    if (!p.focusToken) return;
    setWithScreen(true); // Alt+Space = ask about what is on screen
    input.current?.focus();
  }, [p.focusToken]);

  const submit = () => {
    const q = text.trim();
    if (!q) return;
    p.onAsk(q, withScreen);
    setText("");
    setWithScreen(false);
  };

  const toggleMic = async () => {
    if (recording) { rec.current?.stop(); return; }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const r = new MediaRecorder(stream, { mimeType: "audio/webm" });
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => chunks.push(e.data);
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecording(false);
      const said = await p.onTranscribe(new Blob(chunks, { type: "audio/webm" }));
      if (said) { setText(said); input.current?.focus(); }
    };
    rec.current = r;
    r.start();
    setRecording(true);
  };

  const run = p.run;
  const busy = run && !run.done;
  return (
    <div className="hud panel">
      <div className="hud-row">
        <span className={`dot ${p.connected ? "ok" : "off"}`} title={p.connected ? "Connected" : "Reconnecting"} />
        <select value={p.courseId} onChange={(e) => p.onCourse(e.target.value)} aria-label="Course context">
          {p.role !== "student" && <option value="">Any topic</option>}
          {p.role === "student" && !p.courses.length && <option value="">No courses yet</option>}
          {p.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask anything — Alt+Space to ask about your screen"
          onKeyDown={(e) => { if (e.key === "Enter") submit(); if (e.key === "Escape") p.onCancel(); }} aria-label="Question" />
        <label className="chip" title="Include a screenshot so the tutor can point at things">
          <input type="checkbox" checked={withScreen} onChange={(e) => setWithScreen(e.target.checked)} /> Screen
        </label>
        <button className={`icon ${recording ? "rec" : ""}`} onClick={toggleMic} aria-label={recording ? "Stop recording" : "Speak"}>🎙</button>
        {busy ? <button className="btn ghost" onClick={p.onCancel}>Stop</button>
          : <button className="btn" onClick={submit} disabled={p.role === "student" && !p.courseId}>Ask</button>}
        <span className="spacer" />
        {p.onShow3d && <button className="icon" onClick={p.onShow3d} title="Show the 3D model again">◆ 3D</button>}
        <button className="icon" onClick={p.onDraw} title="Whiteboard: draw over anything (Alt+D)">✎</button>
        {p.role === "student" && <button className="icon" onClick={() => p.onOpen("lessons")} title="My lessons">📚</button>}
        {(p.role === "teacher" || p.role === "admin") && <button className="icon" onClick={() => p.onOpen("workbench")} title="Teacher's Workbench">🧰</button>}
        {p.role === "admin" && <button className="icon" onClick={() => p.onOpen("admin")} title="Admin dashboard">📊</button>}
        <button className="icon" onClick={p.onSignOut} title={`Sign out ${p.email}`}>⏻</button>
      </div>
      {run && (
        <div className="hud-run">
          <div className="hud-title">
            <b>{run.conceptTitle || run.question}</b>
            <span className={`stage ${run.stage}`}>{STAGE[run.stage] ?? run.stage}{run.cacheHit ? " · ₹0 replay" : ""}</span>
          </div>
          {run.error && <div className="err">{run.error}</div>}
          {run.offTopic && <div className="offtopic">🔒 {run.offTopic}</div>}
          {run.recall && <div className="recall">↺ {run.recall}</div>}
          <div className="timeline" role="tablist" aria-label="Steps">
            {run.steps.map((s, i) => (
              <button key={s.index} role="tab" aria-selected={i === p.current} className={`tick ${i === p.current ? "on" : i < p.current ? "seen" : ""}`}
                onClick={() => p.controls.goto(i)} title={s.narration}>{i + 1}</button>
            ))}
            <span className="spacer" />
            {p.playing ? <button className="icon" onClick={p.controls.pause} aria-label="Pause">⏸</button>
              : <button className="icon" onClick={p.controls.play} aria-label="Play">▶</button>}
            <button className="icon" onClick={p.controls.replay} aria-label="Replay">↻</button>
          </div>
          {run.steps[p.current] && <p className="caption">{run.steps[p.current].narration}</p>}
          {run.done && run.socraticQuestion && <p className="socratic">💭 {run.socraticQuestion}</p>}
        </div>
      )}
    </div>
  );
}
