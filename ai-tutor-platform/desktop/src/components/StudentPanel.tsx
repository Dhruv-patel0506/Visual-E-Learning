// Student panel: my courses and only the topics my teacher has opened (today's first), each with its in-depth
// lesson and visual. Future topics are never sent by the server, so they can't be seen here.
import { useCallback, useEffect, useState } from "react";
import type { Api } from "../api";
import type { TimelineStep, TopicLesson } from "../types/visualSchema";
import LessonView from "./LessonView";

interface OpenTopic { id: string; title: string; summary: string; today: boolean; lesson: TopicLesson | null; visual_cache_id: string | null }
interface CourseView { id: string; title: string; modules: { id: string; title: string; topics: OpenTopic[] }[] }

interface Props {
  api: Api;
  courses: { id: string; title: string }[];
  courseId: string;
  onCourse: (id: string) => void;
  onPlay: (title: string, steps: TimelineStep[], audio: string[]) => void;
  onClose: () => void;
}

export default function StudentPanel({ api, courses, courseId, onCourse, onPlay, onClose }: Props) {
  const [course, setCourse] = useState<CourseView | null>(null);
  const [open, setOpen] = useState<OpenTopic | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setErr("");
    setOpen(null);
    if (!courseId) { setCourse(null); return; }
    try { setCourse(await api.get<CourseView>(`/learn/courses/${courseId}`)); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }, [api, courseId]);
  useEffect(() => { void load(); }, [load]);

  const watch = async (t: OpenTopic) => {
    try {
      const v = await api.get<{ timeline: { concept_title: string; steps: TimelineStep[] }; audio_urls: string[] }>(`/learn/topics/${t.id}/visual`);
      onPlay(v.timeline.concept_title, v.timeline.steps, v.audio_urls);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const all = course?.modules.flatMap((m) => m.topics) ?? [];
  const today = all.filter((t) => t.today);
  return (
    <aside className="lessons panel">
      <header>
        <b>📚 My lessons</b>
        <select value={courseId} onChange={(e) => onCourse(e.target.value)} aria-label="Course">
          {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <button className="icon" onClick={onClose} aria-label="Close lessons">✕</button>
      </header>
      {err && <div className="err">{err}</div>}
      <div className="wb-body">
        {!courses.length && <p className="muted">You aren't enrolled in a course yet. Ask your teacher to add you.</p>}
        {open ? (
          <>
            <button className="link" onClick={() => setOpen(null)}>← All topics</button>
            {open.visual_cache_id && <button className="btn" onClick={() => void watch(open)}>▶ Watch it drawn</button>}
            {open.lesson ? <LessonView title={open.title} lesson={open.lesson} />
              : <p className="muted">Your teacher is still preparing this lesson.</p>}
            <p className="muted">Stuck? Ask the tutor below; it answers within the topics your teacher has opened.</p>
          </>
        ) : course && (
          <>
            {!all.length && <p className="muted">Your teacher hasn't opened any topics yet.</p>}
            {!!today.length && <h3>Today's class</h3>}
            {today.map((t) => <TopicButton key={t.id} t={t} onOpen={setOpen} />)}
            {course.modules.map((m) => (
              <div key={m.id}>
                <h4>{m.title}</h4>
                {m.topics.map((t) => <TopicButton key={t.id} t={t} onOpen={setOpen} />)}
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

function TopicButton({ t, onOpen }: { t: OpenTopic; onOpen: (t: OpenTopic) => void }) {
  return (
    <button className="row-btn" onClick={() => onOpen(t)}>
      <b>{t.title}</b>{t.today && <span className="badge today">today</span>}{t.visual_cache_id && <small>▶</small>}
    </button>
  );
}
