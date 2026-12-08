import type { LessonT } from "../shared/lessonSchema";
import { api, backend } from "./api";
import { ask3D } from "./overlay3d";
import { detectTierSafe, viewport } from "./device";
import { esc, icon, $ } from "./ui";

/**
 * The live companion: a floating, always-available tutor (Ctrl/⌘+K or "?").
 * It knows exactly where the learner is (lesson, segment, narration line, visible code),
 * streams Claude answers when the server is connected, and otherwise answers from the
 * lesson's own verified notes. "Show in 3D" pops the spatial overlay on top of the page.
 */
export interface CompanionContext {
  lesson: LessonT | null;
  seg: number;
  line: string;
  code?: string;
}
let getCtx: () => CompanionContext = () => ({ lesson: null, seg: 0, line: "" });
export const setCompanionContext = (fn: () => CompanionContext) => (getCtx = fn);

let panel: HTMLElement;
let log: HTMLElement;
let input: HTMLTextAreaElement;
let ctrl: AbortController | null = null;
const history: { role: "user" | "assistant"; content: string }[] = [];

export function mountCompanion() {
  const fab = document.createElement("button");
  fab.className = "fab";
  fab.id = "fab-ask";
  fab.setAttribute("aria-label", "Ask the AI tutor (Ctrl+K)");
  fab.innerHTML = `<span class="fab-glow"></span>${icon("ask", 24)}<span class="fab-label">Ask</span>`;
  document.body.appendChild(fab);

  panel = document.createElement("aside");
  panel.className = "companion";
  panel.setAttribute("aria-label", "AI tutor");
  panel.innerHTML = `
    <header><div><b>${icon("ask", 18)} Live tutor</b><span class="ctx-line"></span></div><button class="icon-btn" data-close aria-label="Close">${icon("close")}</button></header>
    <div class="chat" aria-live="polite"></div>
    <div class="chips">
      <button data-q="Explain what's on screen right now, simply, with a real-world example.">Explain this</button>
      <button data-q="Give me a different real-world example from industry for this.">Another example</button>
      <button data-3d>${icon("cube", 14)} Show in 3D</button>
      <button data-q="Ask me one quick question to check I understood this step.">Quiz me</button>
    </div>
    <form class="ask-form"><textarea rows="2" placeholder="Ask anything about this lesson…  (Enter to send, Shift+Enter for a new line)"></textarea>
      <div class="ask-actions"><button type="button" class="icon-btn" data-mic aria-label="Speak your question">${icon("mic", 18)}</button><button class="primary sm" type="submit">Ask</button></div></form>`;
  document.body.appendChild(panel);
  log = $(".chat", panel);
  input = $("textarea", panel) as HTMLTextAreaElement;

  fab.addEventListener("click", () => toggleCompanion());
  panel.querySelector("[data-close]")!.addEventListener("click", () => toggleCompanion(false));
  panel.querySelectorAll<HTMLElement>("[data-q]").forEach((b) => b.addEventListener("click", () => ask(b.dataset.q!)));
  panel.querySelector("[data-3d]")!.addEventListener("click", () => show3D(input.value.trim()));
  panel.querySelector("form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q) ask(q);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      panel.querySelector("form")!.requestSubmit();
    }
    if (e.key === "Escape") toggleCompanion(false);
  });
  wireMic(panel.querySelector("[data-mic]")!);
  greet();
}

function greet() {
  log.innerHTML = `<div class="msg assistant"><p>Hi! I follow along with the lesson. Ask about any term, line of code or decision, or tap <b>Show in 3D</b> when an idea is spatial.</p><p class="muted small">Shortcuts: <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> tutor · <kbd>X</kbd> 3D overlay · <kbd>W</kbd> whiteboard</p></div>`;
}

export function toggleCompanion(open?: boolean) {
  const on = open ?? !panel.classList.contains("open");
  panel.classList.toggle("open", on);
  document.body.classList.toggle("companion-open", on);
  if (on) {
    const c = getCtx();
    panel.querySelector(".ctx-line")!.textContent = c.lesson ? `${c.lesson.title} · part ${c.seg + 1}` : "General";
    input.focus();
  }
}

function addMsg(role: "user" | "assistant", html: string) {
  const m = document.createElement("div");
  m.className = `msg ${role}`;
  m.innerHTML = html;
  log.appendChild(m);
  log.scrollTop = log.scrollHeight;
  return m;
}

/** Minimal, safe markdown: paragraphs, **bold**, `code`, ```blocks```, bullet lists. */
export function md(src: string) {
  const blocks = esc(src).split(/```(?:\w+)?\n?/);
  return blocks
    .map((b, i) => {
      if (i % 2) return `<pre class="code mini"><code>${b.replace(/\n$/, "")}</code></pre>`;
      return b
        .split(/\n{2,}/)
        .map((p) => {
          const inline = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
          if (/^\s*[-*•] /m.test(p)) return `<ul>${p.split(/\n/).filter((l) => l.trim()).map((l) => `<li>${inline(l.replace(/^\s*[-*•] /, ""))}</li>`).join("")}</ul>`;
          return p.trim() ? `<p>${inline(p).replace(/\n/g, "<br/>")}</p>` : "";
        })
        .join("");
    })
    .join("");
}

export async function ask(q: string) {
  toggleCompanion(true);
  input.value = "";
  addMsg("user", `<p>${esc(q)}</p>`);
  const out = addMsg("assistant", `<p class="typing"><i></i><i></i><i></i></p>`);
  ctrl?.abort();
  ctrl = new AbortController();
  const c = getCtx();
  let text = "";
  try {
    if ((await backend()) === null) throw new Error("offline");
    await api.ask(
      {
        question: q,
        history: history.slice(-8),
        lessonId: c.lesson?.id,
        segment: c.seg,
        line: c.line,
        code: c.code,
        lesson: c.lesson && !c.lesson.generated_by ? undefined : c.lesson, // server already has authored lessons
      },
      (t) => {
        text += t;
        out.innerHTML = md(text);
        log.scrollTop = log.scrollHeight;
      },
      ctrl.signal,
    );
  } catch (e) {
    if ((e as Error).name === "AbortError") return;
    text = localAnswer(q, c);
    const why = (e as Error).message === "offline" ? "Connect the CourseCanvas server for live Claude answers." : `Claude was unavailable (${esc((e as Error).message)}).`;
    out.innerHTML = md(text) + `<p class="muted small">${icon("book", 12)} Answered from this lesson's verified notes. ${why}</p>`;
  }
  history.push({ role: "user", content: q }, { role: "assistant", content: text });
  if (/\b(3d|3-d|visuali[sz]e|show me|draw)\b/i.test(q)) show3D(q);
}

export function show3D(request: string) {
  const c = getCtx();
  const seg = c.lesson?.segments[c.seg];
  void ask3D({
    course_id: c.lesson?.course ?? "general",
    beat_id: `${c.lesson?.id ?? "none"}#${c.seg}`,
    t: 0,
    teacher_context_summary: [c.lesson?.title, seg && "title" in seg ? seg.title : ""].filter(Boolean).join(" — "),
    transcript_window: c.line,
    visible_code: c.code,
    request,
    viewport_aspect: viewport(),
    device_tier: detectTierSafe(),
  });
}

/* ---------- offline answers: retrieval over the lesson's own material ---------- */

const STOP = new Set("a an the is are was were be to of in on for and or what why how does do did this that it with as by from i me my you your can explain about between vs versus".split(" "));
const words = (s: string) => s.toLowerCase().match(/[a-z0-9_.]+/g)?.filter((w) => !STOP.has(w) && w.length > 1) ?? [];

export function localAnswer(q: string, c: CompanionContext): string {
  const L = c.lesson;
  if (!L) return "Open a lesson and I'll answer with its notes, terms and code. With the server connected I can answer anything.";
  const qw = words(q);
  type Doc = { score: number; text: string };
  const docs: Doc[] = [];
  const score = (hay: string, boost = 1) => {
    const h = hay.toLowerCase();
    return qw.reduce((s, w) => s + (h.includes(w) ? (w.length > 4 ? 2 : 1) : 0), 0) * boost;
  };
  for (const t of L.terms)
    docs.push({ score: score(t.term, 3) + score(`${t.short} ${t.deep}`), text: `**${t.term}**: ${t.short}\n\n${t.deep}\n\n**Example:** ${t.example}${t.misconception ? `\n\n**Watch out:** ${t.misconception}` : ""}` });
  for (const a of L.api)
    docs.push({
      score: score(a.name, 3) + score(`${a.summary} ${a.params.map((p) => p.name).join(" ")}`),
      text: `**\`${a.signature}\`**\n\n${a.summary}\n\n${a.params.map((p) => `- \`${p.name}\` (${p.type}, default \`${p.default}\`): ${p.desc}`).join("\n")}\n\n\`\`\`\n${a.example}\n# → ${a.output}\n\`\`\``,
    });
  L.segments.forEach((s, i) => {
    const near = i === c.seg ? 2 : 0;
    if (s.kind === "concept") s.points.forEach((p) => docs.push({ score: score(`${p.head} ${p.body}`) + near, text: `**${p.head}**: ${p.body}` }));
    if (s.kind === "code") s.walkthrough.forEach((w) => docs.push({ score: score(w.explain) + near, text: `In the code (lines ${w.lines.join("–")}): ${w.explain}` }));
    if (s.kind === "compare") docs.push({ score: score(`${s.title} ${s.left.label} ${s.right.label} ${s.verdict}`) + near, text: `**${s.left.label}**: ${s.left.body}\n\n**${s.right.label}**: ${s.right.body}\n\n${s.verdict}` });
    if (s.kind === "system") s.steps.forEach((st) => docs.push({ score: score(st.explain) + near, text: st.explain }));
    if (s.kind === "hook") docs.push({ score: score(`${s.title} ${s.story}`) + near * 0.5, text: `Real-world case: ${s.story}` });
  });
  docs.push({ score: score(`market history then now industry today trend ${L.market.then.detail} ${L.market.now.detail}`), text: `**Then (${L.market.then.period})**: ${L.market.then.detail}\n\n**Now (${L.market.now.period})**: ${L.market.now.detail}\n\n${L.market.why_it_matters}` });

  const top = docs.filter((d) => d.score > 0).sort((a, b) => b.score - a.score).slice(0, 2);
  if (top.length) return top.map((d) => d.text).join("\n\n");
  // nothing matched: explain the current segment
  const s = L.segments[c.seg];
  const cur = s && "narration" in s ? s.narration.join(" ") : "";
  return `Here's what this part covers: ${cur}\n\nTry asking about one of these terms: ${L.terms.map((t) => `**${t.term}**`).join(", ")}.`;
}

/* ---------- voice input (where the browser allows it) ---------- */

function wireMic(btn: HTMLButtonElement) {
  const SR = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition;
  if (!SR) {
    btn.hidden = true;
    return;
  }
  btn.addEventListener("click", () => {
    const r = new SR();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    btn.classList.add("rec");
    r.onresult = (e) => (input.value = [...e.results].map((x) => x[0].transcript).join(""));
    r.onend = () => btn.classList.remove("rec");
    r.onerror = () => btn.classList.remove("rec");
    try {
      r.start();
    } catch {
      btn.classList.remove("rec");
    }
  });
}
interface SpeechRec {
  lang: string;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> & Iterable<ArrayLike<{ transcript: string }>> }) => void;
  onend: () => void;
  onerror: () => void;
  start(): void;
}
