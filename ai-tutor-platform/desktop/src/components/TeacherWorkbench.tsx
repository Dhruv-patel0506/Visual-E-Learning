// Teacher's Workbench: ingredient mixer, learning phase, lectures -> course, topics (what I teach / what students
// see / today's class), in-depth lessons with a live step-by-step presenter, students, asset vault & pins.
import { useCallback, useEffect, useState } from "react";
import type { Api } from "../api";
import type { CourseOutline, Ingredients, LearningPhase, ModuleOutline, TimelineStep, TopicLesson } from "../types/visualSchema";
import LessonView from "./LessonView";

interface TopicRow { id: string; module_id: string; title: string; depth: "in_depth" | "overview"; summary: string;
  included: boolean; unlocked: boolean; today: boolean; lesson: TopicLesson | null; visual_cache_id: string | null }
interface ModuleRow { id: string; position: number; title: string; learning_phase: LearningPhase; brief: ModuleOutline;
  visual_cache_id: string | null; pinned_visual_ids: string[]; topics: TopicRow[] }
interface Course { id: string; title: string; subject_domain: string; learning_phase: LearningPhase; ingredients: Ingredients;
  status: string; error: string; syllabus: CourseOutline | Record<string, never>; today_topic_ids: string[]; modules?: ModuleRow[] }
interface VaultItem { id: string; concept_title: string; visual_type: string; prompt_text: string; hit_count: number; steps: number }
interface Student { id: string; email: string; active: boolean }

const PHASES: { value: LearningPhase; label: string }[] = [
  { value: "FOUNDATION", label: "Foundation — intuition first" },
  { value: "GUIDED_PRACTICE", label: "Guided practice — coach, don't lecture" },
  { value: "MARKET_CAPSTONE", label: "Market capstone — industry-grade projects" },
];
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

interface Props {
  api: Api;
  onPlay: (title: string, steps: TimelineStep[], audio: string[]) => void;
  onClose: () => void;
}

export default function TeacherWorkbench({ api, onPlay, onClose }: Props) {
  const [tab, setTab] = useState<"courses" | "vault">("courses");
  const [courses, setCourses] = useState<Course[]>([]);
  const [sel, setSel] = useState<Course | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [vault, setVault] = useState<VaultItem[]>([]);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState({ title: "", audience: "", goals: "", must: "", tools: "", notes: "", language: "English",
    phase: "FOUNDATION" as LearningPhase, prefer3d: false });
  const [paste, setPaste] = useState("");
  const [names, setNames] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set()); // today's class selection
  const [lesson, setLesson] = useState<TopicRow | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [enroll, setEnroll] = useState({ email: "", password: "" });

  const guard = useCallback(async (fn: () => Promise<void>, label = "") => {
    setErr("");
    setBusy(label);
    try { await fn(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); }
  }, []);
  const load = useCallback(() => guard(async () => setCourses(await api.get<Course[]>("/workbench/courses"))), [api, guard]);
  const open = useCallback((id: string) => guard(async () => {
    const c = await api.get<Course>(`/workbench/courses/${id}`);
    setSel(c);
    setPick(new Set(c.today_topic_ids));
    setStudents(await api.get<Student[]>(`/workbench/courses/${id}/students`));
  }), [api, guard]);
  useEffect(() => { void load(); }, [load]);
  // While a course is building, keep asking the server to continue it. Each call does up to a few minutes of work
  // (serverless hosting) or just reports progress (a background build); one call at a time, never overlapping.
  const building = sel?.status === "generating" ? sel.id : null;
  useEffect(() => {
    if (!building) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const step = async () => {
      try {
        const c = await api.post<Course>(`/workbench/courses/${building}/build-step`);
        if (stop) return;
        setSel(c);
        if (c.status !== "generating") return;
      } catch (e) {
        if (stop) return;
        setErr(e instanceof Error ? e.message : String(e));
      }
      timer = setTimeout(() => void step(), 3000);
    };
    void step();
    return () => { stop = true; clearTimeout(timer); };
  }, [building, api]);
  useEffect(() => {
    if (tab === "vault") void guard(async () => setVault(await api.get<VaultItem[]>(`/workbench/vault?q=${encodeURIComponent(q)}`)));
  }, [tab, q, api, guard]);

  const create = () => guard(async () => {
    const ingredients: Ingredients = { audience: draft.audience, goals: list(draft.goals), must_include: list(draft.must),
      avoid: [], tools: list(draft.tools), notes: draft.notes, language: draft.language, prefer_3d: draft.prefer3d };
    const c = await api.post<Course>("/workbench/courses", { title: draft.title, learning_phase: draft.phase, ingredients });
    await load();
    await open(c.id);
  });

  const upload = () => guard(async () => {
    if (!sel) return;
    const form = new FormData();
    form.append("text", paste);
    form.append("names_to_remove", names);
    Array.from(files ?? []).forEach((f) => form.append("files", f));
    await api.upload(`/workbench/courses/${sel.id}/transcripts`, form);
    setPaste("");
    await open(sel.id);
  });

  const setPhase = (phase: LearningPhase) => guard(async () => {
    if (!sel) return;
    await api.patch(`/workbench/courses/${sel.id}`, { learning_phase: phase });
    await open(sel.id);
  });

  const patchTopic = (t: TopicRow, patch: Partial<Pick<TopicRow, "included" | "unlocked">>) => guard(async () => {
    await api.patch(`/workbench/topics/${t.id}`, patch);
    if (sel) await open(sel.id);
  });

  const saveToday = () => guard(async () => {
    if (!sel) return;
    const c = await api.put<Course>(`/workbench/courses/${sel.id}/today`, { topic_ids: [...pick] });
    setSel(c);
    setPick(new Set(c.today_topic_ids));
  });

  const playVisual = (visualId: string) => guard(async () => {
    const v = await api.get<{ timeline: { concept_title: string; steps: TimelineStep[] }; audio_urls: string[] }>(`/workbench/vault/${visualId}`);
    onPlay(v.timeline.concept_title, v.timeline.steps, v.audio_urls);
  });

  const prepare = (t: TopicRow, what: "lesson" | "visual") => guard(async () => {
    const updated = await api.post<TopicRow>(`/workbench/topics/${t.id}/${what}`);
    setLesson(updated);
    if (sel) await open(sel.id);
  }, what === "lesson" ? "Writing the lesson…" : "Drawing the visual…");

  const pin = (moduleId: string, visualId: string) => guard(async () => {
    await api.post(`/workbench/modules/${moduleId}/pins`, { visual_id: visualId });
    if (sel) await open(sel.id);
  });

  const addStudent = () => guard(async () => {
    if (!sel) return;
    await api.post(`/workbench/courses/${sel.id}/students`, { email: enroll.email, password: enroll.password || null });
    setEnroll({ email: "", password: "" });
    setStudents(await api.get<Student[]>(`/workbench/courses/${sel.id}/students`));
  });
  const removeStudent = (s: Student) => guard(async () => {
    if (!sel) return;
    await api.del(`/workbench/courses/${sel.id}/students/${s.id}`);
    setStudents(await api.get<Student[]>(`/workbench/courses/${sel.id}/students`));
  });

  const togglePick = (id: string) => setPick((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const openCount = sel?.modules?.flatMap((m) => m.topics).filter((t) => t.unlocked).length ?? 0;

  return (
    <aside className="workbench panel">
      <header>
        <b>🧰 Teacher's Workbench</b>
        <nav>
          <button className={`tab ${tab === "courses" ? "on" : ""}`} onClick={() => setTab("courses")}>Courses</button>
          <button className={`tab ${tab === "vault" ? "on" : ""}`} onClick={() => setTab("vault")}>Asset vault</button>
        </nav>
        <button className="icon" onClick={onClose} aria-label="Close workbench">✕</button>
      </header>
      {err && <div className="err">{err}</div>}
      {busy && <div className="muted" role="status" style={{ padding: "0 14px" }}>{busy}</div>}

      {tab === "courses" && lesson?.lesson && (
        <div className="wb-body">
          <button className="link" onClick={() => setLesson(null)}>← Back to topics</button>
          <div className="row">
            {lesson.visual_cache_id
              ? <button className="btn" onClick={() => void playVisual(lesson.visual_cache_id!)}>▶ Teach the visual</button>
              : <button className="btn" onClick={() => void prepare(lesson, "visual")}>Prepare 2D/3D visual</button>}
            <button className="btn ghost" onClick={() => void prepare(lesson, "lesson")}>Rewrite lesson</button>
          </div>
          <p className="muted">Alt+D to draw over anything while you teach; Alt+C clears.</p>
          <LessonView title={lesson.title} lesson={lesson.lesson} teaching />
        </div>
      )}

      {tab === "courses" && !lesson?.lesson && !sel && (
        <div className="wb-body">
          <h3>Your courses</h3>
          {courses.map((c) => (
            <button key={c.id} className="row-btn" onClick={() => void open(c.id)}>
              <b>{c.title}</b><span className={`badge ${c.status}`}>{c.status}</span><small>{c.learning_phase}</small>
            </button>
          ))}
          <h3>New course — mix your ingredients</h3>
          <label>Title<input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <label>Learning phase<select value={draft.phase} onChange={(e) => setDraft({ ...draft, phase: e.target.value as LearningPhase })}>
            {PHASES.map((ph) => <option key={ph.value} value={ph.value}>{ph.label}</option>)}</select></label>
          <label>Audience<input value={draft.audience} onChange={(e) => setDraft({ ...draft, audience: e.target.value })} placeholder="e.g. final-year B.Com students" /></label>
          <label>Goals (comma separated)<input value={draft.goals} onChange={(e) => setDraft({ ...draft, goals: e.target.value })} /></label>
          <label>Must include<input value={draft.must} onChange={(e) => setDraft({ ...draft, must: e.target.value })} /></label>
          <label>Industry tools<input value={draft.tools} onChange={(e) => setDraft({ ...draft, tools: e.target.value })} /></label>
          <label>Teaching language<input value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })} /></label>
          <label>Notes for the AI<textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={draft.prefer3d} onChange={(e) => setDraft({ ...draft, prefer3d: e.target.checked })} /> Prefer 3D visuals</label>
          <button className="btn" disabled={draft.title.trim().length < 2} onClick={() => void create()}>Create course</button>
        </div>
      )}

      {tab === "courses" && !lesson?.lesson && sel && (
        <div className="wb-body">
          <button className="link" onClick={() => { setSel(null); void load(); }}>← All courses</button>
          <h3>{sel.title} <span className={`badge ${sel.status}`}>{sel.status}</span></h3>
          {sel.error && <div className="err">{sel.error}</div>}
          <label>Learning phase<select value={sel.learning_phase} onChange={(e) => void setPhase(e.target.value as LearningPhase)}>
            {PHASES.map((ph) => <option key={ph.value} value={ph.value}>{ph.label}</option>)}</select></label>

          <h4>Add lectures (any subject, any language) — the course is rebuilt from all of them</h4>
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste a raw transcript…" />
          <input type="file" multiple accept=".txt,.vtt,.srt,.md,.json" onChange={(e) => setFiles(e.target.files)} />
          <label>Names to remove (comma separated; speaker names and enrolled students are removed automatically)
            <input value={names} onChange={(e) => setNames(e.target.value)} placeholder="e.g. Rahul, Ms Iyer" /></label>
          <button className="btn" disabled={sel.status === "generating" || (!paste.trim() && !files?.length)} onClick={() => void upload()}>
            {sel.status === "generating" ? "Building… (keep this panel open)" : "Add lectures & rebuild"}</button>
          {"title" in sel.syllabus && <p className="muted">{(sel.syllabus as CourseOutline).market_context}</p>}

          {!!sel.modules?.length && <>
            <h3>Topics from your lectures</h3>
            <p className="muted">Tick <b>I teach</b> for topics you cover. Students only see topics that are <b>open</b> ({openCount} now).
              Pick today's topics and press <b>Set today's class</b> to open them.</p>
            <div className="row">
              <button className="btn" onClick={() => void saveToday()}>Set today's class ({pick.size})</button>
            </div>
          </>}
          {(sel.modules ?? []).map((m) => (
            <div key={m.id} className="module">
              <div className="module-head"><b>{m.position + 1}. {m.title}</b><span className="badge">{m.learning_phase}</span></div>
              <p className="muted"><b>Project:</b> {m.brief.project}</p>
              {m.topics.map((t) => (
                <div key={t.id} className={`topic-row ${t.included ? "" : "locked"}`}>
                  <input type="checkbox" checked={pick.has(t.id)} disabled={!t.included} onChange={() => togglePick(t.id)}
                    aria-label={`Teach ${t.title} today`} title="Today's class" />
                  <div className="grow"><b>{t.title}</b> <span className={`badge ${t.depth}`}>{t.depth === "in_depth" ? "in depth" : "mentioned"}</span>
                    {t.today && <span className="badge today">today</span>}<small>{t.summary}</small></div>
                  <label className="chip"><input type="checkbox" checked={t.included}
                    onChange={(e) => void patchTopic(t, { included: e.target.checked })} /> I teach</label>
                  <label className="chip"><input type="checkbox" checked={t.unlocked} disabled={!t.included}
                    onChange={(e) => void patchTopic(t, { unlocked: e.target.checked })} /> Open</label>
                  {t.lesson ? <button className="btn ghost" onClick={() => setLesson(t)}>Lesson</button>
                    : t.included && <button className="btn ghost" onClick={() => void prepare(t, "lesson")}>Prepare</button>}
                </div>
              ))}
              <div className="row">
                {m.visual_cache_id && <button className="btn ghost" onClick={() => void playVisual(m.visual_cache_id!)}>▶ Module visual</button>}
                {m.pinned_visual_ids.map((v) => <button key={v} className="btn ghost" onClick={() => void playVisual(v)}>▶ Pinned</button>)}
              </div>
            </div>
          ))}

          <h3>Students ({students.length})</h3>
          {students.map((s) => (
            <div key={s.id} className="row"><span className="grow">{s.email}</span>
              <button className="btn ghost" onClick={() => void removeStudent(s)}>Remove</button></div>
          ))}
          <div className="row">
            <input type="email" value={enroll.email} onChange={(e) => setEnroll({ ...enroll, email: e.target.value })} placeholder="student@email" aria-label="Student email" />
            <input type="password" value={enroll.password} onChange={(e) => setEnroll({ ...enroll, password: e.target.value })}
              placeholder="First password (new students)" aria-label="First password" />
            <button className="btn" disabled={!enroll.email} onClick={() => void addStudent()}>Enrol</button>
          </div>
        </div>
      )}

      {tab === "vault" && (
        <div className="wb-body">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search saved visuals…" aria-label="Search vault" />
          {vault.map((v) => (
            <div key={v.id} className="vault-item">
              <div><b>{v.concept_title}</b><small>{v.visual_type} · {v.steps} steps · reused {v.hit_count}×</small></div>
              <div className="row">
                <button className="btn" onClick={() => void playVisual(v.id)}>▶</button>
                {sel?.modules?.length ? (
                  <select defaultValue="" onChange={(e) => e.target.value && void pin(e.target.value, v.id)} aria-label="Pin to module">
                    <option value="">Pin to module…</option>
                    {sel.modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                  </select>
                ) : null}
              </div>
            </div>
          ))}
          {!vault.length && <p className="muted">Nothing saved yet — every answer the tutor draws is stored here for reuse.</p>}
        </div>
      )}
    </aside>
  );
}
