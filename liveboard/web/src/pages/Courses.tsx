// Course library: browse, read the outline, and rehearse any lesson on a local board (no session, no AI needed).
import { useEffect, useMemo, useState } from "react";
import { loadAll, loadCourse } from "../../../courses/index.ts";
import type { Course, Visual } from "../../../courses/kit.ts";
import { applyOps, applyPlan, emptyScene, steppable, type SceneState } from "../../../shared/scene.ts";
import { parsePlan } from "../../../shared/schema.ts";
import { Board } from "../Board.tsx";
import { LessonPlayer, allLessons, planOf } from "../LessonPlayer.tsx";
import type { SceneEvent } from "../live.ts";

const count = (c: Course) => { const ls = allLessons(c).map((x) => x.lesson); return { lessons: ls.length, beats: ls.reduce((n, l) => n + l.beats.length, 0), minutes: ls.reduce((n, l) => n + l.minutes, 0) }; };

function useCourse(id: string) {
  const [c, setC] = useState<Course | null | undefined>(undefined);
  useEffect(() => { loadCourse(id).then(setC).catch(() => setC(null)); }, [id]);
  return c;
}

export function Catalog() {
  const [all, setAll] = useState<Course[] | null>(null);
  useEffect(() => { loadAll().then(setAll); }, []);
  const groups = useMemo(() => [...new Set((all ?? []).map((c) => c.category))].map((cat) => [cat, all!.filter((c) => c.category === cat)] as const), [all]);
  return (
    <main className="page wide">
      <header className="bar-plain"><h1>Course library</h1><a href="/">Start a live lesson</a></header>
      <p className="muted">Premade courses you can teach live. Every lesson is a sequence of beats: a visual on the shared board, your talking points, and quick quizzes for the class.</p>
      {!all && <p>Loading…</p>}
      {groups.map(([cat, cs]) => (
        <section key={cat}><h2>{cat}</h2>
          <div className="grid">{cs.map((c) => { const n = count(c); return (
            <a key={c.id} className="card course-card" href={`/courses/${c.id}`}>
              <h3>{c.title}</h3><p className="small muted">{c.level} · {n.lessons} lessons · {n.beats} beats · ~{Math.round(n.minutes / 60)} h</p><p className="small">{c.blurb}</p>
            </a>); })}</div>
        </section>
      ))}
    </main>
  );
}

export function CourseOutline({ id }: { id: string }) {
  const c = useCourse(id);
  if (c === undefined) return <main className="page"><p>Loading…</p></main>;
  if (!c) return <main className="page"><p className="error">No such course.</p><a href="/courses">All courses</a></main>;
  const n = count(c);
  return (
    <main className="page">
      <a href="/courses">← All courses</a>
      <h1>{c.title}</h1>
      <p className="lead">{c.blurb}</p>
      <p className="muted small">{c.level} · {c.modules.length} modules · {n.lessons} lessons · {n.beats} beats · ~{Math.round(n.minutes / 60)} hours of class time · for {c.audience}</p>
      <div className="grid two">
        <section className="card"><h3>Students will be able to</h3><ul>{c.outcomes.map((o, i) => <li key={i}>{o}</li>)}</ul></section>
        <section className="card"><h3>Tools used</h3><p>{c.tools.join(" · ")}</p>
          <h3>Take first</h3>
          <p>{c.prerequisites?.length
            ? c.prerequisites.map((p, i) => <span key={p}>{i > 0 && " · "}<a href={`/courses/${p}`}>{p.replace(/-/g, " ")}</a></span>)
            : "No earlier course needed."}</p>
        </section>
      </div>
      {c.modules.map((m, mi) => (
        <section key={m.id} className="card">
          <h2>Module {mi + 1}: {m.title}</h2>
          <ol className="lessons">{m.lessons.map((l) => (
            <li key={l.id}><strong>{l.title}</strong> <span className="muted small">· {l.minutes} min · {l.beats.length} beats{l.beats.some((b) => b.check) ? " · quiz" : ""}</span>
              <div className="small muted">{l.goals.join(" · ")}</div>
              <div className="row"><a href={`/courses/${c.id}/${l.id}`}>Rehearse</a><a href={`/?course=${c.id}&lesson=${l.id}`}>Teach live</a></div>
            </li>))}
          </ol>
        </section>
      ))}
    </main>
  );
}

export function Rehearse({ id, lessonId }: { id: string; lessonId: string }) {
  const c = useCourse(id);
  const [lid, setLid] = useState(lessonId), [beat, setBeat] = useState(0);
  const [scene, setScene] = useState<{ s: SceneState; e: SceneEvent }>({ s: emptyScene(), e: { ops: [], seq: 0 } });
  const show = (v: Visual) => setScene((cur) => {
    const plan = parsePlan(planOf(v)).plan;
    if (!plan) return cur;
    const r = applyPlan(cur.s, plan);
    return { s: r.state, e: { ops: r.applied, seq: cur.e.seq + 1 } };
  });
  const step = (d: number) => setScene((cur) => { // same rule as the live "Step" buttons
    const st = steppable(cur.s);
    if (!st) return cur;
    const r = applyOps(cur.s, [{ op: "step", id: st.id, n: Math.max(0, st.value + d) }]);
    return r.applied.length ? { s: r.state, e: { ops: r.applied, seq: cur.e.seq + 1 } } : cur;
  });
  if (c === undefined) return <main className="page"><p>Loading…</p></main>;
  const lesson = c && allLessons(c).find((x) => x.lesson.id === lid)?.lesson;
  if (!c || !lesson) return <main className="page"><p className="error">No such lesson.</p><a href="/courses">All courses</a></main>;
  return (
    <main className="teacher">
      <header className="bar"><a href={`/courses/${c.id}`}>← {c.title}</a><span className="chip">Rehearsal — only you see this</span><span className="grow" />
        <a className="button primary" href={`/?course=${c.id}&lesson=${lesson.id}`}>Teach this live</a></header>
      <div className="layout">
        <section className="stage">
          <Board scene={scene.s} event={scene.e} />
          <div className="row controls"><button onClick={() => step(-1)}>◀ Step</button><button onClick={() => step(1)}>Step ▶</button></div>
        </section>
        <aside className="side">
          <LessonPlayer course={c} lesson={lesson} beat={beat} onLesson={(l) => { setLid(l); setBeat(0); history.replaceState(null, "", `/courses/${c.id}/${l}`); }}
            onBeat={setBeat} onVisual={show} />
        </aside>
      </div>
    </main>
  );
}
