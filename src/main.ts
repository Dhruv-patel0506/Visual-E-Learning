import "./styles.css";
import { homeView } from "./app/views/home";
import { curriculumView, courseView } from "./app/views/curriculum";
import { lessonView } from "./app/views/lesson";
import { practiceView, assignmentView, assignmentsView, resultsView } from "./app/views/practice";
import { workbenchView, flowView } from "./app/views/workbench";
import { mountCompanion, toggleCompanion, setCompanionContext } from "./app/companion";
import { mountWhiteboard, toggleBoard, isBoardOpen, closeBoard, undo } from "./app/whiteboard";
import { is3DOpen, close3D, step3D, ask3D } from "./app/overlay3d";
import { applyTheme, setAccent, THEMES } from "./app/themes";
import { store } from "./app/store";
import { backend, engines } from "./app/api";
import { icon, $ } from "./app/ui";
import { leavePage, pageKey } from "./app/keys";
import { detectTierSafe, viewport } from "./app/device";

applyTheme();

const app = document.getElementById("app")!;
app.innerHTML = `
  <a class="skip" href="#main">Skip to content</a>
  <header class="topbar">
    <a class="brand" href="#home"><span class="logo">${icon("layers", 20)}</span><b>CourseCanvas</b></a>
    <nav class="nav">
      <a href="#home" data-nav="home">${icon("grid", 18)}<span>Catalog</span></a>
      <a href="#workbench" data-nav="workbench">${icon("flow", 18)}<span>Workbench</span></a>
      <a href="#assignments" data-nav="assignments">${icon("share", 18)}<span>Assignments</span></a>
    </nav>
    <div class="top-right">
      <span class="status" title="Server status"><i></i><span>checking…</span></span>
      <button class="icon-btn" data-theme-btn aria-label="Change theme">${icon("spark", 18)}</button>
    </div>
  </header>
  <main id="main" tabindex="-1"></main>
  <button class="fab fab-board" aria-label="Whiteboard (W)">${icon("pen", 22)}<span class="fab-label">Board</span></button>
  <div class="theme-pop" hidden><h4>Theme</h4>${THEMES.map((t) => `<button data-t="${t.id}"><span class="sw">${t.swatch.map((c) => `<i style="background:${c}"></i>`).join("")}</span><b>${t.name}</b><small>${t.desc}</small></button>`).join("")}</div>`;

const main = $("#main");
mountCompanion();
mountWhiteboard();

/* ---------------- router (plain #name routes) ---------------- */
let currentLabel = "Catalog";
async function route() {
  leavePage();
  document.querySelectorAll(".modal-wrap").forEach((m) => m.remove());
  closeBoard();
  close3D();
  setAccent();
  setCompanionContext(() => ({ lesson: null, seg: 0, line: "" }));
  const h = decodeURIComponent(location.hash.slice(1)) || "home";
  const [, name, arg] = h.match(/^([a-z]+)(?:-(.+))?$/) ?? [];
  document.querySelectorAll<HTMLElement>("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === name || (name !== "workbench" && name !== "assignments" && a.dataset.nav === "home")));
  document.body.dataset.page = name ?? "home";
  main.scrollTo?.(0, 0);
  window.scrollTo(0, 0);
  const views: Record<string, () => unknown> = {
    home: () => homeView(main),
    curriculum: () => curriculumView(main, arg),
    course: () => courseView(main, arg),
    lesson: () => lessonView(main, arg),
    practice: () => practiceView(main, arg),
    assignment: () => assignmentView(main, arg),
    assignments: () => assignmentsView(main),
    results: () => resultsView(main, arg),
    workbench: () => workbenchView(main, arg),
    flow: () => flowView(main, arg),
  };
  await (views[name] ?? views.home)();
  currentLabel = main.querySelector("h1")?.textContent ?? "CourseCanvas";
  document.title = `${currentLabel} · CourseCanvas`;
  wireHomeButtons();
}
addEventListener("hashchange", route);

function wireHomeButtons() {
  main.querySelector("[data-open-board]")?.addEventListener("click", () => openBoardHere());
  main.querySelector("[data-open-ask]")?.addEventListener("click", () => toggleCompanion(true));
}

function openBoardHere(mode?: "board" | "annotate") {
  const isLesson = document.body.dataset.page === "lesson";
  toggleBoard({
    key: location.hash.slice(1) || "home",
    label: `${isLesson ? "Lesson" : "Board"}: ${currentLabel}`,
    back: () => main.focus(),
    mode: typeof mode === "string" ? mode : undefined,
  });
}
$(".fab-board").addEventListener("click", () => openBoardHere());

/* ---------------- themes ---------------- */
const pop = $(".theme-pop");
$("[data-theme-btn]").addEventListener("click", (e) => {
  e.stopPropagation();
  pop.hidden = !pop.hidden;
  pop.querySelectorAll<HTMLElement>("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === store.theme()));
});
pop.querySelectorAll<HTMLElement>("[data-t]").forEach((b) =>
  b.addEventListener("click", () => {
    store.setTheme(b.dataset.t!);
    applyTheme(b.dataset.t);
    pop.querySelectorAll("[data-t]").forEach((x) => x.classList.toggle("on", x === b));
  }),
);
addEventListener("click", (e) => {
  if (!pop.hidden && !pop.contains(e.target as Node)) pop.hidden = true;
});

/* ---------------- global hotkeys ---------------- */
addEventListener("keydown", (e) => {
  const t = e.target as HTMLElement;
  const typing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    return toggleCompanion();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && isBoardOpen() && !typing) {
    e.preventDefault();
    return undo();
  }
  if (e.key === "Escape") {
    if (is3DOpen()) return close3D();
    if (isBoardOpen()) return closeBoard();
    if (document.body.classList.contains("companion-open")) return toggleCompanion(false);
    return;
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (is3DOpen() && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    e.preventDefault();
    return void step3D(e.key === "ArrowRight" ? 1 : -1);
  }
  if (e.key === "w" || e.key === "W") return openBoardHere();
  if (e.key === "?") return toggleCompanion(true);
  if (pageKey(e)) return e.preventDefault();
  if (e.key === "x" || e.key === "X")
    return void ask3D({ course_id: "general", beat_id: "none", t: 0, teacher_context_summary: currentLabel, transcript_window: "", request: currentLabel, viewport_aspect: viewport(), device_tier: detectTierSafe() });
});

/* ---------------- backend status ---------------- */
void backend().then((b) => {
  const s = $(".status");
  const e = engines();
  const names = [e?.gemini && "Gemini", e?.qwen && "Qwen", e?.claude && "Claude", e?.sol && "GPT Sol"].filter(Boolean).join(" + ");
  s.classList.toggle("on", b !== null);
  s.querySelector("span")!.textContent = b === null ? "Offline mode" : names ? `${names} connected` : "Server · no API key";
  s.title =
    b === null
      ? "Ready lessons and tutor notes work offline. 3D views, templates, live tutor and lesson generation need the server with an API key."
      : `Live 3D: ${e?.scene_engines.join(" → ") || "none"} · Lesson 3D: ${e?.lesson_scene_engines.join(" → ") || "none"}${e?.claude ? ` · Lessons & tutor: ${e.claude.model}` : ""}`;
});

void route();
