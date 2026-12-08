import { CURRICULA } from "../../content/curricula";
import { AUTHORED } from "../../content/lessons";
import { cover } from "../covers";
import { esc, icon } from "../ui";
import { store } from "../store";
import { meta } from "../lessons";

export function homeView(el: HTMLElement) {
  const prog = store.progress();
  const recent = Object.entries(prog)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 3)
    .map(([id, p]) => ({ id, p, m: meta(id) }))
    .filter((r) => r.m);
  const totalLessons = CURRICULA.reduce((n, c) => n + c.courses.reduce((k, co) => k + co.modules.reduce((j, m) => j + m.lessons.length, 0), 0), 0);

  el.innerHTML = `
  <section class="hero">
    <div class="hero-copy">
      <span class="pill">${icon("spark", 14)} AI-orchestrated curricula · built for institutes</span>
      <h1>Teach every topic <span class="grad">in depth</span>, with a tutor beside every student.</h1>
      <p class="lead">Animated lessons with real market examples, verified code, system design, and 3D only where an idea is spatial. Teachers design the flow; Claude builds the content; students practice right after class.</p>
      <div class="hero-cta">
        <a class="primary" href="#lesson-numpy-creating-arrays">${icon("play", 16)} Watch a sample lesson</a>
        <a class="ghost" href="#workbench">${icon("flow", 16)} Open the Workbench</a>
      </div>
      <div class="hero-stats"><div><b>${CURRICULA.length}</b><span>curricula</span></div><div><b>${totalLessons}</b><span>lessons in the syllabus</span></div><div><b>${Object.keys(AUTHORED).length}</b><span>verified sample lessons</span></div></div>
    </div>
    <div class="hero-art" aria-hidden="true">
      ${CURRICULA.slice(0, 4).map((c, i) => `<div class="float-card fc-${i}" style="--a:${c.accent};--b:${c.accent2}">${cover(c, { size: "hero" })}<span>${esc(c.title)}</span></div>`).join("")}
    </div>
  </section>

  ${recent.length ? `<section class="block"><div class="block-head"><h2>Continue</h2></div><div class="continue">${recent
    .map(({ id, p, m }) => `<a class="cont-card" href="#lesson-${esc(id)}" style="--a:${m!.curriculum.accent}"><span class="muted small">${esc(m!.curriculum.title)} · ${esc(m!.course.title)}</span><b>${esc(m!.lesson.title)}</b><div class="bar"><i style="width:${p.done ? 100 : Math.min(95, (p.seg + 1) * 14)}%"></i></div></a>`)
    .join("")}</div></section>` : ""}

  <section class="block" id="curricula">
    <div class="block-head"><h2>Curricula</h2><div class="search"><input type="search" placeholder="Search topics, e.g. 'broadcasting', 'ROAS', 'XSS'" aria-label="Search all topics"/></div></div>
    <div class="search-results" hidden></div>
    <div class="cur-grid">${CURRICULA.map((c) => {
      const n = c.courses.reduce((k, co) => k + co.modules.reduce((j, m) => j + m.lessons.length, 0), 0);
      const weeks = c.courses.reduce((k, co) => k + co.weeks, 0);
      const formats = [c.style.code >= 25 && "Code", c.style.templates >= 15 && "Templates", c.style.three_d >= 15 && "3D", c.style.labs >= 15 && "Labs", "Animated video"].filter(Boolean);
      return `<a class="cur-card" href="#curriculum-${c.id}" style="--a:${c.accent};--b:${c.accent2}">
        <div class="cur-cover">${cover(c)}</div>
        <div class="cur-body"><h3>${esc(c.title)}</h3><p>${esc(c.tagline)}</p>
          <div class="tags">${formats.map((f) => `<span>${f}</span>`).join("")}</div>
          <div class="cur-meta"><span>${c.courses.length} course${c.courses.length > 1 ? "s" : ""}</span><span>${n} lessons</span><span>${weeks} weeks</span></div></div></a>`;
    }).join("")}</div>
  </section>

  <section class="block how">
    <div class="block-head"><h2>How every lesson is built</h2></div>
    <ol class="how-grid">
      <li><b>1 · Real-world hook</b><span>A dated, sourced case from industry, then vs now.</span></li>
      <li><b>2 · Terms in depth</b><span>Definition, deep dive, example and the common misconception.</span></li>
      <li><b>3 · Code that actually ran</b><span>Line-by-line walkthrough; outputs are executed, not imagined.</span></li>
      <li><b>4 · System design</b><span>Animated diagrams with data flowing between components.</span></li>
      <li><b>5 · 3D only when spatial</b><span>Tensors, color spaces, event loops; never decoration.</span></li>
      <li><b>6 · Practice & share</b><span>Questions sent to students straight after class.</span></li>
    </ol>
  </section>

  <section class="block teacher">
    <div class="block-head"><h2>Teacher tools</h2></div>
    <div class="tools-grid">
      <a href="#workbench" class="tool-card">${icon("flow", 28)}<b>Workbench</b><span>Drag topics onto a board, connect them into a flow, and let Claude generate each lesson.</span></a>
      <button class="tool-card" data-open-board>${icon("board", 28)}<b>Whiteboard</b><span>Open anytime with <kbd>W</kbd>. Annotate over a lesson or use a clean board.</span></button>
      <a href="#assignments" class="tool-card">${icon("share", 28)}<b>Practice & assignments</b><span>Share practice links with a class and see who has completed them.</span></a>
      <button class="tool-card" data-open-ask>${icon("ask", 28)}<b>Live tutor</b><span><kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> anywhere. Context-aware, with "Show in 3D".</span></button>
    </div>
  </section>`;

  const input = el.querySelector<HTMLInputElement>(".search input")!;
  const res = el.querySelector<HTMLElement>(".search-results")!;
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) return void (res.hidden = true);
    const hits: string[] = [];
    for (const c of CURRICULA)
      for (const co of c.courses)
        for (const m of co.modules)
          for (const l of m.lessons)
            if (`${l.title} ${m.title} ${co.title}`.toLowerCase().includes(q))
              hits.push(`<a href="#lesson-${l.id}" style="--a:${c.accent}"><span class="dot"></span><b>${esc(l.title)}</b><span class="muted small">${esc(c.title)} · ${esc(co.title)}</span>${AUTHORED[l.id] ? `<span class="tag ok">ready</span>` : ""}</a>`);
    res.hidden = false;
    res.innerHTML = hits.length ? hits.slice(0, 12).join("") : `<p class="muted">No topic matches “${esc(q)}”. Add it in the Workbench and Claude will build it.</p>`;
  });
}
