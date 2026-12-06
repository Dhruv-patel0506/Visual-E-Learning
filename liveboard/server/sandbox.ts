// SQL labs: every SQL walkthrough in the course library is also a lab students can edit and run. The seeded data and
// the reference answer come from the course (never from the request); each run gets a fresh database in its own
// locked-down process (server/sql_sandbox.py), so a bad query can't break the lesson or other students' runs.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { loadAll } from "../courses/index.ts";
import { RUNNABLES } from "../courses/kit.ts";

/** `untrusted`: an AI-written lab, whose setup and reference run under the same limits as a student's query. */
export interface Lab { id: string; setup: string; reference: string; untrusted?: boolean }
export interface LabResult { ok: boolean; results?: { columns: string[]; rows: string[][]; truncated: boolean }[]; error?: string; matchesReference?: boolean }

const RUNNER = new URL("./sql_sandbox.py", import.meta.url).pathname;
export const MAX_QUERY = 5000, MAX_SETUP = 8000;
// Control characters other than tab and newline are never needed in SQL.
const cleanSql = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, max) : ""); // eslint-disable-line no-control-regex

/** An AI-written lab ({setup, solution}); null if either part is missing. The id is derived from the content. */
export function customLab(v: unknown): Lab | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const setup = cleanSql(o.setup, MAX_SETUP), reference = cleanSql(o.solution, MAX_QUERY);
  if (!setup || !reference) return null;
  return { id: `ai-${createHash("sha256").update(setup + "\0" + reference).digest("hex").slice(0, 16)}`, setup, reference, untrusted: true };
}

export async function loadLabs(): Promise<Map<string, Lab>> {
  await loadAll();
  return new Map(RUNNABLES.filter((r) => r.language === "sql").map((r) => [r.id, { id: r.id, setup: r.setup, reference: r.source }]));
}

export class SqlSandbox {
  private running = 0; private max: number; private timeoutMs: number;
  constructor(max: number, timeoutMs = 5000) { this.max = max; this.timeoutMs = timeoutMs; }

  /** Runs `query` against a fresh copy of the lab. Rejects with status 503 when all runner slots are busy. */
  async run(lab: Lab, query: string): Promise<LabResult> {
    if (query.length > MAX_QUERY) return { ok: false, error: `query too long (max ${MAX_QUERY} characters)` };
    if (this.running >= this.max) throw Object.assign(new Error("The lab runner is busy; try again in a moment."), { status: 503 });
    this.running++;
    try { return await this.exec(JSON.stringify({ setup: lab.setup, query, reference: lab.reference, untrustedSetup: !!lab.untrusted })); }
    finally { this.running--; }
  }

  /** Checks an AI-written lab: its setup and solution must run and the solution must return rows. "" when it passes. */
  async verify(lab: Lab): Promise<string> {
    let r: LabResult;
    try { r = await this.run({ ...lab, reference: "" }, lab.reference); } catch { return "lab runner busy"; }
    if (!r.ok) return r.error ?? "failed";
    const last = r.results?.at(-1);
    return last?.rows.length ? "" : "the solution returned no rows";
  }

  private exec(input: string): Promise<LabResult> {
    return new Promise((resolve) => {
      const p = spawn("python3", ["-I", RUNNER], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } });
      let out = "", err = "";
      const done = (r: LabResult) => { clearTimeout(timer); resolve(r); };
      const timer = setTimeout(() => { p.kill("SIGKILL"); done({ ok: false, error: "query stopped: it ran too long" }); }, this.timeoutMs);
      p.stdout.on("data", (d) => { out += d; if (out.length > 2_000_000) p.kill("SIGKILL"); });
      p.stderr.on("data", (d) => { err = (err + d).slice(-500); });
      p.on("error", (e) => done({ ok: false, error: `lab runner unavailable: ${e.message}` }));
      p.on("close", (code, signal) => {
        try { done(JSON.parse(out)); }
        catch {
          if (err) console.error("sql lab runner:", err.trim());
          done({ ok: false, error: signal === "SIGXCPU" || signal === "SIGKILL" ? "query stopped: it ran too long" : `lab runner failed (exit ${code ?? signal})` });
        }
      });
      p.stdin.end(input);
    });
  }
}
