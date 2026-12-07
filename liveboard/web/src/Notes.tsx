// The class notes (written by the AI when the lesson ends) and the student's review page: the same link the student
// joined with shows that day's notes and the final board, for as long as the school keeps the lesson.
import { useEffect, useState } from "react";
import type { Notes } from "../../shared/notes.ts";
import { api } from "./api.ts";
import { Board } from "./Board.tsx";
import type { Summary } from "./live.ts";

export function NotesView({ n }: { n: Notes }) {
  return (
    <article className="notes">
      <h2>{n.title}</h2>
      <p className="notes-summary">{n.summary}</p>
      {n.sections.map((s, i) => <section key={i}>
        <h3>{i + 1}. {s.heading}</h3>
        <ul>{s.points.map((p, j) => <li key={j}>{p}</li>)}</ul>
        {s.formulas.map((f, j) => <div key={j} className="formula"><code>{f.expr}</code>{f.meaning && <span>{f.meaning}</span>}</div>)}
      </section>)}
      {n.terms.length > 0 && <section><h3>Key terms</h3><dl>{n.terms.map((t, i) => <div key={i}><dt>{t.term}</dt><dd>{t.meaning}</dd></div>)}</dl></section>}
      {n.examples.length > 0 && <section><h3>Examples</h3><ul>{n.examples.map((e, i) => <li key={i}>{e}</li>)}</ul></section>}
      {n.questions.length > 0 && <section><h3>Practice questions</h3><ol>{n.questions.map((q, i) =>
        <li key={i}><p>{q.q}</p><details><summary>Show the answer</summary><p>{q.a}</p></details></li>)}</ol></section>}
    </article>
  );
}

/** Notes while they are being written, failed, or missing; the notes once ready. */
export function NotesBlock({ s }: { s: Summary }) {
  if (s.notes && s.notesStatus !== "making") return <NotesView n={s.notes} />;
  if (s.notesStatus === "making" || !s.notesStatus) return <p className="muted">📝 Writing today's notes… (usually under a minute)</p>;
  if (s.notesStatus === "failed") return <p className="error small">The notes could not be written: {s.notesError}</p>;
  return <p className="muted">No notes for this lesson: nothing was taught through LiveBoard to write them from.</p>;
}

/** Polls the saved lesson until its notes are settled. */
export function useSummary(id: string) {
  const [s, setS] = useState<Summary | null>(null), [err, setErr] = useState(""), [n, setN] = useState(0);
  useEffect(() => {
    let alive = true, t: ReturnType<typeof setTimeout> | undefined;
    const load = () => api<Summary>(`/api/sessions/${id}/summary`).then((x) => {
      if (!alive) return; setS(x); setErr("");
      if (!x.notesStatus || x.notesStatus === "making") t = setTimeout(load, 5000);
    }, (e) => { if (alive) setErr((e as Error).message); });
    void load();
    return () => { alive = false; clearTimeout(t); };
  }, [id, n]);
  return { s, err, reload: () => setN((x) => x + 1) };
}

/** The student's link after class: the day's notes, printable, and the final board. */
export function Review({ id }: { id: string }) {
  const { s, err } = useSummary(id);
  if (err) return <main className="center"><p className="error">This lesson could not be found. Ask your teacher for the link.</p></main>;
  if (!s) return <main className="center"><p className="muted">Loading the lesson…</p></main>;
  return (
    <main className="page review">
      <header className="bar no-print"><strong>{s.subject || "Lesson"}</strong>
        <span className="chip">{s.startedAt ? new Date(s.startedAt).toLocaleDateString() : ""} · {s.minutes} min</span>
        <span className="grow" />{s.notes && <button onClick={() => print()}>🖨 Print or save as PDF</button>}</header>
      <NotesBlock s={s} />
      {s.finalScene.objects.length > 0 && <><h3>The board at the end of class</h3>
        <Board scene={s.finalScene} event={{ ops: [], seq: 0 }} /></>}
    </main>
  );
}
