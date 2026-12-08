import type { LessonT, QuestionT } from "../../shared/lessonSchema";
import { esc, icon, modal, copyText, toast } from "../ui";
import { store } from "../store";
import { getLesson, meta } from "../lessons";
import { api, backend } from "../api";
import { setAccent } from "../themes";
import { setCompanionContext } from "../companion";
import { highlight } from "../stage/highlight";

const norm = (s: string) => s.trim().replace(/\s+/g, " ").replace(/^['"]|['"]$/g, "");
const linkFor = (hash: string) => `${location.href.split("#")[0]}#${hash}`;

function qHtml(q: QuestionT, i: number, saved: string) {
  const head = `<div class="q-head"><span class="q-n">${i + 1}</span><span class="q-type">${{ mcq: "Multiple choice", predict: "Predict the output", short: "Short answer", task: "Hands-on task" }[q.type]}</span></div><p class="q-prompt">${esc(q.prompt)}</p>`;
  switch (q.type) {
    case "mcq":
      return `${head}<div class="opts">${q.options.map((o, k) => `<label class="opt"><input type="radio" name="${q.id}" value="${k}" ${saved === String(k) ? "checked" : ""}/><span>${esc(o)}</span></label>`).join("")}</div>`;
    case "predict":
      return `${head}<pre class="code mini"><code>${highlight(q.code, "python").join("\n")}</code></pre><input class="ans" name="${q.id}" placeholder="Type the exact output" value="${esc(saved)}" autocomplete="off" spellcheck="false"/>`;
    case "short":
      return `${head}<textarea class="ans" name="${q.id}" rows="4" placeholder="Answer in your own words">${esc(saved)}</textarea>`;
    case "task":
      return `${head}${q.starter ? `<pre class="code mini"><code>${esc(q.starter)}</code></pre>` : ""}<textarea class="ans mono" name="${q.id}" rows="6" placeholder="Your solution">${esc(saved)}</textarea>
        <div class="hints">${q.hints.map((h, k) => `<button type="button" class="ghost sm" data-hint="${k}">Hint ${k + 1}</button><span class="hint" hidden>${esc(h)}</span>`).join("")}</div>`;
  }
}

function feedback(q: QuestionT, ans: string): { score: number; html: string } {
  switch (q.type) {
    case "mcq": {
      const ok = ans === String(q.answer);
      return { score: ok ? 1 : 0, html: `<div class="fb ${ok ? "ok" : "bad"}">${ok ? icon("check", 16) + " Correct." : `Not quite. Answer: <b>${esc(q.options[q.answer])}</b>.`} ${esc(q.explain)}</div>` };
    }
    case "predict": {
      const ok = norm(ans) === norm(q.answer);
      return { score: ok ? 1 : 0, html: `<div class="fb ${ok ? "ok" : "bad"}">${ok ? icon("check", 16) + " Correct." : "Expected:"}<pre class="out">${esc(q.answer)}</pre>${esc(q.explain)}</div>` };
    }
    case "short":
      return {
        score: 0,
        html: `<div class="fb self"><b>Model answer</b><p>${esc(q.model_answer)}</p><b>Mark yourself: did your answer include…</b>${q.rubric.map((r) => `<label class="opt"><input type="checkbox" data-rubric/>${esc(r)}</label>`).join("")}</div>`,
      };
    case "task":
      return { score: 0, html: `<div class="fb self"><b>Reference solution</b><pre class="code mini"><code>${esc(q.solution)}</code></pre><label class="opt"><input type="checkbox" data-rubric/>My solution does the same thing</label></div>` };
  }
}

export async function practiceView(el: HTMLElement, lessonId: string, assignment?: { id: string; className: string; due: string }) {
  el.innerHTML = `<div class="loading">Loading practice…</div>`;
  const L = await getLesson(lessonId);
  const m = meta(lessonId);
  if (m) setAccent(m.curriculum.accent, m.curriculum.accent2);
  if (!L) return void (el.innerHTML = `<p class="empty">This lesson hasn't been generated yet, so it has no practice questions. <a href="#lesson-${esc(lessonId)}">Open the lesson</a></p>`);
  setCompanionContext(() => ({ lesson: L, seg: L.segments.length - 1, line: "Practice questions" }));
  const key = assignment ? `${lessonId}@${assignment.id}` : lessonId;
  const answers = store.answers(key);
  el.innerHTML = `
    <nav class="crumbs"><a href="#home">Catalog</a>${icon("chev", 14)}<a href="#lesson-${L.id}">${esc(L.title)}</a>${icon("chev", 14)}<span>Practice</span></nav>
    <header class="prac-head">
      <div><span class="pill">${assignment ? `Assignment · ${esc(assignment.className)}${assignment.due ? ` · due ${esc(assignment.due)}` : ""}` : "Practice"}</span><h1>${esc(L.title)}</h1>
      <p class="muted">${L.practice.length} questions. Multiple-choice and output questions are checked automatically; for written answers you compare with the model answer.</p></div>
      ${assignment ? "" : `<button class="ghost" data-share>${icon("share", 16)} Share with students</button>`}
    </header>
    ${assignment ? `<label class="who card">Your name<input name="student" required placeholder="Full name as on the class register" value="${esc(localStorage.getItem("cc.student") ?? "")}"/></label>` : ""}
    <form class="questions">${L.practice.map((q, i) => `<section class="q card" data-q="${q.id}">${qHtml(q, i, answers[q.id] ?? "")}<div class="fb-slot"></div></section>`).join("")}
      <div class="prac-actions"><button class="primary" type="submit">${icon("check", 16)} Check answers</button><span class="score" aria-live="polite"></span></div>
    </form>`;

  el.querySelector("[data-share]")?.addEventListener("click", () => shareModal(L));
  const form = el.querySelector<HTMLFormElement>("form.questions")!;
  form.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-hint]");
    if (b) (b.nextElementSibling as HTMLElement).hidden = false;
  });
  const collect = () => {
    const a: Record<string, string> = {};
    for (const q of L.practice) {
      const sec = form.querySelector(`[data-q="${q.id}"]`)!;
      a[q.id] = q.type === "mcq" ? (sec.querySelector<HTMLInputElement>("input:checked")?.value ?? "") : (sec.querySelector<HTMLInputElement>(".ans")?.value ?? "");
    }
    return a;
  };
  form.addEventListener("input", () => store.setAnswers(key, collect()));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const a = collect();
    let auto = 0, autoTotal = 0;
    for (const q of L.practice) {
      const sec = form.querySelector<HTMLElement>(`[data-q="${q.id}"]`)!;
      const fb = feedback(q, a[q.id]);
      sec.querySelector(".fb-slot")!.innerHTML = fb.html;
      if (q.type === "mcq" || q.type === "predict") {
        autoTotal++;
        auto += fb.score;
        sec.classList.toggle("right", fb.score === 1);
        sec.classList.toggle("wrong", fb.score === 0);
      }
    }
    const scoreEl = el.querySelector<HTMLElement>(".score")!;
    const update = () => {
      const self = form.querySelectorAll<HTMLInputElement>("[data-rubric]");
      const selfOk = [...self].filter((x) => x.checked).length;
      const score = auto + selfOk;
      const total = autoTotal + self.length;
      scoreEl.innerHTML = `<b>${score}/${total}</b> · auto-checked ${auto}/${autoTotal}, self-marked ${selfOk}/${self.length}`;
      store.setProgress(L.id, { score: Math.round((score / Math.max(1, total)) * 100) });
      return { score, total };
    };
    form.querySelectorAll("[data-rubric]").forEach((x) => x.addEventListener("change", update));
    update();
    if (assignment) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary";
      btn.innerHTML = `${icon("share", 16)} Submit to teacher`;
      el.querySelector(".prac-actions")!.appendChild(btn);
      btn.addEventListener("click", async () => {
        const student = (el.querySelector<HTMLInputElement>("input[name=student]")!.value || "").trim();
        if (!student) return toast("Add your name first");
        localStorage.setItem("cc.student", student);
        try {
          await api.submit(assignment.id, { student, answers: a, ...update() });
          btn.disabled = true;
          btn.textContent = "Submitted ✓";
        } catch (err) {
          toast(`Couldn't submit: ${(err as Error).message}`);
        }
      });
    }
  });
}

export async function shareModal(L: LessonT) {
  const isOnline = (await backend()) !== null;
  const today = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  modal(
    "Share practice with students",
    `<p class="muted">Students open the link on any phone or laptop. No app or account needed.</p>
     <label>Class / batch<input name="cls" placeholder="e.g. DS Batch 12 (Mon–Wed)"/></label>
     <label>Due date<input type="date" name="due" value="${today}"/></label>
     ${isOnline ? `<p class="small muted">${icon("check", 12)} Server connected: submissions will be collected and you'll get a results page.</p>` : `<p class="small muted">Offline mode: students get the practice link and self-check. Run the server to collect submissions.</p>`}
     <button class="primary" data-make>${icon("share", 16)} Create link</button>
     <div class="share-out" hidden><input readonly class="link"/><div class="row"><button class="ghost sm" data-copy>${icon("copy", 14)} Copy link</button><button class="ghost sm" data-msg>Copy message for WhatsApp / email</button><a class="ghost sm" data-results hidden>View results</a></div></div>`,
    (body) => {
      body.querySelector("[data-make]")!.addEventListener("click", async () => {
        const className = body.querySelector<HTMLInputElement>("[name=cls]")!.value.trim() || "My class";
        const due = body.querySelector<HTMLInputElement>("[name=due]")!.value;
        let link = linkFor(`practice-${L.id}`);
        let assignmentId: string | undefined;
        if (isOnline) {
          try {
            assignmentId = (await api.createAssignment({ lessonId: L.id, className, due })).id;
            link = linkFor(`assignment-${assignmentId}`);
            const r = body.querySelector<HTMLAnchorElement>("[data-results]")!;
            r.href = `#results-${assignmentId}`;
            r.hidden = false;
          } catch (e) {
            toast(`Server error, sharing a self-check link instead (${(e as Error).message})`);
          }
        }
        store.addShared({ lessonId: L.id, className, due, link, assignmentId, created: Date.now() });
        const out = body.querySelector<HTMLElement>(".share-out")!;
        out.hidden = false;
        out.querySelector<HTMLInputElement>(".link")!.value = link;
        out.querySelector<HTMLInputElement>(".link")!.select();
        out.querySelector("[data-copy]")!.addEventListener("click", () => copyText(link));
        out.querySelector("[data-msg]")!.addEventListener("click", () =>
          copyText(`Hi ${className}! Practice for today's class "${L.title}" (${L.practice.length} questions)${due ? `, due ${due}` : ""}:\n${link}`),
        );
      });
    },
  );
}

export async function assignmentView(el: HTMLElement, id: string) {
  try {
    const a = await api.assignment(id);
    return practiceView(el, a.lessonId, a);
  } catch {
    el.innerHTML = `<p class="empty">This assignment link needs the CourseCanvas server, which isn't reachable right now. Ask your teacher for the practice link instead.</p>`;
  }
}

export async function resultsView(el: HTMLElement, id: string) {
  el.innerHTML = `<div class="loading">Loading results…</div>`;
  try {
    const [a, r] = await Promise.all([api.assignment(id), api.results(id)]);
    const m = meta(a.lessonId);
    const avg = r.submissions.length ? r.submissions.reduce((s, x) => s + x.score / Math.max(1, x.total), 0) / r.submissions.length : 0;
    el.innerHTML = `<nav class="crumbs"><a href="#assignments">Assignments</a>${icon("chev", 14)}<span>Results</span></nav>
      <header class="prac-head"><div><span class="pill">${esc(a.className)} · due ${esc(a.due)}</span><h1>${esc(m?.lesson.title ?? a.lessonId)}</h1></div>
      <div class="ring" style="--p:${avg * 100}"><b>${Math.round(avg * 100)}%</b><span>class average</span></div></header>
      <table class="results card"><thead><tr><th>Student</th><th>Score</th><th>Submitted</th></tr></thead><tbody>${
        r.submissions.length
          ? r.submissions.map((s) => `<tr><td>${esc(s.student)}</td><td><div class="bar"><i style="width:${(s.score / Math.max(1, s.total)) * 100}%"></i></div>${s.score}/${s.total}</td><td>${new Date(s.at).toLocaleString()}</td></tr>`).join("")
          : `<tr><td colspan="3" class="muted">No submissions yet.</td></tr>`
      }</tbody></table>`;
  } catch {
    el.innerHTML = `<p class="empty">Results need the CourseCanvas server. <a href="#assignments">Back</a></p>`;
  }
}

export function assignmentsView(el: HTMLElement) {
  const list = store.shared();
  el.innerHTML = `<nav class="crumbs"><a href="#home">Catalog</a>${icon("chev", 14)}<span>Practice & assignments</span></nav>
    <header class="prac-head"><div><h1>Practice & assignments</h1><p class="muted">Every practice set you've shared from this device. Share new ones from the end of any lesson.</p></div></header>
    ${list.length ? `<div class="shared-list">${list
      .map((s) => {
        const m = meta(s.lessonId);
        return `<div class="card shared" style="--a:${m?.curriculum.accent ?? "var(--accent)"}"><div><b>${esc(m?.lesson.title ?? s.lessonId)}</b><span class="muted small">${esc(s.className)}${s.due ? ` · due ${esc(s.due)}` : ""} · shared ${new Date(s.created).toLocaleDateString()}</span></div>
        <div class="row"><button class="ghost sm" data-copy="${esc(s.link)}">${icon("copy", 14)} Copy link</button>${s.assignmentId ? `<a class="ghost sm" href="#results-${s.assignmentId}">Results</a>` : `<span class="tag todo">self-check</span>`}</div></div>`;
      })
      .join("")}</div>` : `<div class="empty card">Nothing shared yet. Finish a lesson, for example <a href="#lesson-sql-window-functions">SQL window functions</a>, and tap <b>Share with students</b>.</div>`}`;
  el.querySelectorAll<HTMLElement>("[data-copy]").forEach((b) => b.addEventListener("click", () => copyText(b.dataset.copy!)));
}
