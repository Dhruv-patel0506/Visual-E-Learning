import { useEffect, useRef, useState } from "react";
import { useLive } from "../live.ts";
import { Board } from "../Board.tsx";
import { TemplatePicker } from "../TemplatePicker.tsx";
import { SummaryView } from "./SummaryPage.tsx";
import { useSummary } from "../Notes.tsx";
import type { Summary } from "../live.ts";
import { api, keyFor, saveKey } from "../api.ts";
import { COURSES, loadCourse } from "../../../courses/index.ts";
import type { Beat, Check, Course, Visual } from "../../../courses/kit.ts";
import type { Overlay } from "../../../shared/overlay.ts";
import type { Stroke } from "../../../shared/ink.ts";
import { Overlay3D } from "../Overlay3D.tsx";
import { InkLayer, InkToolbar, type Pen } from "../InkLayer.tsx";
import { saveBoard } from "../saveBoard.ts";
import { LessonPlayer, allLessons, planOf } from "../LessonPlayer.tsx";
import { TeacherQuiz } from "../Quiz.tsx";
import { DRAG_TYPE, WordBank, useWordBank } from "../WordBank.tsx";
import { Explainer, typing, type ExplainSeed } from "../Explainer.tsx";
import { MY_COURSE, Workbench, loadMyLessons, myCourse } from "../Workbench.tsx";
import { CourseMat, MY_FLOW, loadFlowCourse } from "../CourseMat.tsx";
import { browserSpeechSupported, startBrowserSpeech, startServerSpeech, type Capture, type Engine } from "../speech.ts";

const HASH = new URLSearchParams(location.hash.slice(1));
function teacherKey(id: string) {
  const k = HASH.get("k");
  if (k) { saveKey(id, k); history.replaceState(null, "", location.pathname); } // drop it from the address bar
  return k ?? keyFor(id);
}
interface Place { course: string; lesson: string; beat: number }
const placeKey = (id: string) => `lb-place-${id}`;
function loadPlace(id: string): Place | null {
  if (HASH.get("c")) return { course: HASH.get("c")!, lesson: HASH.get("l") ?? "", beat: 0 };
  try { return JSON.parse(sessionStorage.getItem(placeKey(id)) ?? "null"); } catch { return null; }
}

/** Where the teacher is in a premade course (kept per session in this tab). */
function useCourseNav(id: string) {
  const [place, setPlace] = useState<Place | null>(() => loadPlace(id));
  const [course, setCourse] = useState<Course | null>(null);
  useEffect(() => {
    if (place?.course === MY_COURSE) setCourse(myCourse(loadMyLessons())); // re-read: the Workbench may have just saved one
    else if (place?.course === MY_FLOW) void loadFlowCourse().then(setCourse);
    else if (place?.course) loadCourse(place.course).then(setCourse); else setCourse(null);
  }, [place?.course, place?.lesson]);
  useEffect(() => { try { sessionStorage.setItem(placeKey(id), JSON.stringify(place)); } catch { /* ignore */ } }, [id, place]);
  const lesson = course ? (allLessons(course).find((x) => x.lesson.id === place?.lesson) ?? allLessons(course)[0])?.lesson ?? null : null;
  return { place, course, lesson, set: setPlace };
}
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

type Mode = "mat" | "tutor" | "board";
const MODES: [Mode, string, string][] = [["mat", "🧩 Course Mat", "Drag lessons into your own flow and teach it"],
  ["tutor", "🎬 Live Tutor", "The AI teaches any topic, code or transcript, with drawings, 3D and real code runs"],
  ["board", "🖊 Live Board", "Your voice drives the board; premade courses, whiteboard, labs and quizzes"]];

export function Teacher({ id }: { id: string }) {
  const [mode, setModeState] = useState<Mode>(() => (sessionStorage.getItem(`lb-mode-${id}`) as Mode | null) ?? "tutor");
  const [matSeen, setMatSeen] = useState(mode === "mat"); // the Mat loads the whole library: only once it is opened
  const setMode = (m: Mode) => { setModeState(m); if (m === "mat") setMatSeen(true); try { sessionStorage.setItem(`lb-mode-${id}`, m); } catch { /* ignore */ } };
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
  const nav = useCourseNav(id), bank = useWordBank();
  const [over, setOver] = useState(false);
  const [quizAnswer, setQuizAnswer] = useState<number | undefined>();
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => () => cap.current?.stop(), []);
  useEffect(() => { if (info?.status === "ended") stopMic(); }, [info?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // W: the whiteboard, T: back to the tutor (where it stopped), at any time
    const on = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "w" || e.key === "W") setMode("board"); else if (e.key === "t" || e.key === "T") setMode("tutor"); else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });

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
  const showVisual = (v: Visual) => send({ t: "manual", plan: planOf(v) });
  // Whiteboard: strokes show locally at once and go to everyone; undo removes this teacher's own last stroke.
  const [pen, setPen] = useState<Pen>({ tool: "off", color: "#dc2626", width: 4 });
  const mine = useRef<string[]>([]), saved = useRef(false);
  const addStroke = (s: Stroke) => {
    mine.current.push(s.id); live.setInk((k) => [...k, s]); send({ t: "ink", stroke: s });
  };
  const erase = (ids: string[]) => { const gone = new Set(ids); live.setInk((k) => k.filter((s) => !gone.has(s.id))); send({ t: "ink_erase", ids }); };
  const undo = () => { const have = new Set(live.ink.map((s) => s.id)); let id; while ((id = mine.current.pop()) && !have.has(id)); if (id) erase([id]); };
  const save = () => saveBoard({ subject: info?.subject ?? "", scene: live.scene, ink: live.ink, overlay: live.overlay,
    overlayCanvas: document.querySelector<HTMLCanvasElement>(".teacher canvas.overlay3d") });
  const endLesson = async () => { saved.current = true; await save().catch(() => {}); send({ t: "end" }); };
  // Lesson ended some other way (time limit): still save the board to this device, once.
  useEffect(() => { if (ended && !saved.current && live.scene.version > 0) { saved.current = true; void save().catch(() => {}); } }, [ended]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3D overlay for a beat: the beat's own (Workbench lessons) or one the AI makes from its talking points (cached).
  const [overlayNote, setOverlayNote] = useState("");
  const overlayFor = async (b: Beat) => {
    if (b.overlay) return send({ t: "overlay", overlay: b.overlay });
    setOverlayNote("Making a 3D overlay…");
    try {
      const r = await api<{ overlay: Overlay; provider: string; cached: boolean }>(`/api/sessions/${id}/overlay`, { method: "POST",
        headers: { "content-type": "application/json", "x-teacher-key": key }, body: JSON.stringify({ topic: b.title, points: b.say }) });
      send({ t: "overlay", overlay: r.overlay });
      setOverlayNote(r.cached ? "" : `3D overlay by ${r.provider}. Check it before relying on it.`);
    } catch (err) { setOverlayNote((err as Error).message); }
  };
  const [seed, setSeed] = useState<ExplainSeed | null>(null); // "Explain live" on a premade beat
  const quiz = (c: Check) => { setQuizAnswer(c.answer); send({ t: "poll", poll: c }); };
  /** A word-bank topic dropped on the board: AI draws it; without AI, the topic becomes the board's title to talk over. */
  const teachTopic = (topic: string) => {
    const t = topic.trim().slice(0, 200);
    if (!t) return;
    if (status?.ai !== "unavailable") return control("request", `Explain this topic visually for the class: ${t}`);
    send({ t: "manual", plan: { decision: "new", topic: t, caption: t, ops: [{ op: "add", object: { id: "topic", type: "text", x: 500, y: 300, text: t, size: "xl", bold: true } }] } });
  };

  return (
    <main className="teacher">
      <header className="bar">
        <strong>{info?.subject || "Live lesson"}</strong>
        <span className={`chip ${live.conn}`}>{ended ? "ended" : live.conn}</span>
        {info && !ended && <span className="chip">⏱ {mmss(info.endsAt - now)} left</span>}
        <span className="chip">👥 {info?.students ?? 0}</span>
        <span className={`chip ai-${status?.ai ?? "idle"}`}>AI: {status?.ai ?? "…"}{status ? ` · ${status.aiCalls} calls` : ""}</span>
        <span className="grow" />
        {!ended && <button className="danger" onClick={() => { if (confirm("End the lesson for everyone? The board is saved to this device.")) void endLesson(); }}>End lesson</button>}
      </header>

      {ended && live.summary ? <Ended id={id} teacherKey={key} first={live.summary} /> : (
        <>
        <nav className="modes" role="tablist" aria-label="Teaching mode">{MODES.map(([m, label, hint]) =>
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)} title={hint}>
            <strong>{label}</strong><span>{hint}</span></button>)}</nav>
        <div className={`layout mode-${mode}`}>
          <section className="stage">
            {!ended && matSeen && <div hidden={mode !== "mat"}><CourseMat session={id} teacherKey={key} onTeach={() => { nav.set({ course: MY_FLOW, lesson: "", beat: 0 }); setMode("board"); }} /></div>}
            {!ended && <div hidden={mode !== "tutor"}><Explainer session={id} teacherKey={key} send={send} onQuiz={quiz} seed={seed} active={mode === "tutor"} /></div>}
            <div hidden={mode !== "board"}>
            <div className={`dropzone ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); teachTopic(e.dataTransfer.getData(DRAG_TYPE)); }}>
              <Board scene={live.scene} event={live.event}>
                <Overlay3D overlay={live.overlay} />
                <InkLayer strokes={live.ink} pen={pen} onStroke={addStroke} onErase={erase} />
              </Board>
            </div>
            <InkToolbar pen={pen} setPen={setPen} onUndo={undo} onSave={() => void save()}
              onClear={() => { if (live.ink.length && confirm("Clear all drawings for everyone?")) send({ t: "ink_clear" }); }} />
            {(live.overlay || overlayNote) && <p className="small row">{overlayNote}{live.overlay && <button onClick={() => send({ t: "overlay", overlay: null })}>Remove 3D overlay</button>}</p>}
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
            {live.poll && <TeacherQuiz poll={live.poll} tally={live.tally} reveal={live.reveal} answer={quizAnswer} students={info?.students ?? 0}
              onReveal={() => send({ t: "reveal" })} onClose={() => send({ t: "poll_close" })} />}
            {nav.course && nav.lesson ? (
              <LessonPlayer course={nav.course} lesson={nav.lesson} beat={nav.place?.beat ?? 0}
                onLesson={(l) => nav.set({ course: nav.course!.id, lesson: l, beat: 0 })} onBeat={(b) => nav.set({ ...nav.place!, lesson: nav.lesson!.id, beat: b })}
                onVisual={showVisual} onQuiz={quiz} onTerm={bank.add}
                onLab={ended ? undefined : (lab) => send({ t: "lab", lab: lab?.id ?? null, custom: lab?.custom })} openLab={live.lab} labStats={live.labStats}
                live={ended ? undefined : { session: id, teacherKey: key }} onOverlay={ended ? undefined : (b) => void overlayFor(b)}
                onExplain={ended ? undefined : (b) => { setSeed({ topic: b.title, source: b.say.join("\n"), n: (seed?.n ?? 0) + 1 }); setMode("tutor"); }} />
            ) : (
              <section className="card"><h3>Teach from a premade course</h3>
                <div className="row"><select defaultValue="" onChange={(e) => e.target.value && nav.set({ course: e.target.value, lesson: "", beat: 0 })} aria-label="Course">
                  <option value="" disabled>Choose a course…</option>{Object.keys(COURSES).map((c) => <option key={c} value={c}>{c.replace(/-/g, " ")}</option>)}
                </select><a href="/courses" target="_blank" rel="noreferrer">Browse the library</a></div>
              </section>
            )}
            {nav.course && <p className="small"><button onClick={() => nav.set(null)}>Leave the course</button></p>}
            {!ended && <Workbench session={id} teacherKey={key} topics={bank.words} onTeach={(l) => nav.set({ course: MY_COURSE, lesson: l, beat: 0 })} />}
            </div>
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
            <div className="card board-only">
              <h3>My word bank</h3>
              <WordBank bank={bank} onUse={teachTopic} />
            </div>
            <div className="card board-only">
              <h3>Templates (no AI needed)</h3>
              <TemplatePicker onPick={(plan) => send({ t: "manual", plan })} />
            </div>
            <div className="card log board-only">
              <h3>Transcript</h3>
              <div className="lines" aria-live="off">{live.lines.slice(-8).map((l, i) => <p key={i}>{l}</p>)}</div>
              {live.notes.length > 0 && <ul className="notes">{live.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            </div>
          </aside>
        </div>
        </>
      )}
    </main>
  );
}

/** After class: the saved lesson (with its notes as they are written), the live summary until it loads. */
function Ended({ id, teacherKey, first }: { id: string; teacherKey: string; first: Summary }) {
  const { s, reload } = useSummary(id);
  return <SummaryView s={s ?? first} teacherKey={teacherKey} onNotes={reload} />;
}
