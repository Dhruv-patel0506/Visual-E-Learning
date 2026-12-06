// A SQL lab: edit the query and run it against a fresh copy of the lesson's tables on the server. Nothing a student
// does is kept, and Reset brings back the lesson's query. Runs are counted anonymously for the teacher.
import { useState } from "react";
import type { LabResult } from "../../server/sandbox.ts";

/** `id` for a course lab or one the teacher opened; `custom` (teacher only) to try an AI-written lab before opening it. */
export function SqlLab({ id, custom, starter, session, teacherKey }: { id?: string; custom?: object; starter: string; session?: string; teacherKey?: string }) {
  const [query, setQuery] = useState(starter);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<LabResult | null>(null);
  async function run() {
    setBusy(true);
    try {
      const r = await fetch("/api/labs/sql", { method: "POST", headers: { "content-type": "application/json", ...(teacherKey ? { "x-teacher-key": teacherKey } : {}) },
        body: JSON.stringify({ lab: id, custom: id ? undefined : custom, query, session }) });
      const d = await r.json().catch(() => ({}));
      setOut(r.ok ? d : { ok: false, error: d.error ?? `HTTP ${r.status}` });
    } catch { setOut({ ok: false, error: "Could not reach the server." }); }
    setBusy(false);
  }
  return (
    <section className="card lab" aria-label="SQL lab">
      <h3>SQL lab</h3>
      <textarea value={query} onChange={(e) => setQuery(e.target.value)} rows={Math.min(12, query.split("\n").length + 1)} maxLength={5000} spellCheck={false} aria-label="SQL query"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void run(); }} />
      <div className="row">
        <button className="primary" onClick={run} disabled={busy || !query.trim()}>{busy ? "Running…" : "▶ Run (Ctrl+Enter)"}</button>
        <button onClick={() => { setQuery(starter); setOut(null); }}>Reset</button>
        {out?.ok && out.matchesReference !== undefined && <span className={`chip ${out.matchesReference ? "good" : ""}`}>{out.matchesReference ? "✓ matches the lesson's answer" : "different from the lesson's answer"}</span>}
      </div>
      {out && !out.ok && <p className="error" role="alert">{out.error}</p>}
      {out?.ok && !out.results?.length && <p className="muted small">Done. No rows to show.</p>}
      {out?.results?.map((t, i) => <div className="lab-table" key={i}><table>
        <thead><tr>{t.columns.map((c, j) => <th key={j}>{c}</th>)}</tr></thead>
        <tbody>{t.rows.map((r, j) => <tr key={j}>{r.map((v, k) => <td key={k}>{v}</td>)}</tr>)}</tbody>
      </table>{t.truncated && <p className="muted small">Showing the first {t.rows.length} rows.</p>}</div>)}
      <p className="muted small">Each run starts from the lesson's tables; changes are not kept.</p>
    </section>
  );
}
