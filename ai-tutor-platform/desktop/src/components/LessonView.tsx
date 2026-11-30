// In-depth lesson for one topic: objectives, full sections with worked examples, the teacher's step-by-step
// order (step through it live while drawing with Alt+D), and practice with answers revealed on demand.
import { useState } from "react";
import type { TopicLesson } from "../types/visualSchema";

interface Props {
  title: string;
  lesson: TopicLesson;
  teaching?: boolean; // teacher view: show the live step-by-step presenter
}

export default function LessonView({ title, lesson, teaching }: Props) {
  const [step, setStep] = useState(0);
  const [shown, setShown] = useState<Set<number>>(new Set());
  const steps = lesson.teaching_steps;
  return (
    <article className="lesson">
      <h3>{title}</h3>
      {teaching && (
        <div className="presenter" aria-live="polite">
          <small>Teaching step {step + 1} of {steps.length}</small>
          <p>{steps[step]}</p>
          <div className="row">
            <button className="btn ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>← Back</button>
            <button className="btn" disabled={step === steps.length - 1} onClick={() => setStep(step + 1)}>Next step →</button>
          </div>
        </div>
      )}
      <h4>You will be able to</h4>
      <ul>{lesson.objectives.map((o, i) => <li key={i}>{o}</li>)}</ul>
      {!!lesson.prerequisites?.length && <p className="muted"><b>Before this:</b> {lesson.prerequisites.join(" · ")}</p>}
      {lesson.sections.map((s, i) => (
        <section key={i}>
          <h4>{i + 1}. {s.heading}</h4>
          <p className="prose">{s.explanation}</p>
          {s.worked_example && <div className="example"><b>Worked example</b><p className="prose">{s.worked_example}</p></div>}
          {!!s.common_mistakes?.length && <p className="muted"><b>Common mistakes:</b> {s.common_mistakes.join(" · ")}</p>}
        </section>
      ))}
      <h4>Practice</h4>
      {lesson.practice.map((p, i) => (
        <div key={i} className="practice">
          <p><b>Q{i + 1}.</b> {p.question}</p>
          {shown.has(i) ? <p className="prose answer">{p.answer}</p>
            : <button className="link" onClick={() => setShown(new Set([...shown, i]))}>Show answer</button>}
        </div>
      ))}
    </article>
  );
}
