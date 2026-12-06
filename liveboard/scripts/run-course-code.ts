// Runs every code walkthrough in the course library and records its REAL output in courses/outputs.json.
// Usage: npm run courses:run   (needs python3 with pandas, numpy, scikit-learn; node; Playwright for html)
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAll } from "../courses/index.ts";
import { RUNNABLES, type Runnable } from "../courses/kit.ts";

const dir = mkdtempSync(join(tmpdir(), "lb-code-"));
const SQL_RUNNER = `
import sqlite3, sys
db = sqlite3.connect(":memory:", isolation_level=None)  # autocommit: BEGIN/COMMIT/ROLLBACK in lessons behave as written
db.executescript(open(sys.argv[1]).read())
buf = ""
for line in open(sys.argv[2]).read().splitlines(keepends=True):
    buf += line
    if not sqlite3.complete_statement(buf): continue
    cur = db.execute(buf); buf = ""
    if cur.description:
        cols = [d[0] for d in cur.description]; rows = [["NULL" if v is None else str(v) for v in r] for r in cur.fetchall()]
        w = [max(len(c), *(len(r[i]) for r in rows)) if rows else len(c) for i, c in enumerate(cols)]
        print("  ".join(c.ljust(w[i]) for i, c in enumerate(cols)).rstrip())
        print("  ".join("-" * w[i] for i in range(len(cols))))
        for r in rows: print("  ".join(v.ljust(w[i]) for i, v in enumerate(r)).rstrip())
`;
writeFileSync(join(dir, "sql_runner.py"), SQL_RUNNER);

type Browser = { newPage(): Promise<{ setContent(h: string): Promise<void>; evaluate<T>(f: () => T): Promise<T>; close(): Promise<void> }>; close(): Promise<void> };
const pw: { browser: Browser | null } = { browser: null };
async function run(r: Runnable): Promise<string> {
  const f = (ext: string, body: string) => { const p = join(dir, `${r.id.replace(/\W+/g, "_")}.${ext}`); writeFileSync(p, body); return p; };
  const opts = { encoding: "utf8" as const, timeout: 60_000, cwd: dir, env: { ...process.env, PYTHONHASHSEED: "0" } };
  switch (r.language) {
    case "python": return execFileSync("python3", ["-I", f("py", r.setup + r.source)], opts);
    case "javascript": return execFileSync(process.execPath, [f("mjs", r.setup + r.source)], opts);
    case "sql": return execFileSync("python3", ["-I", join(dir, "sql_runner.py"), f("setup.sql", r.setup), f("sql", r.source)], opts);
    case "html": {
      pw.browser ??= await createRequire(import.meta.url)("playwright").chromium.launch() as Browser;
      const page = await pw.browser.newPage();
      await page.setContent(r.setup + r.source);
      const text = await page.evaluate(() => document.body.innerText);
      await page.close();
      return text;
    }
    default: throw new Error(`no runner for ${r.language}`);
  }
}

await loadAll();
const out: Record<string, { hash: string; output: string[] }> = {};
const problems: string[] = [];
for (const r of RUNNABLES) {
  try {
    const lines = (await run(r)).replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, ""));
    while (lines.length && !lines.at(-1)) lines.pop();
    if (lines.length > 10) problems.push(`${r.id}: ${lines.length} output lines (max 10)`);
    const wide = lines.find((l) => l.length > 110);
    if (wide) problems.push(`${r.id}: output line too wide (${wide.length}): ${wide}`);
    out[r.id] = { hash: r.hash, output: lines };
    console.log(`ok  ${r.id} (${lines.length} lines)`);
  } catch (e) { problems.push(`${r.id}: ${(e as { stderr?: string }).stderr?.slice(-400) || (e as Error).message}`); }
}
await pw.browser?.close();
writeFileSync(new URL("../courses/outputs.json", import.meta.url), JSON.stringify(Object.fromEntries(Object.entries(out).sort()), null, 1) + "\n");
if (problems.length) { console.error(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log(`\n${RUNNABLES.length} programs run; outputs written.`);
