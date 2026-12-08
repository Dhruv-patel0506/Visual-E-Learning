import type { LessonT, SegmentT } from "../../shared/lessonSchema";
import { curriculumById } from "../../content/curricula";
import { buildScene, type StageScene } from "../stage/segments";
import { esc, icon, toast } from "../ui";
import { store } from "../store";
import { getLesson, meta } from "../lessons";
import { setAccent } from "../themes";
import { setCompanionContext, show3D, toggleCompanion } from "../companion";
import { open3D, openSegment3D } from "../overlay3d";
import { api, backend, type GenerateOptions } from "../api";
import { shareModal } from "./practice";
import { setPageKeys } from "../keys";

const KIND: Record<SegmentT["kind"], [string, string]> = {
  hook: ["spark", "Real-world case"],
  concept: ["layers", "Concept"],
  code: ["text", "Code"],
  compare: ["grid", "Compare"],
  system: ["flow", "System design"],
  template: ["wand", "Templates"],
  calc: ["grid", "Interactive model"],
  overlay3d: ["cube", "3D"],
  recap: ["check", "Recap"],
};

export async function lessonView(el: HTMLElement, id: string) {
  const m = meta(id);
  if (m) setAccent(m.curriculum.accent, m.curriculum.accent2);
  el.innerHTML = `<div class="loading">Loading lesson…</div>`;
  const lesson = await getLesson(id);
  if (!lesson) return generateView(el, id);
  return player(el, lesson);
}

function player(el: HTMLElement, L: LessonT) {
  const cur = curriculumById(L.curriculum);
  const m = meta(L.id);
  const saved = store.progress()[L.id];
  let seg = Math.min(saved?.seg ?? 0, L.segments.length - 1);
  let line = 0;
  let playing = false;
  let speed = 1;
  let voice = store.voice();
  let timer = 0;
  let scene: StageScene | null = null;

  el.innerHTML = `
  <nav class="crumbs"><a href="#home">Catalog</a>${icon("chev", 14)}${m ? `<a href="#curriculum-${m.curriculum.id}">${esc(m.curriculum.title)}</a>${icon("chev", 14)}<a href="#course-${m.course.id}">${esc(m.course.title)}</a>${icon("chev", 14)}` : ""}<span>${esc(L.title)}</span></nav>
  <div class="lesson">
    <div class="lesson-main">
      <header class="lesson-head">
        <div><span class="pill">${esc(L.module)}</span><h1>${esc(L.title)}</h1>
        <div class="lmeta"><span>${L.level}</span><span>${L.minutes} min</span><span>${L.segments.length} parts</span><span>${L.practice.length} practice questions</span>${L.generated_by ? `<span class="tag gen">generated · ${esc(L.generated_by)}</span>` : `<span class="tag ok">verified</span>`}</div></div>
      </header>
      <div class="rail" role="tablist" aria-label="Lesson parts">${L.segments.map((s, i) => `<button role="tab" data-seg="${i}" title="${esc(KIND[s.kind][1])}: ${esc("title" in s ? s.title : "")}">${icon(KIND[s.kind][0], 14)}<span>${esc(KIND[s.kind][1])}</span></button>`).join("")}</div>
      <div class="stage-wrap"><div class="stage" aria-live="polite"></div>
        <div class="end-card" hidden>
          <h3>${icon("check", 22)} Lesson complete</h3><p>Lock it in with ${L.practice.length} practice questions, or share them with your class.</p>
          <div class="hero-cta"><a class="primary" href="#practice-${L.id}">${icon("check", 16)} Start practice</a><button class="ghost" data-share>${icon("share", 16)} Share with students</button><button class="ghost" data-replay>${icon("undo", 16)} Replay</button></div>
        </div>
      </div>
      <div class="dock"><div class="caption"><div class="cap-text"></div><div class="cap-prog"><i></i></div></div>
      <div class="transport">
        <button class="icon-btn" data-prev aria-label="Previous (←)">${icon("prev")}</button>
        <button class="play" data-play aria-label="Play (Space)">${icon("play", 22)}</button>
        <button class="icon-btn" data-next aria-label="Next (→)">${icon("next")}</button>
        <span class="t-pos"></span>
        <span class="grow"></span>
        <button class="chip-btn" data-speed title="Playback speed">1×</button>
        <button class="chip-btn ${voice ? "on" : ""}" data-voice title="Read narration aloud">${icon("voice", 16)}<span>Voice</span></button>
        <button class="chip-btn" data-3d title="3D overlay (X)">${icon("cube", 16)}<span>3D</span></button>
        <button class="chip-btn" data-ask title="Ask the tutor (Ctrl+K)">${icon("ask", 16)}<span>Ask</span></button>
      </div></div>
    </div>
    <aside class="drawer">
      <div class="tabs" role="tablist">${["Overview", "Terms", ...(L.api.length ? ["API"] : []), "Market", "Notes"].map((t, i) => `<button role="tab" data-tab="${t}" class="${i === 0 ? "on" : ""}">${t}${t === "Terms" ? ` <em>${L.terms.length}</em>` : t === "API" ? ` <em>${L.api.length}</em>` : ""}</button>`).join("")}</div>
      <div class="tab-body"></div>
    </aside>
  </div>`;

  const stage = el.querySelector<HTMLElement>(".stage")!;
  const capText = el.querySelector<HTMLElement>(".cap-text")!;
  const capProg = el.querySelector<HTMLElement>(".cap-prog i")!;
  const playBtn = el.querySelector<HTMLElement>("[data-play]")!;
  const endCard = el.querySelector<HTMLElement>(".end-card")!;
  const rail = [...el.querySelectorAll<HTMLElement>(".rail button")];

  const mount = () => {
    scene?.dispose?.();
    const s = L.segments[seg];
    scene = buildScene(s, { accent: cur?.accent ?? "#4f46e5", accent2: cur?.accent2 ?? "#22d3ee", lessonId: L.id, index: seg, onOpen3D: (sc) => open3D(sc, L.title) });
    stage.replaceChildren(scene.el);
    stage.scrollTop = 0;
    rail.forEach((b, i) => {
      b.classList.toggle("on", i === seg);
      b.classList.toggle("seen", i < seg);
      b.setAttribute("aria-selected", String(i === seg));
    });
    rail[seg].scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    endCard.hidden = true;
    store.setProgress(L.id, { seg });
  };
  const show = () => {
    const s = L.segments[seg];
    const n = s.narration.length;
    scene!.beat(line, n);
    capText.textContent = s.narration[line] ?? "";
    capText.classList.remove("in");
    void capText.offsetWidth;
    capText.classList.add("in");
    el.querySelector(".t-pos")!.textContent = `Part ${seg + 1}/${L.segments.length} · ${line + 1}/${n}`;
  };
  const goto = (s: number, l = 0) => {
    const changed = s !== seg || !scene;
    seg = Math.max(0, Math.min(L.segments.length - 1, s));
    line = l < 0 ? L.segments[seg].narration.length - 1 : l;
    if (changed) mount();
    endCard.hidden = true;
    show();
    if (playing) schedule();
  };
  const step = (d: 1 | -1) => {
    const n = L.segments[seg].narration.length;
    if (d > 0) {
      if (line < n - 1) goto(seg, line + 1);
      else if (seg < L.segments.length - 1) goto(seg + 1, 0);
      else finish();
    } else {
      if (line > 0) goto(seg, line - 1);
      else if (seg > 0) goto(seg - 1, -1);
    }
  };
  const finish = () => {
    setPlaying(false);
    endCard.hidden = false;
    store.setProgress(L.id, { done: true });
  };
  const lineMs = (t: string) => Math.max(2600, t.split(/\s+/).length * 390) / speed;
  function schedule() {
    clearTimeout(timer);
    speechSynthesis?.cancel?.();
    const text = L.segments[seg].narration[line] ?? "";
    const dur = lineMs(text);
    capProg.style.transition = "none";
    capProg.style.width = "0";
    void capProg.offsetWidth;
    capProg.style.transition = `width ${dur}ms linear`;
    capProg.style.width = "100%";
    if (voice && "speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.rate = speed;
      let done = false;
      const next = () => {
        if (done || !playing) return;
        done = true;
        clearTimeout(timer);
        timer = window.setTimeout(() => step(1), 350);
      };
      u.onend = next;
      u.onerror = next;
      speechSynthesis.speak(u);
      timer = window.setTimeout(next, dur * 2.2); // safety net if the voice never ends
    } else timer = window.setTimeout(() => step(1), dur);
  }
  function setPlaying(p: boolean) {
    playing = p;
    playBtn.innerHTML = icon(p ? "pause" : "play", 22);
    playBtn.setAttribute("aria-label", p ? "Pause (Space)" : "Play (Space)");
    el.querySelector(".lesson")!.classList.toggle("playing", p);
    if (p) {
      if (!endCard.hidden) goto(0, 0);
      schedule();
    } else {
      clearTimeout(timer);
      if ("speechSynthesis" in window) speechSynthesis.cancel();
      capProg.style.transition = "none";
    }
  }

  playBtn.addEventListener("click", () => setPlaying(!playing));
  el.querySelector("[data-next]")!.addEventListener("click", () => step(1));
  el.querySelector("[data-prev]")!.addEventListener("click", () => step(-1));
  rail.forEach((b) => b.addEventListener("click", () => goto(Number(b.dataset.seg), 0)));
  el.querySelector("[data-speed]")!.addEventListener("click", (e) => {
    speed = speed === 1 ? 1.25 : speed === 1.25 ? 1.5 : speed === 1.5 ? 0.75 : 1;
    (e.currentTarget as HTMLElement).textContent = `${speed}×`;
    if (playing) schedule();
  });
  el.querySelector("[data-voice]")!.addEventListener("click", (e) => {
    voice = !voice;
    store.setVoice(voice);
    (e.currentTarget as HTMLElement).classList.toggle("on", voice);
    if (!("speechSynthesis" in window)) toast("This browser has no built-in voice; captions stay on");
    if (playing) schedule();
  });
  const open3DHere = () => {
    const s = L.segments[seg];
    if (s.kind === "overlay3d") return void openSegment3D(L.id, seg, s.title);
    show3D("");
  };
  el.querySelector("[data-3d]")!.addEventListener("click", open3DHere);
  el.querySelector("[data-ask]")!.addEventListener("click", () => toggleCompanion(true));
  el.querySelector("[data-share]")!.addEventListener("click", () => shareModal(L));
  el.querySelector("[data-replay]")!.addEventListener("click", () => goto(0, 0));

  setCompanionContext(() => ({ lesson: L, seg, line: L.segments[seg].narration[line] ?? "", code: scene?.code?.() }));
  setPageKeys((e) => {
    if (e.key === " " || e.key === "k") return setPlaying(!playing), true;
    if (e.key === "ArrowRight") return step(1), true;
    if (e.key === "ArrowLeft") return step(-1), true;
    if (e.key === "x" || e.key === "X") return open3DHere(), true;
    return false;
  }, () => {
    setPlaying(false);
    scene?.dispose?.();
  });

  drawer(el, L);
  goto(seg, 0);
}

function drawer(el: HTMLElement, L: LessonT) {
  const body = el.querySelector<HTMLElement>(".tab-body")!;
  const tabs = [...el.querySelectorAll<HTMLElement>(".tabs button")];
  const render = (t: string) => {
    tabs.forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    if (t === "Overview")
      body.innerHTML = `<h4>You will be able to</h4><ul class="objectives">${L.objectives.map((o) => `<li>${icon("check", 14)}${esc(o)}</li>`).join("")}</ul>
        ${L.prerequisites.length ? `<h4>Before this lesson</h4><ul class="plain">${L.prerequisites.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
        <h4>In this lesson</h4><ol class="plain">${L.segments.map((s) => `<li>${esc(KIND[s.kind][1])}: ${esc("title" in s ? s.title : "")}</li>`).join("")}</ol>`;
    if (t === "Terms")
      body.innerHTML = L.terms
        .map((x) => `<details class="term"><summary><b>${esc(x.term)}</b><span>${esc(x.short)}</span></summary><p>${esc(x.deep)}</p><p class="ex"><em>Example</em> ${esc(x.example)}</p>${x.misconception ? `<p class="warn"><em>Misconception</em> ${esc(x.misconception)}</p>` : ""}</details>`)
        .join("");
    if (t === "API")
      body.innerHTML = L.api
        .map((a) => `<details class="api"><summary><code>${esc(a.name)}</code><span>${esc(a.summary)}</span></summary>
          <pre class="sig">${esc(a.signature)}</pre>
          <table class="params"><thead><tr><th>Parameter</th><th>Type</th><th>Default</th><th>What it does</th></tr></thead><tbody>${a.params.map((p) => `<tr><td><code>${esc(p.name)}</code></td><td>${esc(p.type)}</td><td><code>${esc(p.default)}</code></td><td>${esc(p.desc)}</td></tr>`).join("")}</tbody></table>
          <p><b>Returns</b> ${esc(a.returns)}</p>
          <pre class="code mini"><code>${esc(a.example)}</code></pre><pre class="out">${esc(a.output)}</pre>
          ${a.notes.length ? `<ul class="notes">${a.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}</details>`)
        .join("");
    if (t === "Market")
      body.innerHTML = `<div class="era then"><span>${esc(L.market.then.period)}</span><b>${esc(L.market.then.headline)}</b><p>${esc(L.market.then.detail)}</p></div>
        <div class="era-arrow">${icon("chev", 18)}</div>
        <div class="era now"><span>${esc(L.market.now.period)}</span><b>${esc(L.market.now.headline)}</b><p>${esc(L.market.now.detail)}</p></div>
        <div class="why"><b>Why it matters</b><p>${esc(L.market.why_it_matters)}</p></div>
        <h4>Sources</h4><ul class="sources">${L.market.sources.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a>` : esc(s.label)} <span class="muted">· ${esc(s.as_of)}</span></li>`).join("")}</ul>`;
    if (t === "Notes") {
      body.innerHTML = `<p class="muted small">Private notes for this lesson, saved on this device.</p><textarea class="notes-area" rows="12" placeholder="Teaching notes, questions students asked, examples to add…">${esc(store.notes(L.id))}</textarea>`;
      body.querySelector("textarea")!.addEventListener("input", (e) => store.setNotes(L.id, (e.target as HTMLTextAreaElement).value));
    }
  };
  tabs.forEach((b) => b.addEventListener("click", () => render(b.dataset.tab!)));
  render("Overview");
}

/* ---------------- lessons in the syllabus that haven't been generated yet ---------------- */

async function generateView(el: HTMLElement, id: string) {
  const m = meta(id);
  if (!m) return void (el.innerHTML = `<p class="empty">Lesson not found. <a href="#home">Back to catalog</a></p>`);
  const c = m.curriculum;
  const isOnline = (await backend()) !== null;
  const idx = m.module.lessons.findIndex((l) => l.id === id);
  const plan = [
    ["spark", "Real-world hook", "a dated industry case, then vs now"],
    ["layers", "Concepts", "every term defined, deep-dived, with a misconception"],
    ...(c.style.code >= 20 ? [["text", "Code walkthrough", "executed; outputs verified before publishing"]] : []),
    ...(c.style.templates >= 15 ? [["wand", "Design templates", "remixable, accessible palettes"]] : []),
    ["flow", "System design", "animated data flow between components"],
    ...(c.style.three_d >= 15 ? [["cube", "3D (only if spatial)", "the router decides per topic"]] : []),
    ["check", "Recap and practice", "MCQ, predict-the-output, short answer, task"],
  ];
  el.innerHTML = `
  <nav class="crumbs"><a href="#home">Catalog</a>${icon("chev", 14)}<a href="#curriculum-${c.id}">${esc(c.title)}</a>${icon("chev", 14)}<a href="#course-${m.course.id}">${esc(m.course.title)}</a>${icon("chev", 14)}<span>${esc(m.lesson.title)}</span></nav>
  <section class="gen" style="--a:${c.accent};--b:${c.accent2}">
    <div class="gen-main">
      <span class="pill">${esc(m.module.title)} · lesson ${idx + 1}</span>
      <h1>${esc(m.lesson.title)}</h1>
      <p class="lead">This lesson is in the syllabus and hasn't been built yet. Claude writes it with the <b>${esc(c.title)}</b> expert skill, researches current market facts, runs every code sample, and validates it against the lesson schema before it appears here.</p>
      <ol class="gen-plan">${plan.map(([i, h, d]) => `<li>${icon(i, 18)}<b>${h}</b><span>${d}</span></li>`).join("")}</ol>
    </div>
    <form class="gen-form card">
      <h3>${icon("wand", 18)} Build this lesson</h3>
      <label>Depth<select name="depth"><option value="deep">Deep: every function, parameter and default</option><option value="standard" selected>Standard</option><option value="overview">Overview</option></select></label>
      <label>Length<select name="minutes"><option>30</option><option selected>45</option><option>60</option><option>90</option></select></label>
      <label>3D overlay<select name="threeD"><option value="auto" selected>Only if the topic is spatial</option><option value="always">Always include</option><option value="never">Never</option></select></label>
      <label>Practice questions<input type="number" name="practice" min="2" max="15" value="6"/></label>
      <label class="check"><input type="checkbox" name="market" checked/> Include then-vs-now market context with sources</label>
      <label>Notes for Claude (optional)<textarea name="notes" rows="3" placeholder="e.g. Use Indian retail examples; students know Excel but not Python"></textarea></label>
      <button class="primary" type="submit" ${isOnline ? "" : "disabled"}>${icon("wand", 16)} Generate lesson</button>
      ${isOnline ? "" : `<p class="note">Generation runs on the CourseCanvas server with your institute's Claude API key. Start it with <code>npm run server</code>. Meanwhile, try a ready lesson: <a href="#lesson-numpy-creating-arrays">NumPy arrays</a>, <a href="#lesson-cac-ltv-roas">CAC/LTV/ROAS</a>, <a href="#lesson-sql-injection-defense">SQL injection</a>.</p>`}
      <div class="gen-progress" hidden><div class="bar"><i></i></div><span></span></div>
    </form>
  </section>`;
  const form = el.querySelector("form")!;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const opts: GenerateOptions = {
      depth: f.get("depth") as GenerateOptions["depth"],
      minutes: Number(f.get("minutes")),
      threeD: f.get("threeD") as GenerateOptions["threeD"],
      practice: Number(f.get("practice")),
      market: f.get("market") === "on",
      notes: String(f.get("notes") ?? ""),
    };
    const prog = form.querySelector<HTMLElement>(".gen-progress")!;
    const btn = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    btn.disabled = true;
    prog.hidden = false;
    try {
      const lesson = await generateAndWait(id, opts, (stage, pct) => {
        prog.querySelector("span")!.textContent = stage;
        prog.querySelector<HTMLElement>("i")!.style.width = `${pct}%`;
      });
      store.setGenerated(lesson);
      toast("Lesson ready");
      if (location.hash === `#lesson-${id}`) player(el, lesson);
    } catch (err) {
      prog.querySelector("span")!.textContent = `Failed: ${(err as Error).message}`;
      btn.disabled = false;
    }
  });
}

const STAGES: Record<string, [string, number]> = {
  queued: ["Queued…", 5],
  research: ["Researching current market facts…", 20],
  writing: ["Writing segments, terms and practice…", 50],
  verifying: ["Running code samples to verify outputs…", 80],
  validating: ["Validating against the lesson schema…", 92],
};

export async function generateAndWait(id: string, opts: GenerateOptions, onStage: (s: string, pct: number) => void) {
  const { job } = await api.generateLesson(id, opts);
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    const j = await api.job(job);
    if (j.state === "done" && j.lesson) return j.lesson;
    if (j.state === "failed") throw new Error(j.error ?? "generation failed");
    const [label, pct] = STAGES[j.stage ?? j.state] ?? [j.stage ?? j.state, 40];
    onStage(label, pct);
  }
}
