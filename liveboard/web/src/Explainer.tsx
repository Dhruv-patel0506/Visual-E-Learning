// Live Explainer: the AI teaches by drawing while a voice narrates, part after part, for minutes or hours.
//  - Topic course: a topic and a length (15 min to 4 h) -> a sequential plan of ~5-minute parts.
//  - Transcript course: a lecture transcript (any language, .txt/.srt/.vtt) -> English text, key-concept table and a
//    plan that follows the lecture; each part is taught from its own paragraphs, in more depth, with drawings.
//  - Quick explain: one topic or question, one part.
// Parts are drawn ahead in the background (the next two), so teaching runs on without waits. A question asked
// mid-course is answered with its own drawing, then the course continues where it was. Narration uses this device's
// voices (nothing is sent anywhere). With "Show on students' screens" the drawing and caption follow on every screen.
// Each part also gets an interactive 3D model from the 3D engine, built on the spot and synced to the narration.
// Scenes and models are saved on the server once made, so the same part in a later class costs nothing; "Prepare
// class" draws every part (2D and 3D) before the lesson, so a long class never waits.
import { useEffect, useRef, useState } from "react";
import { api } from "./api.ts";
import { parseScene, type Mode, type Scene } from "../../shared/sketch.ts";
import type { Check } from "../../courses/kit.ts";
import { SketchStage, LessonCard } from "./Sketch.tsx";
import { parseModel, type Model3D } from "../../shared/model3d.ts";
import { Model3DView } from "./Model3DView.tsx";
import { clipSettled, useClips } from "./Clip.tsx";
import { runPython } from "./pyrun.ts";
import { pool } from "./pool.ts";

interface Part { title: string; goal: string; module: string; paras?: [number, number]; kind?: "lab" | "improve"; mode?: Mode }
/** The plan's visual mode decides what is made for a part: 3D for "3d"/"video3d", video for "video3d" (no mode: both). */
const wants3d = (p?: Part) => !p?.mode || p.mode === "3d" || p.mode === "video3d";
const wantsVideo = (p?: Part) => !!p && !p.kind && (!p.mode || p.mode === "video3d");
const CODEY = /\b(python|code|coding|program\w*|sql|pandas|numpy|machine learning|data science|algorithm\w*|function\w*|javascript|django|api|regression|loops?|class(es)?)\b/i;
/** Deep courses with code labs: every point becomes the concept, a lab that runs real code, and an improved version. */
const withLabs = (parts: Part[]): Part[] => parts.flatMap((p) => [p, { ...p, title: `Lab · ${p.title}`, kind: "lab" as const },
  { ...p, title: `Better code · ${p.title}`, kind: "improve" as const }]);
interface Course {
  deep?: boolean; variant?: number; // variant: "fresh designs" (a new take on parts made before) instead of reusing them
  title: string; summary: string; parts: Part[]; level: string;
  concepts: { term: string; meaning: string; example: string }[]; language?: string; paragraphs?: string[];
}
type Slot = Scene | { error: string } | "loading";
type MSlot = Model3D | { error: string } | "loading";
const isModel = (v: MSlot | undefined): v is Model3D => !!v && typeof v === "object" && "parts" in v;
/** Saved scenes and models, re-checked on the way in (a file or browser storage is never trusted). */
function checked(v: { scenes?: object; models?: object }) {
  const scenes: Record<number, Scene> = {}, models: Record<string, Model3D> = {};
  for (const [k, s] of Object.entries(v.scenes ?? {})) { const r = parseScene(s); if ("scene" in r) scenes[Number(k)] = r.scene; }
  for (const [k, m] of Object.entries(v.models ?? {})) { const r = parseModel(m); if ("model" in r && /^p\d+$/.test(k)) models[k] = r.model; }
  return { scenes, models };
}
const STORE = "lb-explainer", isScene = (v: Slot | undefined): v is Scene => !!v && typeof v === "object" && "steps" in v;
export interface ExplainSeed { topic: string; source: string; n: number }

function load(): { course: Course; scenes: Record<number, Scene>; models: Record<string, Model3D>; part: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (!v?.course?.parts?.length) return null;
    return { course: v.course, ...checked(v), part: Math.min(v.part ?? 0, v.course.parts.length - 1) };
  } catch { return null; }
}
const done = (course: Course, scenes: Record<number, Slot>, models: Record<string, MSlot>) => ({ course,
  scenes: Object.fromEntries(Object.entries(scenes).filter(([, s]) => isScene(s))), models: Object.fromEntries(Object.entries(models).filter(([k, m]) => isModel(m) && k.startsWith("p"))) });
function store(course: Course | null, scenes: Record<number, Slot>, models: Record<string, MSlot>, part: number) {
  try { localStorage.setItem(STORE, JSON.stringify(course ? { ...done(course, scenes, models), part } : null)); }
  catch { try { localStorage.setItem(STORE, JSON.stringify(course ? { ...done(course, scenes, {}), part } : null)); } catch { /* full or private mode */ } }
}
function download(course: Course, scenes: Record<number, Slot>, models: Record<string, MSlot>) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(done(course, scenes, models))], { type: "application/json" }));
  a.download = `${course.title.replace(/[^\w-]+/g, "-").toLowerCase() || "course"}.explainer.json`;
  a.click(); URL.revokeObjectURL(a.href);
}
/** Typing in a field never triggers a hotkey. */
export const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));

const sentences = (t: string) => t.match(/[^.!?]+[.!?]*\s*/g) ?? [t];

/** active: the Live Tutor is the tab on screen (hotkeys work only then; leaving it stops the narration). */
export function Explainer({ session, teacherKey, send, onQuiz, seed, active = true }:
  { session: string; teacherKey: string; send(m: object): void; onQuiz?(c: Check): void; seed?: ExplainSeed | null; active?: boolean }) {
  const saved = useRef(load());
  const [mode, setMode] = useState<"topic" | "transcript" | "quick" | "code">("topic");
  const [deep, setDeep] = useState(true), [labs, setLabs] = useState<boolean | null>(null); // null: on for programming topics
  const [code, setCode] = useState(""), [stdin, setStdin] = useState(""), [lang, setLang] = useState<"python" | "other">("python");
  const [topic, setTopic] = useState(""), [level, setLevel] = useState("beginner"), [hours, setHours] = useState(1);
  const [days, setDays] = useState(1), [askFirst, setAskFirst] = useState(true), [reuse, setReuse] = useState(true);
  const [grill, setGrill] = useState<{ q: string; answer: string }[] | null>(null), [live3d, setLive3d] = useState<string | null>(null);
  const [text, setText] = useState(""), [busy, setBusy] = useState(""), [error, setError] = useState("");
  const [course, setCourse] = useState<Course | null>(saved.current?.course ?? null);
  const [scenes, setScenes] = useState<Record<number, Slot>>(saved.current?.scenes ?? {});
  const [part, setPart] = useState(saved.current?.part ?? 0), [step, setStep] = useState(0), [playing, setPlaying] = useState(false);
  const [detour, setDetour] = useState<{ q: string; scene: Scene | null; step: number } | null>(null), [question, setQuestion] = useState("");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]), [voice, setVoice] = useState(""), [rate, setRate] = useState(1), [mute, setMute] = useState(false);
  const [onScreens, setOnScreens] = useState(false), [threeD, setThreeD] = useState(true);
  const [models, setModels] = useState<Record<string, MSlot>>(saved.current?.models ?? {}); // "p<part>" or "q<question>"
  const [view, setView] = useState<"both" | "2d" | "3d" | "video">("both"), [prepare, setPrepare] = useState(false), [video, setVideo] = useState(true);
  const draw = useRef(pool(3)), build = useRef(pool(3)), masked = useRef(new Set<string>()); // Claude draws, Gemini builds 3D, side by side
  const { clips, want: wantClip, retry: retryClip } = useClips(session, teacherKey);
  const stage = useRef<HTMLDivElement>(null), queue = useRef(Promise.resolve()), asked = useRef(new Set<number>());
  const post = <T,>(path: string, body: object) => api<T>(`/api/sessions/${session}/${path}`, { method: "POST",
    headers: { "content-type": "application/json", "x-teacher-key": teacherKey }, body: JSON.stringify(body) });

  const scene = detour ? detour.scene : isScene(scenes[part]) ? scenes[part] as Scene : null;
  const at = detour ? detour.step : step;
  const mkey = detour ? `q${detour.q}` : live3d ?? `p${part}`, mslot = models[mkey], model3d = isModel(mslot) ? mslot : null;
  useEffect(() => store(course, scenes, models, part), [course, scenes, models, part]);

  // Voices of this device (English first), loaded asynchronously by most browsers.
  useEffect(() => {
    if (typeof speechSynthesis === "undefined") return;
    const get = () => setVoices(speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en")));
    get(); speechSynthesis.addEventListener("voiceschanged", get);
    return () => speechSynthesis.removeEventListener("voiceschanged", get);
  }, []);

  // A part from a premade lesson ("Explain live" on a beat): explain it right away.
  useEffect(() => { if (seed) { setMode("quick"); setTopic(seed.topic); void start({ title: seed.topic, goal: "", module: "" }, seed.source); stage.current?.scrollIntoView({ behavior: "smooth" }); } }, [seed?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A quick explain plays at once; a planned course waits for the teacher to press play. */
  function begin(c: Course, first: Record<number, Slot> = {}, play = false, firstModels: Record<string, MSlot> = {}) {
    if (!reuse && c.variant === undefined) c = { ...c, variant: 1 + Math.floor(Math.random() * 1e9) };
    setGrill(null); setLive3d(null); asked.current.clear(); retries.current.clear(); masked.current.clear(); setPrepare(false); setCourse(c); setScenes(first); setModels(firstModels); setPart(0); setStep(0); setDetour(null); setPlaying(play);
  }
  async function start(single?: Part, source = "") {
    setError(""); setPlaying(false);
    if (single) return begin({ title: single.title, summary: "", parts: [single], concepts: [], level, ...(source ? { paragraphs: [source] } : {}) }); // made in the background; the teacher presses Start
    if (mode === "topic" && askFirst && !grill) { // first the 5 questions (each with a default answer), then the plan
      setBusy("Preparing 5 questions…");
      try { setGrill((await post<{ questions: { q: string; answer: string }[] }>("grill", { topic, level })).questions); }
      catch (e) { setError(`${(e as Error).message} You can plan without the questions.`); setGrill([]); } finally { setBusy(""); }
      return;
    }
    setBusy(mode === "transcript" ? "Translating and structuring the transcript…" : days > 1 ? `Planning ${days} days…` : "Planning the course…");
    try {
      type Out = { plan: Omit<Course, "level">; language?: string; paragraphs?: string[] };
      const brief = (grill ?? []).filter((g) => g.answer.trim()).map((g) => `${g.q} ${g.answer.trim()}`).join("\n").slice(0, 2000);
      const r = mode === "transcript" ? await post<Out>("transcript", { text, level }) : await post<Out>("plan", { topic, level, hours, deep, days, brief });
      const extra = r.paragraphs ? { language: r.language, paragraphs: r.paragraphs } : {};
      begin({ ...r.plan, level, ...extra, deep, parts: deep && (labs ?? CODEY.test(topic)) ? withLabs(r.plan.parts) : r.plan.parts });
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  /** Python runs for real in this browser, then the AI narrates the real run; other languages get an AI walk-through. */
  async function explainCode() {
    setError(""); setPlaying(false);
    if (lang === "other") return start({ title: "Explain this code, line by line", goal: "what it does, how each line works, and why it is written this way", module: "Your code" }, code);
    try {
      const run = await runPython(code, stdin, setBusy);
      setBusy("The AI is studying the real run…");
      const r = await post<{ scene: Scene }>("codewalk", { code, run, level, ran: `Python ${run.version ? `via Pyodide ${run.version}` : ""} in this browser` });
      begin({ title: r.scene.title, summary: "", parts: [{ title: r.scene.title, goal: "", module: "Your code" }], concepts: [], level }, { 0: r.scene }, true);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  // Draw the current part and the next two in the background: drawings, 3D models and video clips all at once.
  const sourceOf = (c: Course, p: Part) => !c.paragraphs ? "" : p.paras ? c.paragraphs.slice(p.paras[0] - 1, p.paras[1]).join("\n\n").slice(0, 12000) : c.paragraphs.join("\n\n").slice(0, 12000);
  const fetchPart = (i: number) => {
    if (!course || i >= course.parts.length || asked.current.has(i) || isScene(scenes[i])) return;
    asked.current.add(i);
    const c = course, p = c.parts[i];
    setScenes((s) => ({ ...s, [i]: "loading" }));
    const make = p.kind ? () => labScene(c, i) : () => post<{ scene: Scene }>("explain", { topic: p.title, goal: p.goal, level: c.level, course: c.parts.length > 1 ? c.title : "",
      part: i + 1, of: c.parts.length, covered: c.parts.slice(0, i).filter((x) => !x.kind).map((x) => x.title), source: sourceOf(c, p), deep: !!c.deep,
      mode: p.mode, variant: c.variant }).then((r) => r.scene);
    const job = () => make()
      .then((sc) => setScenes((s) => ({ ...s, [i]: sc })))
      .catch((e) => {
        asked.current.delete(i); setScenes((s) => ({ ...s, [i]: { error: (e as Error).message } }));
        const n = (retries.current.get(i) ?? 0) + 1; // the AI is often briefly busy: try again on its own, a few times
        retries.current.set(i, n);
        if (n <= 3) setTimeout(() => fetchRef.current(i), 20_000);
      });
    if (p.kind) queue.current = queue.current.then(job); else draw.current(job); // a lab builds on the one before: in order
  };
  const scenesNow = useRef(scenes); scenesNow.current = scenes;
  /** A code lab, built like a programmer works: the AI writes a program, it runs for real here, a failed run goes back
   *  to the AI with the real error (twice at most), then the real run is narrated line by line. "Better code" does the
   *  same starting from the lab's program, asking for a professional rewrite. */
  async function labScene(c: Course, i: number): Promise<Scene> {
    const p = c.parts[i], base = { topic: p.title.replace(/^(Lab|Better code) · /, ""), goal: p.goal, level: c.level, course: c.title };
    const prev = p.kind === "improve" ? scenesNow.current[i - 1] : undefined;
    if (p.kind === "improve" && (!isScene(prev) || !prev.code)) throw new Error("The lab before this part has to be ready first.");
    const said = (sc: Scene) => sc.steps.map((x) => x.out ?? "").filter(Boolean).join("\n");
    type Lab = { code: string; stdin: string; note: string };
    let w = await post<Lab>("codelab", { ...base, mode: p.kind === "improve" ? "improve" : "write",
      ...(isScene(prev) && prev.code ? { code: prev.code.join("\n"), output: said(prev) } : {}) });
    let run = await runPython(w.code, w.stdin, () => {});
    const notes = [w.note];
    for (let k = 0; run.error && k < 2; k++) {
      w = await post<Lab>("codelab", { ...base, mode: "fix", code: w.code, output: run.stdout, error: `${run.error.type} on line ${run.error.line ?? "?"}: ${run.error.message}` });
      notes.push(`It first failed with ${run.error.type}; fixed: ${w.note}`);
      run = await runPython(w.code, w.stdin, () => {});
    }
    const context = `${p.kind === "improve" ? "IMPROVED VERSION of the previous lab's program, for" : "CODE LAB for"} the lesson point "${base.topic}". ${notes.join(" ")}`.slice(0, 600);
    return (await post<{ scene: Scene }>("codewalk", { code: w.code, run, level: c.level, context, ran: `Python ${run.version ? `via Pyodide ${run.version}` : ""} in this browser` })).scene;
  }
  const retries = useRef(new Map<number, number>()), fetchRef = useRef(fetchPart);
  fetchRef.current = fetchPart;
  const near = () => course ? (prepare ? course.parts.map((_, i) => i) : [part, part + 1, part + 2]).filter((i) => i < course.parts.length) : [];
  useEffect(() => { near().forEach(fetchPart); }, [course, part, prepare]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // videos take minutes: asked for with the drawings (also after a reload, or when Video is switched on)
    if (video) near().forEach((i) => { if (wantsVideo(course!.parts[i])) wantClip(course!.parts[i].title); });
  }, [course, part, prepare, video]); // eslint-disable-line react-hooks/exhaustive-deps

  // The 3D model of each drawn scene, built by the AI on its own queue (so 2D drawings are never held up), then reused.
  const fetchModel = (k: string, sc: Scene, question = "", urgent = false) => {
    if (masked.current.has(k) || isModel(models[k])) return;
    masked.current.add(k);
    setModels((m) => ({ ...m, [k]: "loading" }));
    build.current(() => post<{ model3d: Model3D }>("model", { topic: sc.title, steps: sc.steps.map((x) => x.say), question })
      .then((r) => setModels((m) => ({ ...m, [k]: r.model3d })))
      .catch((e) => { setModels((m) => ({ ...m, [k]: { error: (e as Error).message } })); }), urgent);
  };
  useEffect(() => {
    if (!course || !threeD) return;
    for (const [i, sc] of Object.entries(scenes)) if (isScene(sc) && !sc.code && wants3d(course.parts[Number(i)]) && (prepare || (Number(i) >= part && Number(i) <= part + 2))) fetchModel(`p${i}`, sc);
    if (detour?.scene) fetchModel(`q${detour.q}`, detour.scene, detour.q);
  }, [course, scenes, part, prepare, threeD, detour]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = course ? course.parts.filter((p, i) => isScene(scenes[i]) && (!threeD || !wants3d(p) || !!(scenes[i] as Scene).code || isModel(models[`p${i}`]))).length : 0;
  // Is the part on screen fully made (drawing, 3D model, video)? A failed piece counts as done: the rest still teaches.
  const cur = course?.parts[part], clip = wantsVideo(cur) && video ? clips[cur!.title] : undefined;
  const with3d = threeD && !scene?.code && (!!detour || !!live3d || wants3d(cur)); // this part has a 3D model to show
  const has = { draw: !!scene, model: !with3d || isModel(mslot) || (!!mslot && typeof mslot === "object"),
    video: !video || !wantsVideo(cur) || clipSettled(clip) };
  const shownView = !with3d && (view === "both" || view === "3d") ? "2d" : view; // a drawing-only part shows the drawing
  useEffect(() => { // each part opens in the view its mode was planned for
    const m = course?.parts[part]?.mode;
    setLive3d(null); setView(m === "draw" || m === "code" ? "2d" : m === "video3d" && video ? "video" : "both");
  }, [course, part]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // scheduled 3D: at the step the AI chose, the model (made ahead) takes the screen
    if (playing && !detour && scene?.view3d === step && model3d) setView("3d");
  }, [playing, step, scene, model3d, detour]);
  /** "Explain this in 3D": a model built now from the step on screen (it jumps the 3D queue). */
  const explain3d = () => {
    if (!scene || scene.code || !threeD || detour) return;
    const k = `x${part}.${at}`; setLive3d(k); setView("3d");
    fetchModel(k, scene, `Show this exact moment in 3D: ${scene.steps[at].say}`.slice(0, 400), true);
  };
  const allReady = !!detour || (has.draw && has.model && has.video);
  useEffect(() => { if (!active) setPlaying(false); }, [active]); // the teacher went to the whiteboard: stop talking
  useEffect(() => { // hotkeys (and presentation clickers, which send PageUp/PageDown)
    if (!active || !course) return;
    const on = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === " " || k === "s" || k === "S") { if (scene) setPlaying((p) => !p); }
      else if (k === "ArrowRight" || k === "PageDown") next();
      else if (k === "ArrowLeft" || k === "PageUp") prev();
      else if (k >= "1" && k <= "4") setView((["both", "2d", "3d", "video"] as const)[Number(k) - 1]);
      else if (k === "x" || k === "X") explain3d();
      else if (k === "c" || k === "C") { setPlaying(false); setMode("code"); window.scrollTo({ top: 0, behavior: "smooth" }); }
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });

  const next = () => {
    if (!scene) return;
    if (at < scene.steps.length - 1) return detour ? setDetour({ ...detour, step: at + 1 }) : setStep(at + 1);
    if (detour) return setDetour(null);                              // question answered: back to the course
    if (course && part < course.parts.length - 1) { setPart(part + 1); setStep(0); } else setPlaying(false);
  };
  const prev = () => (detour ? setDetour({ ...detour, step: Math.max(0, at - 1) }) : step > 0 ? setStep(step - 1) : part > 0 && (setPart(part - 1), setStep(0)));

  // Autopilot: narrate the step (sentence by sentence: long utterances stall in some browsers), then move on.
  useEffect(() => {
    if (!playing || !scene) return;
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const say = scene.steps[at].say, done = () => { if (alive) timer = setTimeout(next, 700); };
    if (mute || typeof speechSynthesis === "undefined") timer = setTimeout(next, Math.max(4000, say.split(/\s+/).length * 400 / rate));
    else {
      speechSynthesis.cancel();
      const parts = sentences(say), v = voices.find((x) => x.name === voice);
      parts.forEach((t, i) => {
        const u = new SpeechSynthesisUtterance(t);
        u.rate = rate; u.lang = v?.lang ?? "en-US"; if (v) u.voice = v;
        if (i === parts.length - 1) u.onend = u.onerror = done;
        speechSynthesis.speak(u);
      });
    }
    return () => { alive = false; clearTimeout(timer); if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); };
  }, [playing, scene, at, mute, voice, rate]); // eslint-disable-line react-hooks/exhaustive-deps

  // Students' screens follow the drawing.
  const shown = useRef<Scene | null>(null);
  useEffect(() => {
    if (!onScreens) { if (shown.current) send({ t: "explain", scene: null }); shown.current = null; return; }
    if (!scene) return;
    if (shown.current !== scene) { shown.current = scene; shownModel.current = null; send({ t: "explain", scene, step: at }); } else send({ t: "explain_step", step: at });
  }, [onScreens, scene, at]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownModel = useRef<Model3D | null>(null);
  useEffect(() => { // the 3D model follows (the server ties it to the scene shown, and to its step)
    if (!onScreens || !scene || !model3d || !threeD || shownModel.current === model3d) return;
    shownModel.current = model3d; send({ t: "model3d", model: model3d });
  }, [onScreens, scene, model3d, threeD]); // eslint-disable-line react-hooks/exhaustive-deps

  async function ask(q: string) {
    q = q.trim();
    if (!q || !course || detour) return;
    setDetour({ q, scene: null, step: 0 });
    try {
      const p = course.parts[part];
      const r = await post<{ scene: Scene }>("explain", { topic: p.title, question: q, level: course.level, course: course.title, part: part + 1,
        of: course.parts.length, covered: course.parts.slice(0, part + 1).map((x) => x.title), source: sourceOf(course, p) });
      setDetour({ q, scene: r.scene, step: 0 }); setPlaying(true);
    } catch (err) { setDetour(null); setError((err as Error).message); }
  }
  function open(f: File) {
    f.text().then((t) => {
      if (/\.json$/i.test(f.name)) {
        const v = JSON.parse(t), c = v.course as Course;
        if (!c?.title || !Array.isArray(c.parts) || !c.parts.every((p) => typeof p?.title === "string")) throw new Error("not a saved explainer course");
        const { scenes: got, models: gotModels } = checked(v);
        begin({ ...c, concepts: Array.isArray(c.concepts) ? c.concepts : [] }, got, false, gotModels);
      } else { setMode("transcript"); setText(t.slice(0, 120_000)); }
    }).catch((e) => setError(`Could not open ${f.name}: ${(e as Error).message}`));
  }

  const slot = scenes[part], modules = course ? [...new Set(course.parts.map((p) => p.module))] : [];
  return (
    <section className="card explainer">
      <h3>🎬 Live Explainer: the AI teaches by drawing</h3>
      <div className="row tabs" role="tablist">
        {([["topic", "Topic → course"], ["transcript", "Transcript → course"], ["quick", "Quick explain"], ["code", "Explain my code"]] as const).map(([m, label]) =>
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>{label}</button>)}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void (mode === "code" ? explainCode() : mode === "quick" ? start({ title: topic.trim(), goal: "", module: "" }) : start()); }}>
        {mode === "code" ? <>
          <textarea className="mono" value={code} onChange={(e) => setCode(e.target.value)} rows={10} maxLength={12_000} spellCheck={false} aria-label="Your code"
            placeholder={"Paste any code. Python is run for real in this browser and explained line by line with the real values.\n\nscores = [72, 88, 95]\ntotal = 0\nfor s in scores:\n    total += s\nprint(total / len(scores))"} />
          <details className="small"><summary>Input for the program (if it calls input())</summary>
            <textarea className="mono" value={stdin} onChange={(e) => setStdin(e.target.value)} rows={3} maxLength={4000} aria-label="Program input" placeholder="One line per input() call" /></details>
        </> : mode === "transcript" ? <>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={120_000} aria-label="Lecture transcript"
            placeholder="Paste a lecture transcript in any language, or open a .txt / .srt / .vtt file. It is translated into English, structured into a course, and taught part by part with drawings." />
          <p className="small muted">{text.length.toLocaleString()}/120,000 characters. Names of people in the room are replaced by roles.</p>
        </> : <div className="row">
          <input value={topic} onChange={(e) => { setTopic(e.target.value); setGrill(null); }} maxLength={160} aria-label="Explainer topic"
            placeholder={mode === "quick" ? "Topic or question, e.g. How can an F-35B hover?" : "Course topic, e.g. How a language model is built"} />
        </div>}
        <div className="row">
          <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Explainer level">
            <option value="beginner">Beginner (no background)</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option>
          </select>
          {mode === "code" && <select value={lang} onChange={(e) => setLang(e.target.value as typeof lang)} aria-label="Code language">
            <option value="python">Python: run it for real, then explain</option><option value="other">Other language: AI walk-through (not run)</option></select>}
          {mode === "topic" && <label className="small inline" title="Deep: each point is taught like a university tutorial (16-20 steps), about 15 minutes per point">
            <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} /> Deep</label>}
          {mode === "topic" && deep && <label className="small inline" title="For every point: a lab that writes and runs real Python, fixes it from real errors, then an improved version">
            <input type="checkbox" checked={labs ?? CODEY.test(topic)} onChange={(e) => setLabs(e.target.checked)} /> Code labs</label>}
          {mode === "topic" && <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => <option key={d} value={d}>{d === 1 ? "1 day" : `${d} days`}</option>)}</select>}
          {mode === "topic" && <select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Course length">
            {[0.25, 0.5, 1, 2, 3, 4].map((h) => <option key={h} value={h}>{h < 1 ? `${h * 60} minutes` : `${h} hour${h > 1 ? "s" : ""}`}{days > 1 ? " a day" : ""}</option>)}
          </select>}
          {mode === "topic" && <label className="small inline" title="The AI first asks 5 questions about your class (each with a suggested answer), then plans">
            <input type="checkbox" checked={askFirst} onChange={(e) => { setAskFirst(e.target.checked); setGrill(null); }} /> Ask me 5 questions first</label>}
          <label className="small inline" title="On: parts taught before are reused (free, instant). Off: new designs and a new way of teaching, made fresh (costs AI calls)">
            <input type="checkbox" checked={reuse} onChange={(e) => setReuse(e.target.checked)} /> ♻️ Reuse saved designs</label>
          <label className="small file">📂 Open file<input type="file" accept=".txt,.srt,.vtt,.md,.json" onChange={(e) => { const f = e.target.files?.[0]; if (f) open(f); e.target.value = ""; }} /></label>
          <span className="grow" />
          <button className="primary" disabled={!!busy || (mode === "code" ? code.trim().length < 3 : mode === "transcript" ? text.trim().length < 40 : topic.trim().length < 2)}>
            {busy || (mode === "code" ? (lang === "python" ? "▶ Run & explain" : "Explain it") : mode === "quick" ? "Explain it" : mode === "transcript" ? "Translate & build course"
              : grill ? "Plan with these answers" : askFirst ? "Ask me 5 questions →" : "Plan the course")}</button>
        </div>
        {mode === "topic" && grill && grill.length > 0 && <ol className="grill" aria-label="Questions before planning">
          {grill.map((g, i) => <li key={i}><label>{g.q}<textarea rows={2} value={g.answer} maxLength={300} aria-label={`Answer ${i + 1}`}
            onChange={(e) => setGrill(grill.map((x, j) => j === i ? { ...x, answer: e.target.value } : x))} /></label></li>)}
          <p className="small muted">Suggested answers are filled in: change what does not fit your class, then plan.</p></ol>}
      </form>
      {error && <p className="error small">{error}</p>}

      {course && <>
        <div className="row"><strong>{course.title}</strong><span className="muted small">{course.parts.length} part{course.parts.length > 1 ? "s" : ""} · about {course.parts.length * 5} min
          {course.language ? ` · transcript language: ${course.language}` : ""}</span><span className="grow" />
          <button onClick={() => setPrepare(true)} disabled={prepare} title="Draw every part in 2D and 3D now, before class: then nothing waits, and everything is saved for later classes">
            {prepare ? `⚡ Preparing: ${ready}/${course.parts.length} ready` : "⚡ Prepare class"}</button>
          <button onClick={() => download(course, scenes, models)}>Download course</button>
          <button onClick={() => { if (onScreens) send({ t: "explain", scene: null }); shown.current = null; setOnScreens(false); setPlaying(false); setCourse(null); setScenes({}); setModels({}); }} aria-label="Close the course">✕</button></div>
        {course.summary && <p className="small">{course.summary}</p>}
        {course.parts.length > 1 && <div className="flowmap" aria-label="Course flow">
          {modules.map((m, mi) => <div key={m} className="lane"><h4>{mi + 1}. {m || "Course"}</h4><ol>
            {course.parts.map((p, i) => p.module === m && <li key={i}><button className={`${i === part && !detour ? "on" : ""} ${p.kind ?? ""}`} title={p.goal}
              onClick={() => { setDetour(null); setPart(i); setStep(0); }}>{isScene(scenes[i]) ? "✓" : scenes[i] === "loading" ? "…" : scenes[i] ? "⚠" : "○"} {mi + 1}.{course.parts.slice(0, i + 1).filter((x) => x.module === m).length} {p.kind === "lab" ? "🧪 " : p.kind === "improve" ? "🚀 " : ""}{p.title}</button></li>)}
          </ol></div>)}
        </div>}
        {course.concepts.length > 0 && <details className="small"><summary>Key concepts ({course.concepts.length})</summary>
          <table className="concepts"><thead><tr><th>Term</th><th>Meaning</th><th>Example</th></tr></thead>
            <tbody>{course.concepts.map((c) => <tr key={c.term}><td><strong>{c.term}</strong></td><td>{c.meaning}</td><td>{c.example}</td></tr>)}</tbody></table></details>}
        {course.language && course.paragraphs && <details className="small"><summary>English transcript ({course.paragraphs.length} paragraphs)</summary>
          <div className="english">{course.paragraphs.map((p, i) => <p key={i}><span className="muted">P{i + 1}</span> {p}</p>)}</div></details>}

        <div ref={stage} className="explain-stage">
          {course.parts.length > 1 && <div className="course-progress" title={`Part ${part + 1} of ${course.parts.length}`}><div style={{ width: `${((part + (scene ? (at + 1) / scene.steps.length : 0)) / course.parts.length) * 100}%` }} /></div>}
          {detour && <p className="small notice">❓ {detour.q}{detour.scene ? "" : " · drawing the answer…"}</p>}
          {scene ? <div className={`player${scene.code ? " code-walk" : ""}`}>
            <LessonCard scene={scene} step={at} where={detour ? "Your question" : `Part ${part + 1}${course.parts[part].module ? ` · ${course.parts[part].module}` : ""}`} />
            <div className="visual">
              {!scene.code && <div className="seg" role="group" aria-label="View">
                {([["both", "✏️ + 🧊"], ["2d", "✏️ Drawing"], ["3d", "🧊 3D model"], ...(video && !detour && wantsVideo(cur) ? [["video", "🎬 Video"]] as const : [])] as const).map(([v, l]) =>
                  <button key={v} className={shownView === v ? "on" : ""} aria-pressed={shownView === v} onClick={() => setView(v)}>{l}</button>)}
                {threeD && !detour && <button onClick={explain3d} title="Build a 3D model of this exact step now (X)">🧊 Explain in 3D</button>}
              </div>}
              {shownView === "video" && !detour && !scene.code ? <div className="views">{clip?.status === "ready"
                ? <video className="clip" src={clip.url} controls autoPlay loop muted playsInline aria-label={`Video: ${cur?.title}`} />
                : <div className="sketch-wait"><p className={clip?.status === "failed" ? "error small" : "muted"}>{clip?.status === "failed"
                  ? <>{clip.error} <button onClick={() => retryClip(cur!.title)}>Try the video again</button></> : "🎬 Making the video (usually 1–5 minutes)…"}</p></div>}</div>
              : <div className={`views ${shownView}`}>
                {(shownView !== "3d" || scene.code) && <SketchStage scene={scene} step={at} show3d={threeD && !model3d && shownView === "2d"} caption={false} />}
                {shownView !== "2d" && with3d && (model3d ? <Model3DView model={model3d} step={at} onAsk={(q) => void ask(q)} />
                  : <div className="sketch-wait model-wait">{mslot && typeof mslot === "object" && "error" in mslot
                    ? <p className="error small">{mslot.error} <button onClick={() => { masked.current.delete(mkey); fetchModel(mkey, scene, detour?.q ?? (live3d ? `Show this exact moment in 3D: ${scene.steps[at].say}`.slice(0, 400) : ""), true); }}>Try 3D again</button></p>
                    : <p className="muted">🧊 Building the 3D model…</p>}</div>)}
              </div>}
            </div>
          </div> : <div className="sketch-wait">{slot && typeof slot === "object" && "error" in slot
              ? <p className="error">{slot.error}{(retries.current.get(part) ?? 0) <= 3 ? " Retrying in 20 s…" : ""} <button onClick={() => { retries.current.delete(part); fetchPart(part); }}>Try again now</button></p>
              : <p className="muted">✏️ Drawing part {part + 1}: {course.parts[part].title}…</p>}</div>}
          <div className="player-nav">
            <button onClick={prev} aria-label="Previous step">← Back</button>
            <span className="dots" aria-hidden="true">{scene?.steps.map((_, i) => <i key={i} className={i < at ? "done" : i === at ? "now" : ""} />)}</span>
            <span className="small">{scene ? `${at + 1} / ${scene.steps.length}` : ""} · part {part + 1}/{course.parts.length}</span>
            <span className="grow" />
            {!playing && !allReady && <span className="small prep" aria-live="polite" title="Everything is made at the same time, in the background">⏳ Getting ready:
              {" "}✏️ {has.draw ? "✓" : "…"} · 🧊 {has.model ? "✓" : "…"}{video && wantsVideo(cur) ? ` · 🎬 ${has.video ? "✓" : "…"}` : ""}</span>}
            {!playing && allReady && scene && step === 0 && <span className="small ready">✅ Ready to present</span>}
            <button className={`play${allReady && !playing ? " primary" : ""}`} onClick={() => setPlaying(!playing)} disabled={!scene && !playing} title="Start / Stop (Space or S)">
              {playing ? "⏹ Stop" : allReady ? "▶ Start" : "▶ Start anyway"}</button>
            <button className="primary" onClick={next} disabled={!scene} aria-label="Next step">Next →</button>
          </div>
        </div>
        <div className="row controls small">
          <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice"><option value="">Default voice</option>
            {voices.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}</select>
          <select value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Speed">{[0.8, 0.9, 1, 1.1, 1.25].map((r) => <option key={r} value={r}>{r}×</option>)}</select>
          <label className="small"><input type="checkbox" checked={mute} onChange={(e) => setMute(e.target.checked)} /> Mute</label>
          <label className="small" title="Build a 3D model for every part (one more AI call per part, saved for reuse)"><input type="checkbox" checked={threeD} onChange={(e) => setThreeD(e.target.checked)} /> 3D</label>
          <label className="small" title="Make a short video for every part, in the background (billed per second; a topic's video is made once and reused)"><input type="checkbox" checked={video} onChange={(e) => setVideo(e.target.checked)} /> 🎬 Video</label>
          <label className="small"><input type="checkbox" checked={onScreens} onChange={(e) => setOnScreens(e.target.checked)} /> Show on students' screens</label>
          <span className="grow" />
          <button onClick={() => stage.current?.requestFullscreen?.()} aria-label="Full screen">⛶ Full screen</button>
        </div>
        {scene?.check && <div className="row small">Check: {scene.check.question}
          {onQuiz && <button onClick={() => onQuiz(scene.check!)}>❓ Ask the class</button>}</div>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const q = question; setQuestion(""); void ask(q); }}>
          <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={400} aria-label="Ask the explainer"
            placeholder="Ask anything, e.g. “I still don't get why the loop stops” — answered with a drawing, then the course continues" />
          <button disabled={!question.trim() || !!detour}>Ask</button>
        </form>
        <p className="small muted">Keys: <kbd>Space</kbd> start/stop · <kbd>→</kbd> <kbd>←</kbd> next/back (or a presentation clicker) · <kbd>1</kbd>–<kbd>4</kbd> drawing+3D / drawing / 3D / video ·
          <kbd>X</kbd> explain this step in 3D · <kbd>W</kbd> whiteboard · <kbd>T</kbd> back to the tutor · <kbd>C</kbd> explain code.</p>
        <p className="small muted">AI-generated: check facts and code before relying on them. Narration uses this device's voice (free).</p>
      </>}
    </section>
  );
}
