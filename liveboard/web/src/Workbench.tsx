// Workbench: pick a topic (from the word bank or typed), the server's AI router drafts a full lesson (Gemini now,
// Claude Haiku once its key is set), and the teacher previews it, teaches it with the normal lesson player, and keeps
// it in "My lessons" (this browser only) or downloads it as JSON. AI keys never reach the browser.
import { useEffect, useState } from "react";
import { api } from "./api.ts";
import type { Course, Lesson } from "../../courses/kit.ts";

export const MY_COURSE = "my-lessons";
type AiLesson = Lesson & { prerequisites?: string[]; aiGenerated?: true };
interface Shared { id: string; title: string; minutes: number; beats: number }
interface Result { lesson: AiLesson; dropped: string[]; provider: string; model: string }
const STORE = "lb-my-lessons";

export function loadMyLessons(): AiLesson[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(v) ? v.filter((l) => l && typeof l.id === "string" && typeof l.title === "string" && Array.isArray(l.beats) && l.beats.length
      && l.beats.every((b: { title?: unknown; say?: unknown }) => b && typeof b.title === "string" && Array.isArray(b.say))) : [];
  } catch { return []; }
}
function storeMyLessons(list: AiLesson[]) { try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, 30))); } catch { /* full or private mode */ } }

/** The teacher's saved AI lessons as a course, so the normal lesson player can teach them. */
export const myCourse = (lessons: AiLesson[]): Course => ({
  id: MY_COURSE, title: "My lessons (AI drafts)", category: "Workbench", level: "Mixed", hours: 0, blurb: "", audience: "",
  outcomes: [], tools: [], modules: [{ id: "my", title: "My lessons", lessons }],
});

function download(l: AiLesson) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(l, null, 2)], { type: "application/json" }));
  a.download = `${l.title.replace(/[^\w-]+/g, "-").toLowerCase() || "lesson"}.json`;
  a.click(); URL.revokeObjectURL(a.href);
}

export function Workbench({ session, teacherKey, topics, onTeach }: { session: string; teacherKey: string; topics: string[]; onTeach(lessonId: string): void }) {
  const [topic, setTopic] = useState(""), [level, setLevel] = useState("beginner"), [minutes, setMinutes] = useState(30), [audience, setAudience] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState(loadMyLessons);
  const [syllabus, setSyllabus] = useState("");
  const [shared, setShared] = useState<Shared[] | null>(null); // null: no institution library (open mode)
  const lib = (q = "", init: RequestInit = {}) => api<unknown>(`/api/sessions/${session}/library${q}`, { ...init, headers: { "content-type": "application/json", "x-teacher-key": teacherKey } });
  const refresh = () => lib().then((v) => setShared(v as Shared[])).catch(() => setShared(null));
  useEffect(() => { void refresh(); }, [session]); // eslint-disable-line react-hooks/exhaustive-deps
  const share = async (l: AiLesson) => {
    try { await lib("", { method: "POST", body: JSON.stringify({ lesson: l }) }); await refresh(); } catch (err) { setError((err as Error).message); }
  };
  const teachShared = async (id: string) => {
    try { teach(await lib(`?id=${encodeURIComponent(id)}`) as AiLesson); } catch (err) { setError((err as Error).message); }
  };

  async function generate(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setResult(null);
    try {
      setResult(await api<Result>(`/api/sessions/${session}/lesson`, { method: "POST",
        headers: { "content-type": "application/json", "x-teacher-key": teacherKey }, body: JSON.stringify({ topic, level, minutes, audience, syllabus }) }));
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const save = (l: AiLesson) => { const next = [l, ...saved.filter((x) => x.id !== l.id)]; storeMyLessons(next); setSaved(next); };
  const remove = (id: string) => { const next = saved.filter((x) => x.id !== id); storeMyLessons(next); setSaved(next); };
  const teach = (l: AiLesson) => { save(l); onTeach(l.id); };

  return (
    <section className="card workbench">
      <h3>Workbench: draft a lesson with AI</h3>
      <form onSubmit={generate}>
        <div className="row">
          <input value={topic} onChange={(e) => setTopic(e.target.value)} list="wb-topics" maxLength={120} required placeholder="Topic, e.g. SQL window functions" aria-label="Lesson topic" />
          <datalist id="wb-topics">{topics.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
        <div className="row">
          <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level">
            <option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option>
          </select>
          <input type="number" min={10} max={90} step={5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Minutes" style={{ width: "5em" }} />
          <input value={audience} onChange={(e) => setAudience(e.target.value)} maxLength={120} placeholder="Audience (optional)" aria-label="Audience" />
          <button className="primary" disabled={busy || topic.trim().length < 2}>{busy ? "Drafting… (up to a minute)" : "Generate lesson"}</button>
        </div>
        <details className="small"><summary>From your syllabus (optional)</summary>
          <textarea value={syllabus} onChange={(e) => setSyllabus(e.target.value)} maxLength={12000} rows={6} aria-label="Syllabus excerpt"
            placeholder="Paste one unit of your syllabus. The lesson follows it, simplified, linked to how it's used in industry today. SQL topics get hands-on labs that are run before you see them." />
          <span className="muted">{syllabus.length}/12000</span>
        </details>
      </form>
      {error && <p className="error small">{error}</p>}
      {result && (
        <div className="notice">
          <strong>{result.lesson.title}</strong> · {result.lesson.beats.length} beats · {result.lesson.minutes} min
          <p className="small muted">AI-generated by {result.provider} ({result.model}). Read it before class: facts can be wrong, and code walkthroughs were not run
            {result.lesson.beats.some((b) => b.lab) ? " (🧪 labs were run and return rows; check the answers)" : ""}.
            {result.dropped.length > 0 && ` ${result.dropped.length} part(s) failed the board checks and were left out.`}</p>
          {result.lesson.prerequisites?.length ? <p className="small">Students should already know: {result.lesson.prerequisites.join("; ")}</p> : null}
          <ol className="small">{result.lesson.beats.map((b, i) => <li key={i}>{b.title}{b.visual ? " 🖼" : ""}{b.check ? " ❓" : ""}{b.lab ? " 🧪" : ""}</li>)}</ol>
          <div className="row">
            <button className="primary" onClick={() => teach(result.lesson)}>Teach this lesson</button>
            <button onClick={() => save(result.lesson)}>Save to My lessons</button>
            <button onClick={() => download(result.lesson)}>Download JSON</button>
            {shared && <button onClick={() => share(result.lesson)}>Share with my institution</button>}
          </div>
        </div>
      )}
      {saved.length > 0 && <details className="small"><summary>My lessons ({saved.length}, saved in this browser)</summary>
        <ul>{saved.map((l) => <li key={l.id}>{l.title} <button onClick={() => onTeach(l.id)}>Teach</button> <button onClick={() => download(l)}>JSON</button> {shared && <button onClick={() => share(l)}>Share</button>} <button onClick={() => remove(l.id)} aria-label={`Delete ${l.title}`}>✕</button></li>)}</ul>
      </details>}
      {shared && <details className="small"><summary>Institution library ({shared.length}, shared by your colleagues)</summary>
        {shared.length ? <ul>{shared.map((l) => <li key={l.id}>{l.title} · {l.beats} beats · {l.minutes} min <button onClick={() => teachShared(l.id)}>Teach</button>{" "}
          <button onClick={() => lib("", { method: "POST", body: JSON.stringify({ delete: l.id }) }).then(refresh)} aria-label={`Remove ${l.title} from the library`}>✕</button></li>)}</ul>
          : <p className="muted">Nothing shared yet. Generate a lesson and press "Share with my institution".</p>}
      </details>}
    </section>
  );
}
