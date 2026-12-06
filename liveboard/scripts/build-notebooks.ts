// Builds and executes the lesson notebooks: courses/notebooks/<course>/<lesson>.ipynb plus index.json.
// Usage: npm run notebooks   (needs python3 with nbformat, nbclient, ipykernel and the course libraries)
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAll } from "../courses/index.ts";
import { notebookSpecs } from "../courses/notebooks.ts";

const OUT = new URL("../courses/notebooks/", import.meta.url).pathname;
const specs = notebookSpecs(await loadAll());
const only = process.argv[2]; // optional: one course id, to rebuild just that course
const todo = specs.filter((s) => !only || s.course === only);
const fresh = (s: (typeof specs)[number]) => {
  try { return JSON.parse(readFileSync(join(OUT, s.course, `${s.lesson}.ipynb`), "utf8")).metadata.liveboard.hash === s.hash; } catch { return false; }
};
const stale = todo.filter((s) => !fresh(s));
const dir = mkdtempSync(join(tmpdir(), "lb-nb-"));
for (const s of specs) mkdirSync(join(OUT, s.course), { recursive: true });
writeFileSync(join(dir, "specs.json"), JSON.stringify(stale.map((s) => ({ ...s, path: join(OUT, s.course, `${s.lesson}.ipynb`) }))));
console.log(`${stale.length} of ${todo.length} notebooks to build (the rest are up to date)`);
if (stale.length) execFileSync("python3", ["-I", new URL("./execute_notebooks.py", import.meta.url).pathname, join(dir, "specs.json")], { stdio: "inherit", cwd: dir });
rmSync(dir, { recursive: true, force: true });
const index: Record<string, string[]> = {};
for (const s of specs) (index[s.course] ??= []).push(s.lesson);
for (const c of readdirSync(OUT, { withFileTypes: true }).filter((d) => d.isDirectory())) // drop notebooks of removed lessons
  for (const f of readdirSync(join(OUT, c.name))) if (!index[c.name]?.includes(f.replace(/\.ipynb$/, ""))) rmSync(join(OUT, c.name, f));
writeFileSync(join(OUT, "index.json"), JSON.stringify(index, null, 1) + "\n");
console.log(`${specs.length} notebooks indexed.`);
