// Jupyter notebooks for coding lessons: every lesson with runnable Python or SQL gets a notebook with the lesson's
// talking points, each program (SQL runs through Python's sqlite3) and a line-by-line explanation. `npm run notebooks`
// builds them from these specs and executes them with nbclient, so every output in a notebook is real.
import { createHash } from "node:crypto";
import { RUNNABLES, type Course, type Runnable } from "./kit.ts";

export interface Cell { kind: "markdown" | "code"; source: string }
export interface NotebookSpec { course: string; lesson: string; title: string; cells: Cell[]; hash: string }

const SQL_HELPER = (setup: string) => `# The lesson's sample database, in memory. run_sql() prints results like the board does.
import sqlite3
db = sqlite3.connect(":memory:", isolation_level=None)  # autocommit: BEGIN/COMMIT in lessons work as written
db.executescript(${pyStr(setup)})

def run_sql(script):
    buf = ""
    for line in script.splitlines(keepends=True):
        buf += line
        if not sqlite3.complete_statement(buf):
            continue
        cur, buf = db.execute(buf), ""
        if cur.description:
            cols = [d[0] for d in cur.description]
            rows = [["NULL" if v is None else str(v) for v in r] for r in cur.fetchall()]
            w = [max([len(c)] + [len(r[i]) for r in rows]) for i, c in enumerate(cols)]
            print("  ".join(c.ljust(w[i]) for i, c in enumerate(cols)).rstrip())
            print("  ".join("-" * n for n in w))
            for r in rows:
                print("  ".join(v.ljust(w[i]) for i, v in enumerate(r)).rstrip())`;
/** A Python string literal for any text: readable triple quotes when safe, JSON-style escaping otherwise. */
function pyStr(s: string): string {
  return !s.includes("'''") && !s.includes("\\") && !s.endsWith("'") ? `r'''${s}'''` : JSON.stringify(s);
}
const JUPYTER = (setup: string) => setup.includes("django")
  ? `import os\nos.environ["DJANGO_ALLOW_ASYNC_UNSAFE"] = "true"  # Jupyter runs an event loop; Django's ORM is sync\n${setup}` : setup;
/** asyncio.run() can't start a second event loop inside Jupyter; top-level await does the same job there. */
const forJupyter = (src: string) => src.replace(/^asyncio\.run\((.*)\)(\s*#.*)?$/m, "await $1");

interface CodeObj { type: string; language?: string; lines?: { code: string; note: string }[] }
const runnableFor = (o: CodeObj): Runnable | undefined => {
  const source = (o.lines ?? []).map((l) => l.code).join("\n");
  return RUNNABLES.find((r) => r.language === o.language && r.source === source);
};

export function notebookSpecs(courses: Course[]): NotebookSpec[] {
  const specs: NotebookSpec[] = [];
  for (const c of courses) for (const m of c.modules) for (const l of m.lessons) {
    const cells: Cell[] = [];
    let setup = "", sqlSetup: string | null = null;
    for (const b of l.beats) {
      const progs = (b.visual?.ops ?? []).map((op) => (op as { object?: CodeObj }).object)
        .filter((o): o is CodeObj => o?.type === "code").map((o) => ({ o, r: runnableFor(o) }))
        .filter((x): x is { o: CodeObj; r: Runnable } => !!x.r && (x.r.language === "python" || x.r.language === "sql"));
      if (!progs.length) continue;
      cells.push({ kind: "markdown", source: `## ${b.title}\n\n${b.say.map((s) => `- ${s}`).join("\n")}` });
      for (const { o, r } of progs) {
        if (r.language === "sql") {
          if (sqlSetup !== r.setup) { cells.push({ kind: "code", source: SQL_HELPER(r.setup) }); sqlSetup = r.setup; }
          cells.push({ kind: "code", source: `run_sql(${pyStr(`\n${r.source}\n`)})` });
        } else {
          // Setups only grow (the Django shop setup extends the base one), so emit just the part not yet run.
          if (r.setup && !setup.startsWith(r.setup)) {
            const extra = r.setup.startsWith(setup) ? r.setup.slice(setup.length) : r.setup;
            cells.push({ kind: "code", source: `# Setup for the examples below (in a real project this lives in settings and models files)\n${setup ? extra : JUPYTER(extra)}`.trimEnd() });
            setup = r.setup;
          }
          cells.push({ kind: "code", source: forJupyter(r.source) });
        }
        const notes = (o.lines ?? []).filter((x) => x.note);
        if (notes.length) cells.push({ kind: "markdown", source: `**Line by line**\n\n${notes.map((x) => `- \`${x.code.trim().replace(/`/g, "'")}\` — ${x.note}`).join("\n")}` });
      }
    }
    if (!cells.length) continue;
    cells.unshift({ kind: "markdown", source: `# ${l.title}\n\n*${c.title}* · about ${l.minutes} minutes\n\n**Goals**\n\n${l.goals.map((g) => `- ${g}`).join("\n")}\n\n` +
      "Run the cells from top to bottom (Run → Run All). Every output was produced by actually running this notebook. Change the code and re-run to experiment." });
    const hash = createHash("sha256").update(JSON.stringify(cells)).digest("hex").slice(0, 16);
    specs.push({ course: c.id, lesson: l.id, title: l.title, cells, hash });
  }
  return specs;
}
