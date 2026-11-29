// Teacher's Workbench: ingredient mixer, learning-phase selector, transcript -> course builder, asset vault & pins.
import { useCallback, useEffect, useState } from "react";
import type { Api } from "../api";
import type { CourseOutline, Ingredients, LearningPhase, ModuleOutline, TimelineStep } from "../types/visualSchema";

interface ModuleRow { id: string; position: number; title: string; learning_phase: LearningPhase; brief: ModuleOutline;
  visual_cache_id: string | null; pinned_visual_ids: string[] }
interface Course { id: string; title: string; subject_domain: string; learning_phase: LearningPhase; ingredients: Ingredients;
  status: string; error: string; syllabus: CourseOutline | Record<string, never>; modules?: ModuleRow[] }
interface VaultItem { id: string; concept_title: string; visual_type: string; prompt_text: string; hit_count: number; steps: number }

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
  const [vault, setVault] = useState<VaultItem[]>([]);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState({ title: "", audience: "", goals: "", must: "", tools: "", notes: "", language: "English",
    phase: "FOUNDATION" as LearningPhase, prefer3d: false });
  const [paste, setPaste] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);

  const guard = useCallback(async (fn: () => Promise<void>) => {
    setErr("");
    try { await fn(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }, []);
  const load = useCallback(() => guard(async () => setCourses(await api.get<Course[]>("/workbench/courses"))), [api, guard]);
  const open = useCallback((id: string) => guard(async () => setSel(await api.get<Course>(`/workbench/courses/${id}`))), [api, guard]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { // poll while a course is being generated
    if (sel?.status !== "generating") return;
    const t = setInterval(() => void open(sel.id), 3000);
    return () => clearInterval(t);
  }, [sel, open]);
  useEffect(() => {
    if (tab === "vault") void guard(async () => setVault(await api.get<VaultItem[]>(`/workbench/vault?q=${encodeURIComponent(q)}`)));
  }, [tab, q, api, guard]);

  const create = () => guard(async () => {
    const ingredients: Ingredients = { audience: draft.audience, goals: list(draft.goals), must_include: list(draft.must),
      avoid: [], tools: list(draft.tools), notes: draft.notes, language: draft.language, prefer_3d: draft.prefer3d };
    const c = await api.post<Course>("/workbench/courses", { title: draft.title, learning_phase: draft.phase, ingredients });
    await load();
    setSel(c);
  });

  const upload = () => guard(async () => {
    if (!sel) return;
    const form = new FormData();
    form.append("text", paste);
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

  const play = (visualId: string) => guard(async () => {
    const v = await api.get<{ timeline: { concept_title: string; steps: TimelineStep[] }; audio_urls: string[] }>(`/workbench/vault/${visualId}`);
    onPlay(v.timeline.concept_title, v.timeline.steps, v.audio_urls);
  });

  const pin = (moduleId: string, visualId: string) => guard(async () => {
    await api.post(`/workbench/modules/${moduleId}/pins`, { visual_id: visualId });
    if (sel) await open(sel.id);
  });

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
      {tab === "courses" && !sel && (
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
      {tab === "courses" && sel && (
        <div className="wb-body">
          <button className="link" onClick={() => { setSel(null); void load(); }}>← All courses</button>
          <h3>{sel.title} <span className={`badge ${sel.status}`}>{sel.status}</span></h3>
          {sel.error && <div className="err">{sel.error}</div>}
          <label>Learning phase<select value={sel.learning_phase} onChange={(e) => void setPhase(e.target.value as LearningPhase)}>
            {PHASES.map((ph) => <option key={ph.value} value={ph.value}>{ph.label}</option>)}</select></label>
          <h4>Build from lectures (any subject, any language)</h4>
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste a raw transcript…" />
          <input type="file" multiple accept=".txt,.vtt,.srt,.md,.json" onChange={(e) => setFiles(e.target.files)} />
          <button className="btn" disabled={sel.status === "generating" || (!paste.trim() && !files?.length)} onClick={() => void upload()}>
            {sel.status === "generating" ? "Building…" : "Build course"}</button>
          {"title" in sel.syllabus && <p className="muted">{(sel.syllabus as CourseOutline).market_context}</p>}
          {(sel.modules ?? []).map((m) => (
            <div key={m.id} className="module">
              <div className="module-head"><b>{m.position + 1}. {m.title}</b><span className="badge">{m.learning_phase}</span></div>
              <p><b>Project:</b> {m.brief.project}</p>
              <p className="muted"><b>Deliverables:</b> {m.brief.deliverables.join(" · ")}</p>
              {!!m.brief.case_studies?.length && <p className="muted"><b>Case studies:</b> {m.brief.case_studies.join(" · ")}</p>}
              {!!m.brief.industry_tools?.length && <p className="muted"><b>Tools:</b> {m.brief.industry_tools.join(", ")}</p>}
              <div className="row">
                {m.visual_cache_id && <button className="btn" onClick={() => void play(m.visual_cache_id!)}>▶ Teach this visual</button>}
                {m.pinned_visual_ids.map((v) => <button key={v} className="btn ghost" onClick={() => void play(v)}>▶ Pinned</button>)}
              </div>
            </div>
          ))}
        </div>
      )}
      {tab === "vault" && (
        <div className="wb-body">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search saved visuals…" aria-label="Search vault" />
          {vault.map((v) => (
            <div key={v.id} className="vault-item">
              <div><b>{v.concept_title}</b><small>{v.visual_type} · {v.steps} steps · reused {v.hit_count}×</small></div>
              <div className="row">
                <button className="btn" onClick={() => void play(v.id)}>▶</button>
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
