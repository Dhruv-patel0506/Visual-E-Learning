// Course Mat: for teachers who want to teach, not write content. Every lesson of the course library is a card;
// drag cards onto the mat (or tap +), put them in the order you want, add your own topics (the AI drafts those),
// then confirm: the flow is laid out with everything inside each card (talking points, code with real outputs,
// tables, diagrams, quiz questions), and "Teach this flow" opens it in the normal lesson player.
// The mat is kept in this browser. Touch screens use the + / ↑ / ↓ buttons (drag and drop is mouse-only on most).
import { useEffect, useMemo, useState } from "react";
import { api } from "./api.ts";
import { loadAll, loadCourse } from "../../courses/index.ts";
import type { Course, Lesson } from "../../courses/kit.ts";

export const MY_FLOW = "my-flow";
const STORE = "lb-mat", DRAG = "application/x-lb-card";
/** A card on the mat: a library lesson (by reference) or the teacher's own topic (drafted by the AI on confirm). */
type Card = { course: string; lesson: string; title: string; minutes: number } | { topic: string; drafted?: Lesson };
interface Saved { cards: Card[]; confirmed: boolean }
const keyOf = (c: Card) => ("topic" in c ? `t:${c.topic}` : `${c.course}/${c.lesson}`);
const titleOf = (c: Card) => ("topic" in c ? c.topic : c.title);

function loadMat(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (v && Array.isArray(v.cards)) return { cards: v.cards.filter((c: Card) => c && (typeof (c as { topic?: unknown }).topic === "string" || typeof (c as { lesson?: unknown }).lesson === "string")).slice(0, 60), confirmed: !!v.confirmed };
  } catch { /* fall through */ }
  return { cards: [], confirmed: false };
}
const storeMat = (m: Saved) => { try { localStorage.setItem(STORE, JSON.stringify(m)); } catch { /* full or private mode */ } };

/** The confirmed flow as one course the lesson player can teach (library lessons are loaded from their courses). */
export async function loadFlowCourse(): Promise<Course | null> {
  const { cards } = loadMat();
  const lessons: Lesson[] = [];
  for (const c of cards) {
    if ("topic" in c) { if (c.drafted) lessons.push(c.drafted); continue; }
    const l = (await loadCourse(c.course))?.modules.flatMap((m) => m.lessons).find((x) => x.id === c.lesson);
    if (l) lessons.push(l);
  }
  return lessons.length ? { id: MY_FLOW, title: "My flow", category: "Course Mat", level: "Mixed", hours: 0, blurb: "", audience: "", outcomes: [], tools: [],
    modules: [{ id: "flow", title: "My flow", lessons }] } : null;
}

type Op = { object?: Record<string, unknown> & { type?: string } };
/** One board object of a lesson, as readable content: code with its notes and real output, tables, steps, ideas. */
function Content({ o }: { o: Record<string, unknown> & { type?: string } }) {
  const title = typeof o.title === "string" ? <strong>{o.title}</strong> : null;
  if (o.type === "code") {
    const lines = (o.lines as { code: string; note?: string }[]) ?? [], out = (o.output as string[]) ?? [];
    return <div className="mat-code">{title}<ol className="code-panel mono">{lines.map((l, i) => <li key={i}>{l.code || " "}</li>)}</ol>
      <ul className="small">{lines.filter((l) => l.note).map((l, i) => <li key={i}><code>{l.code.trim().slice(0, 40)}</code> · {l.note}</li>)}</ul>
      {out.length > 0 && <pre className="mono out">{out.join("\n")}</pre>}</div>;
  }
  if (o.type === "table") return <div>{title}<table className="concepts small"><thead><tr>{(o.columns as string[]).map((c) => <th key={c}>{c}</th>)}</tr></thead>
    <tbody>{(o.rows as string[][]).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>;
  const items = ["steps", "ideas"].flatMap((k) => (Array.isArray(o[k]) ? (o[k] as string[]) : []))
    .concat(Array.isArray(o.events) ? (o.events as { when: string; what: string }[]).map((e) => `${e.when}: ${e.what}`) : [])
    .concat(Array.isArray(o.nodes) ? (o.nodes as { text: string }[]).map((n) => n.text) : [])
    .concat(Array.isArray(o.stages) ? (o.stages as { label: string }[]).map((s) => s.label) : []);
  return items.length || title ? <div>{title} {typeof o.center === "string" ? `(${o.center})` : ""}{items.length > 0 && <p className="small chain">{items.join(" → ")}</p>}</div> : null;
}

export function CourseMat({ session, teacherKey, onTeach }: { session: string; teacherKey: string; onTeach(): void }) {
  const [lib, setLib] = useState<Course[]>([]), [q, setQ] = useState(""), [only, setOnly] = useState("");
  const [mat, setMat] = useState<Saved>(loadMat), [topic, setTopic] = useState(""), [over, setOver] = useState(-1);
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [flow, setFlow] = useState<Course | null>(null);
  useEffect(() => { void loadAll().then(setLib); }, []);
  useEffect(() => storeMat(mat), [mat]);
  useEffect(() => { if (mat.confirmed) void loadFlowCourse().then(setFlow); }, [mat.confirmed]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = (cards: Card[], confirmed = false) => { setMat({ cards, confirmed }); if (!confirmed) setFlow(null); };

  const palette = useMemo(() => lib.filter((c) => !only || c.id === only).flatMap((c) => c.modules.flatMap((m) => m.lessons.map((l) =>
    ({ card: { course: c.id, lesson: l.id, title: l.title, minutes: l.minutes } as Card, where: `${c.title} › ${m.title}`, beats: l.beats.length }))))
    .filter((x) => !q || `${titleOf(x.card)} ${x.where}`.toLowerCase().includes(q.toLowerCase())).slice(0, 80), [lib, q, only]);
  const onMat = new Set(mat.cards.map(keyOf));
  const put = (c: Card, at = mat.cards.length) => {
    const rest = mat.cards.filter((x) => keyOf(x) !== keyOf(c)), i = Math.min(at, rest.length);
    update([...rest.slice(0, i), c, ...rest.slice(i)].slice(0, 60));
  };
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= mat.cards.length) return; const c = [...mat.cards]; [c[i], c[j]] = [c[j], c[i]]; update(c); };
  const drop = (e: React.DragEvent, at: number) => {
    e.preventDefault(); e.stopPropagation(); setOver(-1);
    try { const c = JSON.parse(e.dataTransfer.getData(DRAG)) as Card; if (c && keyOf(c)) put(c, at); } catch { /* not a card */ }
  };
  const drag = (c: Card) => (e: React.DragEvent) => { e.dataTransfer.setData(DRAG, JSON.stringify(c)); e.dataTransfer.effectAllowed = "move"; };

  /** Confirm: the teacher's own topics are drafted by the AI (one at a time), then the flow is laid out. */
  async function confirm() {
    setError("");
    const cards = [...mat.cards];
    for (const [i, c] of cards.entries()) {
      if (!("topic" in c) || c.drafted) continue;
      setBusy(`Drafting “${c.topic}” with AI (${i + 1}/${cards.length})…`);
      try {
        const r = await api<{ lesson: Lesson }>(`/api/sessions/${session}/lesson`, { method: "POST", headers: { "content-type": "application/json", "x-teacher-key": teacherKey },
          body: JSON.stringify({ topic: c.topic, level: "beginner", minutes: 30 }) });
        cards[i] = { topic: c.topic, drafted: r.lesson };
      } catch (err) { setBusy(""); setError(`“${c.topic}”: ${(err as Error).message}`); update(cards); return; }
    }
    setBusy(""); update(cards, true);
  }

  const minutes = mat.cards.reduce((s, c) => s + ("topic" in c ? c.drafted?.minutes ?? 30 : c.minutes), 0);
  if (mat.confirmed && flow) return (
    <section className="card mat">
      <div className="row"><h3 className="grow">🧩 Your flow · {flow.modules[0].lessons.length} lesson{flow.modules[0].lessons.length === 1 ? "" : "s"} · about {Math.round(minutes / 6) / 10} h</h3>
        <button onClick={() => update(mat.cards)}>✎ Edit the flow</button>
        <button className="primary" onClick={onTeach}>▶ Teach this flow</button></div>
      <ol className="flow-chain">{flow.modules[0].lessons.map((l, i) => <li key={l.id + i}><a href={`#flow-${i}`}><span>{i + 1}</span>{l.title}</a></li>)}</ol>
      {flow.modules[0].lessons.map((l, i) => <article key={l.id + i} id={`flow-${i}`} className="flow-lesson">
        <h4><span className="num">{i + 1}</span> {l.title} <span className="muted small">· {l.minutes} min · {l.beats.length} parts</span></h4>
        {l.goals.length > 0 && <p className="small"><strong>Goals:</strong> {l.goals.join(" · ")}</p>}
        {l.beats.map((b, j) => <details key={j} className="flow-beat" open={j === 0}>
          <summary><strong>{i + 1}.{j + 1}</strong> {b.title}{b.visual?.ops.some((o) => (o as Op).object?.type === "code") ? " 💻" : ""}{b.check ? " ❓" : ""}</summary>
          <ul>{b.say.map((s, k) => <li key={k}>{s}</li>)}</ul>
          {(b.visual?.ops ?? []).map((o, k) => (o as Op).object ? <Content key={k} o={(o as Op).object!} /> : null)}
          {b.check && <p className="small class-q"><strong>❓ {b.check.question}</strong><br />{b.check.options.map((o, k) => <span key={k}>{k === b.check!.answer ? "✅" : "▫️"} {o} </span>)}</p>}
        </details>)}
      </article>)}
    </section>
  );

  return (
    <section className="card mat">
      <h3>🧩 Course Mat: drag the topics you want to teach, in your order</h3>
      <div className="mat-grid">
        <div className="mat-palette">
          <div className="row">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lessons…" aria-label="Search lessons" />
            <select value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Library course"><option value="">All courses</option>
              {lib.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
          </div>
          <ul className="cards">{palette.map(({ card, where, beats }) => <li key={keyOf(card)} draggable onDragStart={drag(card)} className={onMat.has(keyOf(card)) ? "used" : ""}>
            <div><strong>{titleOf(card)}</strong><span className="muted small">{where} · {"minutes" in card ? card.minutes : 0} min · {beats} parts</span></div>
            <button onClick={() => put(card)} aria-label={`Add ${titleOf(card)} to the mat`} disabled={onMat.has(keyOf(card))}>+</button></li>)}</ul>
          {!lib.length && <p className="muted small">Loading the library…</p>}
        </div>
        <div className={`mat-board ${over === mat.cards.length ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(mat.cards.length); }}
          onDragLeave={() => setOver(-1)} onDrop={(e) => drop(e, mat.cards.length)} aria-label="The mat">
          {!mat.cards.length && <p className="muted mat-empty">Drop lessons here. Arrange them in any order: the flow follows the mat.</p>}
          <ol>{mat.cards.map((c, i) => <li key={keyOf(c)} draggable onDragStart={drag(c)} className={over === i ? "over" : ""}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(i); }} onDrop={(e) => drop(e, i)}>
            <span className="num">{i + 1}</span>
            <div className="grow"><strong>{titleOf(c)}</strong><span className="muted small">{"topic" in c ? (c.drafted ? "your topic · drafted" : "your topic · the AI drafts it on confirm") : `${c.course.replace(/-/g, " ")} · ${c.minutes} min`}</span></div>
            <button onClick={() => move(i, -1)} aria-label="Move up">↑</button><button onClick={() => move(i, 1)} aria-label="Move down">↓</button>
            <button onClick={() => update(mat.cards.filter((_, k) => k !== i))} aria-label={`Remove ${titleOf(c)}`}>✕</button></li>)}</ol>
          <form className="row" onSubmit={(e) => { e.preventDefault(); const t = topic.trim().slice(0, 120); if (t.length > 1) { put({ topic: t }); setTopic(""); } }}>
            <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={120} placeholder="Your own topic, e.g. Recursion with real examples" aria-label="Your own topic" />
            <button>+ Add topic</button>
          </form>
        </div>
      </div>
      <div className="row">
        <span className="muted small grow">{mat.cards.length} on the mat · about {Math.round(minutes / 6) / 10} h</span>
        {mat.cards.length > 0 && <button onClick={() => update([])}>Clear the mat</button>}
        <button className="primary" disabled={!mat.cards.length || !!busy} onClick={() => void confirm()}>{busy || "✓ Confirm the flow"}</button>
      </div>
      {error && <p className="error small">{error}</p>}
    </section>
  );
}
