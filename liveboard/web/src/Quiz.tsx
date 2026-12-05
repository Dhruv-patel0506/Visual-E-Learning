// Live check-for-understanding. Students tap an answer on their own screen (anonymous); the teacher sees the
// running count and reveals the answer with a short explanation.
import { useState } from "react";
import type { Poll, Reveal } from "./live.ts";

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

export function StudentQuiz({ poll, reveal, onVote }: { poll: Poll; reveal: Reveal | null; onVote: (i: number) => void }) {
  const [mine, setMine] = useState<{ id: string; i: number } | null>(null);
  const chosen = mine?.id === poll.id ? mine.i : -1, done = reveal?.id === poll.id ? reveal : null;
  return (
    <section className="card quiz" aria-live="polite">
      <h3>Quick check</h3>
      <p className="q">{poll.question}</p>
      <div className="options">
        {poll.options.map((o, i) => (
          <button key={i} disabled={!!done} onClick={() => { setMine({ id: poll.id, i }); onVote(i); }}
            className={[chosen === i && "chosen", done && i === done.answer && "right", done && chosen === i && i !== done.answer && "wrong"].filter(Boolean).join(" ")}>
            <span>{String.fromCharCode(65 + i)}</span> {o}{done && <em> · {pct(done.counts[i], done.total)}%</em>}
          </button>
        ))}
      </div>
      {!done && <p className="muted small">{chosen >= 0 ? "Answer sent — you can still change it." : "Tap an answer. It's anonymous."}</p>}
      {done && <p className={chosen === done.answer ? "good" : "muted"}>{chosen === done.answer ? "✓ Correct! " : chosen >= 0 ? "Not this time. " : ""}{done.why}</p>}
    </section>
  );
}

export function TeacherQuiz({ poll, tally, reveal, answer, students, onReveal, onClose }: { poll: Poll; tally: { counts: number[]; total: number } | null;
  reveal: Reveal | null; answer?: number; students: number; onReveal: () => void; onClose: () => void }) {
  const counts = reveal?.counts ?? tally?.counts ?? poll.options.map(() => 0), total = reveal?.total ?? tally?.total ?? 0;
  return (
    <section className="card quiz teacher-quiz">
      <h3>Quiz live · {total} of {students} answered</h3>
      <p className="q">{poll.question}</p>
      {poll.options.map((o, i) => (
        <div key={i} className={`tally ${(reveal ? reveal.answer : answer) === i ? "right" : ""}`}>
          <span className="label">{String.fromCharCode(65 + i)}. {o}</span>
          <span className="bar"><i style={{ width: `${pct(counts[i], total)}%` }} /></span><span className="n">{counts[i]}</span>
        </div>
      ))}
      <div className="row">{!reveal && <button className="primary" onClick={onReveal}>Reveal answer</button>}<button onClick={onClose}>Close quiz</button></div>
      {reveal && <p className="small">{reveal.why}</p>}
    </section>
  );
}
