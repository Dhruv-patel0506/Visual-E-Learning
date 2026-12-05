import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { Board } from "../Board.tsx";
import type { Summary } from "../live.ts";

export function SummaryView({ s }: { s: Summary }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(s, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `lesson-${s.id}.json` });
    a.click(); URL.revokeObjectURL(url);
  };
  return (
    <section className="card summary">
      <h2>Lesson summary{s.subject ? `: ${s.subject}` : ""}</h2>
      <p className="muted">{s.minutes} min · {s.visuals.length} visuals · {s.aiCalls} AI calls{s.reason ? ` · ended: ${s.reason}` : ""}</p>
      <p>{s.lessonSummary || "No summary was generated (no AI calls were made)."}</p>
      {s.visuals.length > 0 && <ol className="visuals">{s.visuals.map((v, i) => <li key={i}>{new Date(v.at).toLocaleTimeString()} — {v.topic || "(untitled)"} <span className="muted">({v.source})</span></li>)}</ol>}
      <h3>Final board</h3>
      <Board scene={s.finalScene} event={{ ops: [], seq: 0 }} />
      {s.transcript && <details><summary>Transcript ({s.transcript.length} chunks)</summary><p className="transcript">{s.transcript.join(" ")}</p></details>}
      <button onClick={download}>Download summary (JSON)</button>
    </section>
  );
}

export function SummaryPage({ id }: { id: string }) {
  const [s, setS] = useState<Summary | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<Summary>(`/api/sessions/${id}/summary`).then(setS).catch((e) => setErr(e.message)); }, [id]);
  return <main className="page">{err ? <p className="error">{err}</p> : s ? <SummaryView s={s} /> : <p>Loading…</p>}<a href="/">Start another lesson</a></main>;
}
