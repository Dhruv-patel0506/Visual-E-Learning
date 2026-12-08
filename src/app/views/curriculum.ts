import { CURRICULA, curriculumById } from "../../content/curricula";
import type { CatalogCourse, Curriculum } from "../../shared/lessonSchema";
import { cover } from "../covers";
import { esc, icon } from "../ui";
import { lessonStatus } from "../lessons";
import { store } from "../store";
import { setAccent } from "../themes";

const statusTag = (id: string) => {
  const s = lessonStatus(id);
  const done = store.progress()[id]?.done;
  return `${done ? `<span class="tag done">${icon("check", 12)} done</span>` : ""}${s === "authored" ? `<span class="tag ok">ready · verified</span>` : s === "generated" ? `<span class="tag gen">generated</span>` : `<span class="tag todo">${icon("wand", 12)} generate</span>`}`;
};

function syllabus(c: Curriculum, co: CatalogCourse) {
  return co.modules
    .map(
      (m, mi) => `<div class="module"><div class="mod-head"><span class="mod-n">${mi + 1}</span><h4>${esc(m.title)}</h4><span class="muted small">${m.lessons.length} lessons</span></div>
      <ol class="lessons">${m.lessons.map((l) => `<li><a href="#lesson-${l.id}"><span class="l-title">${esc(l.title)}</span>${statusTag(l.id)}${icon("chev", 16)}</a></li>`).join("")}</ol></div>`,
    )
    .join("");
}

export function curriculumView(el: HTMLElement, id: string) {
  const c = curriculumById(id);
  if (!c) return void (el.innerHTML = `<p class="empty">Curriculum not found. <a href="#home">Back to catalog</a></p>`);
  setAccent(c.accent, c.accent2);
  const style = Object.entries(c.style).filter(([, v]) => v > 0);
  el.innerHTML = `
    <nav class="crumbs"><a href="#home">Catalog</a>${icon("chev", 14)}<span>${esc(c.title)}</span></nav>
    <section class="cur-hero" style="--a:${c.accent};--b:${c.accent2}">
      <div class="cur-hero-art">${cover(c, { size: "hero" })}</div>
      <div><h1>${esc(c.title)}</h1><p class="lead">${esc(c.tagline)}</p>
        <div class="mix"><span class="muted small">How this curriculum teaches</span>
          <div class="mix-bar">${style.map(([k, v]) => `<i style="flex:${v}" class="mx-${k}" title="${k.replace("_", " ")} ${v}%"></i>`).join("")}</div>
          <div class="mix-legend">${style.map(([k, v]) => `<span><i class="mx-${k}"></i>${k === "three_d" ? "3D" : k} ${v}%</span>`).join("")}</div></div>
      </div>
    </section>
    ${c.courses.map((co) => `<section class="course-block">
      <div class="course-head"><div><h2><a href="#course-${co.id}">${esc(co.title)}</a></h2><p>${esc(co.blurb)}</p></div>
        <div class="course-meta"><span>${co.weeks} weeks</span><span>${co.modules.reduce((n, m) => n + m.lessons.length, 0)} lessons</span><a class="ghost sm" href="#course-${co.id}">Syllabus ${icon("chev", 14)}</a></div></div>
      <div class="modules">${syllabus(c, co)}</div></section>`).join("")}`;
}

export function courseView(el: HTMLElement, id: string) {
  for (const c of CURRICULA) {
    const co = c.courses.find((x) => x.id === id);
    if (!co) continue;
    setAccent(c.accent, c.accent2);
    const all = co.modules.flatMap((m) => m.lessons);
    const prog = store.progress();
    const done = all.filter((l) => prog[l.id]?.done).length;
    const first = all.find((l) => !prog[l.id]?.done) ?? all[0];
    el.innerHTML = `
      <nav class="crumbs"><a href="#home">Catalog</a>${icon("chev", 14)}<a href="#curriculum-${c.id}">${esc(c.title)}</a>${icon("chev", 14)}<span>${esc(co.title)}</span></nav>
      <section class="course-hero" style="--a:${c.accent};--b:${c.accent2}">
        <div><span class="pill">${esc(c.title)}</span><h1>${esc(co.title)}</h1><p class="lead">${esc(co.blurb)}</p>
        <div class="hero-cta"><a class="primary" href="#lesson-${first.id}">${icon("play", 16)} ${done ? "Continue" : "Start"}: ${esc(first.title)}</a></div></div>
        <div class="ring" style="--p:${(done / all.length) * 100}"><b>${done}/${all.length}</b><span>lessons done</span></div>
      </section>
      <div class="timeline">${syllabus(c, co)}</div>`;
    return;
  }
  el.innerHTML = `<p class="empty">Course not found. <a href="#home">Back to catalog</a></p>`;
}
