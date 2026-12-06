// Teach from a premade course: pick a lesson, move beat by beat. Each beat shows its visual on the board (live:
// every student sees it), gives the teacher their talking points, and can launch a quiz. Talking points are
// teacher-only; they never reach the students' screens.
import { useEffect, useState } from "react";
import { runnableFor, type Beat, type Check, type Course, type Lesson, type Visual } from "../../courses/kit.ts";
import { SqlLab } from "./SqlLab.tsx";
import NOTEBOOKS from "../../courses/notebooks/index.json" with { type: "json" };

const COLAB = "https://colab.research.google.com/github/Dhruv-patel0506/Visual-E-Learning/blob/main/liveboard/courses/notebooks";
const hasNotebook = (c: string, l: string) => Object.hasOwn(NOTEBOOKS, c) && (NOTEBOOKS as Record<string, string[]>)[c].includes(l);

export const allLessons = (c: Course) => c.modules.flatMap((m) => m.lessons.map((l) => ({ module: m, lesson: l })));
/** The beat's SQL lab: a course walkthrough's (by id) or an AI-written one (sent in full). */
export interface BeatLab { id?: string; starter: string; custom?: { setup: string; solution: string } }
export function labOf(b?: Beat): BeatLab | null {
  if (b?.lab) return { starter: b.lab.solution, custom: b.lab };
  for (const op of b?.visual?.ops ?? []) {
    const o = (op as { object?: { type?: string; language?: string; lines?: { code: string }[] } }).object;
    const r = o?.type === "code" && o.language === "sql" ? runnableFor(o) : undefined;
    if (r) return { id: r.id, starter: r.source };
  }
  return null;
}
export const planOf = (v: Visual) => ({ schemaVersion: "1", decision: "new", topic: v.topic, caption: v.caption ?? "", ops: v.ops });

interface Props {
  course: Course; lesson: Lesson; beat: number;
  onLesson(id: string): void; onBeat(i: number): void; onVisual(v: Visual): void;
  onQuiz?(c: Check): void; onTerm?(t: string): void;
  /** Live lessons: open (or close, with null) the beat's SQL lab on students' screens. */
  /** Live lessons: show a 3D overlay for this beat (its own, or one the AI makes). */
  onOverlay?(b: Beat): void;
  /** Hand the beat to the Live Explainer: the AI teaches it by drawing, with narration. */
  onExplain?(b: Beat): void;
  onLab?(lab: BeatLab | null): void; openLab?: { id: string; starter: string } | null; live?: { session: string; teacherKey: string }; labStats?: Record<string, { runs: number; errors: number; matched: number }>;
}

/** Reads the beat aloud with the device's own voice (speech synthesis: nothing is sent to LiveBoard). */
function ReadAloud({ text }: { text: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => () => { if (on) speechSynthesis.cancel(); }, [on]);
  if (typeof speechSynthesis === "undefined") return null;
  const toggle = () => {
    if (on) { speechSynthesis.cancel(); setOn(false); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || "en-US"; u.rate = 0.95; u.onend = u.onerror = () => setOn(false);
    speechSynthesis.cancel(); speechSynthesis.speak(u); setOn(true);
  };
  return <button onClick={toggle} title="Read the talking points aloud on this device">{on ? "⏹ Stop" : "🔊 Read aloud"}</button>;
}

export function LessonPlayer({ course, lesson, beat, onLesson, onBeat, onVisual, onQuiz, onTerm, onLab, openLab, labStats, live, onOverlay, onExplain }: Props) {
  const b = lesson.beats[beat], lab = labOf(b);
  const isOpen = !!lab && !!openLab && (lab.id ? openLab.id === lab.id : openLab.id.startsWith("ai-") && openLab.starter === lab.starter);
  const stats = isOpen ? labStats?.[openLab!.id] : undefined, list = allLessons(course), at = list.findIndex((x) => x.lesson.id === lesson.id);
  useEffect(() => { if (b?.visual) onVisual(b.visual); }, [lesson.id, beat]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (i: number) => {
    if (i >= 0 && i < lesson.beats.length) return onBeat(i);
    const next = list[at + (i < 0 ? -1 : 1)];
    if (next) onLesson(next.lesson.id);
  };
  return (
    <section className="card player">
      <div className="row player-head">
        <select value={lesson.id} onChange={(e) => onLesson(e.target.value)} aria-label="Lesson">
          {course.modules.map((m, mi) => <optgroup key={m.id} label={`${mi + 1}. ${m.title}`}>
            {m.lessons.map((l, li) => <option key={l.id} value={l.id}>{mi + 1}.{li + 1} {l.title} ({l.minutes} min)</option>)}
          </optgroup>)}
        </select>
      </div>
      <details className="goals"><summary>Lesson goals ({lesson.goals.length})</summary><ul>{lesson.goals.map((g, i) => <li key={i}>{g}</li>)}</ul></details>
      {hasNotebook(course.id, lesson.id) && <p className="small notebook">📓 Jupyter notebook with every program in this lesson (outputs included):{" "}
        <a href={`/notebooks/${course.id}/${lesson.id}.ipynb`} download>Download .ipynb</a> ·{" "}
        <a href={`${COLAB}/${course.id}/${lesson.id}.ipynb`} target="_blank" rel="noreferrer">Open in Colab</a></p>}
      <ol className="beats" aria-label="Beats">
        {lesson.beats.map((x, i) => <li key={i}><button className={i === beat ? "on" : ""} onClick={() => onBeat(i)} title={x.title}>{i + 1}</button></li>)}
      </ol>
      {b && <>
        <h3>{beat + 1}. {b.title}</h3>
        <ol className="say">{b.say.map((s, i) => <li key={i}>{s}</li>)}</ol>
        {b.terms && b.terms.length > 0 && <div className="chips">{b.terms.map((t) => <button key={t} type="button" onClick={() => onTerm?.(t)} title="Add to my word bank">＋ {t}</button>)}</div>}
        <div className="row">
          <button onClick={() => go(beat - 1)} disabled={at === 0 && beat === 0}>◀ Back</button>
          {b.visual && <button onClick={() => onVisual(b.visual!)}>Show visual again</button>}
          {b.check && onQuiz && <button onClick={() => onQuiz(b.check!)}>❓ Ask the class</button>}
          {onOverlay && <button onClick={() => onOverlay(b)} title={b.overlay ? "Show this beat's 3D overlay" : "The AI makes a 3D overlay from this beat's talking points"}>🧊 3D overlay</button>}
          {onExplain && <button onClick={() => onExplain(b)} title="The AI teaches this beat by drawing it step by step, with narration">🎬 Explain live</button>}
          <ReadAloud key={`${lesson.id}-${beat}`} text={[b.title, ...b.say].join(". ")} />
          {lab && onLab && <button onClick={() => onLab(isOpen ? null : lab)}>{isOpen ? "Close the lab" : "🧪 Open lab for class"}</button>}
          <span className="grow" />
          <button className="primary" onClick={() => go(beat + 1)} disabled={at === list.length - 1 && beat === lesson.beats.length - 1}>
            {beat < lesson.beats.length - 1 ? "Next ▶" : "Next lesson ▶"}</button>
        </div>
        {lab?.custom && <p className="small muted">AI-written lab: it was run and returns rows, but check that the answer is right before class.</p>}
        {isOpen && <p className="small">Lab is open on students' screens{stats ? `: ${stats.runs} runs, ${stats.matched} matched the answer, ${stats.errors} errors` : ""}.</p>}
        {lab && <details className="small"><summary>Try the SQL lab yourself</summary><SqlLab key={lab.id ?? lab.starter} id={lab.id} custom={lab.custom} starter={lab.starter} session={live?.session} teacherKey={live?.teacherKey} /></details>}
        {b.check && !onQuiz && <details className="small"><summary>Quiz: {b.check.question}</summary>
          <ol type="A">{b.check.options.map((o, i) => <li key={i} className={i === b.check!.answer ? "good" : ""}>{o}</li>)}</ol><p>{b.check.why}</p></details>}
      </>}
      <p className="muted small">{course.title} · lesson {at + 1} of {list.length}</p>
    </section>
  );
}
