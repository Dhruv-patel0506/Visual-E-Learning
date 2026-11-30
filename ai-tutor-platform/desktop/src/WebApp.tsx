// The website: a full learning platform in the browser (courses, lessons, live tutor with 2D/3D visuals,
// whiteboard, teacher workbench, admin). The desktop overlay (App.tsx, Electron) is an optional extra.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Api } from "./api";
import AdminDashboard from "./components/AdminDashboard";
import Floating3DViewer from "./components/Floating3DViewer";
import OverlayCanvas2D from "./components/OverlayCanvas2D";
import StudentPanel from "./components/StudentPanel";
import TeacherWorkbench from "./components/TeacherWorkbench";
import Whiteboard from "./components/Whiteboard";
import { useAudioSync } from "./hooks/useAudioSync";
import { useWebSocketTutor, type TutorRun } from "./hooks/useWebSocketTutor";
import { Login, Only3D, type Session } from "./shared";
import type { TimelineStep } from "./types/visualSchema";

type Page = "ask" | "lessons" | "courses" | "whiteboard" | "admin";
const store = {  // per-browser conveniences; every read/write may fail (private mode)
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* ignore */ } },
};
const DEFAULT_SERVER = import.meta.env.VITE_DEFAULT_SERVER || "http://localhost:8000";

function Answer({ run, live, current, onStep, onReplay }: { run: TutorRun; live: boolean; current: number;
  onStep: (i: number) => void; onReplay: () => void }) {
  return (
    <div className="turn">
      <div className="q">{run.question}</div>
      <div className="a">
        <div className="a-head">
          <b>{run.conceptTitle || (run.done ? "" : "Thinking…")}</b>
          {run.cacheHit && <span className="badge">from your library · ₹0</span>}
          {!live && run.steps.length > 0 && <button className="link" onClick={onReplay}>▶ Show visual</button>}
        </div>
        {run.offTopic && <div className="offtopic">🔒 {run.offTopic}</div>}
        {run.error && <div className="err">{run.error}</div>}
        {run.recall && <div className="recall">↺ {run.recall}</div>}
        <ol className="steps">
          {run.steps.map((s, i) => (
            <li key={s.index} className={live && i === current ? "on" : ""}>
              <button className="step" onClick={() => (live ? onStep(i) : onReplay())}>{s.narration}</button>
            </li>
          ))}
        </ol>
        {run.done && run.socraticQuestion && <p className="socratic">💭 {run.socraticQuestion}</p>}
      </div>
    </div>
  );
}

export default function WebApp() {
  const [server, setServer] = useState(store.get("tutor.server") || DEFAULT_SERVER);
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<Page>("ask");
  const [courses, setCourses] = useState<{ id: string; title: string }[]>([]);
  const [courseId, setCourseId] = useState("");
  const [history, setHistory] = useState<TutorRun[]>([]);
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [tab, setTab] = useState<"2d" | "3d">("2d");
  const [annotate, setAnnotate] = useState(false);
  const [clearToken, setClearToken] = useState(0);
  const [notice, setNotice] = useState("");
  const rec = useRef<MediaRecorder | null>(null);
  const replaySource = useRef<TutorRun | null>(null); // the past answer being replayed (goes back to Recent)
  const thread = useRef<HTMLDivElement>(null);

  const api = useMemo(() => new Api(server, session?.token ?? null), [server, session]);
  const tutor = useWebSocketTutor(session ? api.wsUrl : null, session?.token ?? null);
  const run = tutor.run;
  const sync = useAudioSync(run?.steps ?? [], run?.audio ?? {}, run?.requestId ?? "");
  const isStudent = session?.role === "student";

  useEffect(() => { // restore the saved sign-in
    const token = store.get("tutor.token");
    if (!token) { setReady(true); return; }
    new Api(server, token).get<{ email: string; role: string }>("/me")
      .then((me) => setSession({ token, email: me.email, role: me.role }))
      .catch(() => store.set("tutor.token", null))
      .finally(() => setReady(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!session || session.role === "admin") return;
    api.get<{ id: string; title: string }[]>(isStudent ? "/learn/courses" : "/workbench/courses")
      .then((list) => {
        setCourses(list);
        if (isStudent) setCourseId((cur) => (list.some((c) => c.id === cur) ? cur : list[0]?.id ?? ""));
      })
      .catch(() => setCourses([]));
  }, [api, session, isStudent, page]);

  useEffect(() => { thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: "smooth" }); },
    [run?.steps.length, run?.done, history.length]);
  useEffect(() => { if (notice) { const t = setTimeout(() => setNotice(""), 8000); return () => clearTimeout(t); } }, [notice]);

  /** Moves the answer on screen into Recent before something else takes its place. */
  const archive = useCallback(() => {
    const r = run?.requestId === "saved" ? replaySource.current : run;
    if (r) setHistory((h) => (h.includes(r) ? h : [...h, r]));
    replaySource.current = null;
  }, [run]);

  const ask = useCallback((q: string) => {
    const question = q.trim();
    if (!question) return;
    archive();
    tutor.ask(question, { courseId: courseId || null });
    setText("");
    setPage("ask");
    setTab("2d");
  }, [archive, tutor, courseId]);

  const replay = (r: TutorRun) => {
    archive();
    setHistory((h) => h.filter((x) => x !== r));
    replaySource.current = r;
    tutor.playSaved(r.conceptTitle || r.question, r.steps, r.steps.map((s) => r.audio[s.index] ?? ""));
  };

  const playVisual = (title: string, steps: TimelineStep[], audio: string[]) => {
    archive();
    tutor.playSaved(title, steps, audio);
    setPage("ask");
  };

  const toggleMic = async () => {
    if (recording) { rec.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream, { mimeType: "audio/webm" });
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        const form = new FormData();
        form.append("audio", new Blob(chunks, { type: "audio/webm" }), "question.webm");
        try { setText((await api.upload<{ text: string }>("/tutor/transcribe", form)).text); }
        catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
      };
      rec.current = r;
      r.start();
      setRecording(true);
    } catch (e) { setNotice(`Microphone unavailable: ${e instanceof Error ? e.message : e}`); }
  };

  const signOut = () => {
    store.set("tutor.token", null); tutor.cancel(); setHistory([]); replaySource.current = null; setSession(null); setPage("ask");
  };

  if (!ready) return null;
  if (!session) {
    return (
      <div className="web-login">
        <Login server={server} showServer={!import.meta.env.VITE_DEFAULT_SERVER}
          onServer={(s) => { setServer(s); store.set("tutor.server", s); }}
          onLogin={(s) => { store.set("tutor.token", s.token); setSession(s); }} />
      </div>
    );
  }

  const scene = (run?.steps ?? []).slice(0, sync.current + 1).reverse().find((s) => s.scene3d)?.scene3d ?? null;
  const has3d = (run?.steps ?? []).some((s) => s.scene3d);
  const nav: [Page, string, string][] = [
    ["ask", "✦", "Tutor"],
    ...(isStudent ? [["lessons", "📚", "My lessons"] as [Page, string, string]] : []),
    ...(session.role === "teacher" || session.role === "admin" ? [["courses", "🧰", "Courses"] as [Page, string, string]] : []),
    ["whiteboard", "✎", "Whiteboard"],
    ...(session.role === "admin" ? [["admin", "📊", "Admin"] as [Page, string, string]] : []),
  ];

  return (
    <div className={`web ${page === "ask" && run ? "with-stage" : ""}`}>
      <aside className="side">
        <div className="brand">✦ AI Tutor</div>
        <button className="new" onClick={() => { archive(); tutor.cancel(); setPage("ask"); }}>
          ＋ New question</button>
        <nav>
          {nav.map(([p, icon, label]) => (
            <button key={p} className={page === p ? "on" : ""} onClick={() => setPage(p)}><span>{icon}</span>{label}</button>
          ))}
        </nav>
        {history.length > 0 && <>
          <small className="side-label">Recent</small>
          <div className="recent">
            {[...history].reverse().slice(0, 12).map((r) => (
              <button key={r.requestId} title={r.question} onClick={() => { replay(r); setPage("ask"); }}>{r.conceptTitle || r.question}</button>
            ))}
          </div>
        </>}
        <div className="me">
          <span className={`dot ${tutor.connected ? "ok" : "off"}`} title={tutor.connected ? "Connected" : "Reconnecting"} />
          <span className="who"><b>{session.email}</b><small>{session.role}</small></span>
          <button className="icon" onClick={signOut} title="Sign out">⏻</button>
        </div>
      </aside>

      <main className="center">
        {page === "ask" && <>
          <div className="thread" ref={thread}>
            {!run && history.length === 0 && (
              <div className="empty">
                <h1>What do you want to learn?</h1>
                <p>Ask anything{isStudent ? " from the topics your teacher has opened" : ""}. The tutor explains it step by step,
                  drawn live in 2D or 3D, with narration.</p>
              </div>
            )}
            {history.map((r) => <Answer key={r.requestId} run={r} live={false} current={-1} onStep={() => undefined} onReplay={() => replay(r)} />)}
            {run && <Answer run={run} live current={sync.current} onStep={sync.goto} onReplay={() => undefined} />}
          </div>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder="Ask a question…"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(text); } }} aria-label="Question" />
            <div className="composer-row">
              <select value={courseId} onChange={(e) => setCourseId(e.target.value)} aria-label="Course">
                {!isStudent && <option value="">Any topic</option>}
                {isStudent && !courses.length && <option value="">No courses yet</option>}
                {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
              <span className="spacer" />
              <button type="button" className={`icon ${recording ? "rec" : ""}`} onClick={() => void toggleMic()}
                aria-label={recording ? "Stop recording" : "Speak your question"}>🎙</button>
              {run && !run.done
                ? <button type="button" className="btn ghost" onClick={tutor.cancel}>Stop</button>
                : <button className="btn" disabled={!text.trim() || (isStudent && !courseId)}>Ask</button>}
            </div>
          </form>
        </>}
        {page === "lessons" && <div className="page"><StudentPanel api={api} courses={courses} courseId={courseId}
          onCourse={setCourseId} onClose={() => setPage("ask")} onPlay={playVisual} /></div>}
        {page === "courses" && <div className="page"><TeacherWorkbench api={api} onClose={() => setPage("ask")} onPlay={playVisual} /></div>}
        {page === "admin" && <div className="page"><AdminDashboard api={api} onClose={() => setPage("ask")} /></div>}
        {page === "whiteboard" && <div className="page board-page">
          <Whiteboard active contained clearToken={clearToken} defaultBoard="white" />
        </div>}
      </main>

      {page === "ask" && run && (
        <section className="stage" aria-label="Visual explanation">
          <header>
            <b>{run.conceptTitle || "Visual"}</b>
            <span className="spacer" />
            <div className="seg">
              <button className={tab === "2d" ? "on" : ""} onClick={() => setTab("2d")}>2D</button>
              <button className={tab === "3d" ? "on" : ""} disabled={!has3d} onClick={() => setTab("3d")}
                title={has3d ? "3D model" : "No 3D model in this answer"}>3D</button>
            </div>
            <button className={`icon ${annotate ? "on" : ""}`} onClick={() => setAnnotate((a) => !a)} title="Annotate on top">✎</button>
          </header>
          <div className="stage-body">
            {tab === "2d" && <OverlayCanvas2D steps={run.steps} current={sync.current} elapsed={sync.elapsed} targets={[]} />}
            {tab === "3d" && scene && <Only3D resetKey={run.requestId}>
              <Floating3DViewer docked scene={scene} elapsed={sync.elapsed} title={run.conceptTitle} /></Only3D>}
            {annotate && <Whiteboard active contained clearToken={clearToken} />}
          </div>
          <footer>
            {run.steps.map((s, i) => (
              <button key={s.index} className={`tick ${i === sync.current ? "on" : i < sync.current ? "seen" : ""}`}
                onClick={() => sync.goto(i)} title={s.narration}>{i + 1}</button>
            ))}
            <span className="spacer" />
            {sync.playing ? <button className="icon" onClick={sync.pause} aria-label="Pause">⏸</button>
              : <button className="icon" onClick={sync.play} aria-label="Play">▶</button>}
            <button className="icon" onClick={sync.replay} aria-label="Replay">↻</button>
            {annotate && <button className="icon" onClick={() => setClearToken((t) => t + 1)} title="Clear notes">🗑</button>}
          </footer>
        </section>
      )}
      {notice && <div className="toast" role="status">{notice}</div>}
    </div>
  );
}
