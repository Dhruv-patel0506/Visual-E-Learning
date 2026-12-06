// The course library is content, but it is checked like code: every visual must be a valid scene plan whose text
// isn't silently cut, every quiz must be a valid live quiz, and every code walkthrough's output must come from
// actually running that exact code (npm run courses:run).
import { test } from "node:test";
import assert from "node:assert/strict";
import { COURSES, loadAll } from "../courses/index.ts";
import { RUNNABLES, outputFresh } from "../courses/kit.ts";
import { quizProblems, visualProblems } from "../courses/check.ts";
import { notebookSpecs } from "../courses/notebooks.ts";
import { readFileSync } from "node:fs";

test("course library: structure, visuals, quizzes", async () => {
  const courses = await loadAll(), problems: string[] = [], ids = new Set<string>();
  const check = (ok: unknown, msg: string) => { if (!ok) problems.push(msg); };
  assert.equal(courses.length, 14);
  const byId = new Map(courses.map((c) => [c.id, c]));
  const before = (id: string, seen: string[] = []): string[] => // every course that must come before `id` (throws on a cycle)
    (byId.get(id)?.prerequisites ?? []).flatMap((p) => { assert.ok(!seen.includes(p), `prerequisite cycle via ${p}`); return [p, ...before(p, [...seen, id])]; });
  for (const c of courses) {
    check(Object.hasOwn(COURSES, c.id), `${c.id}: registered under its own id`);
    for (const p of c.prerequisites ?? []) check(byId.has(p) && p !== c.id, `${c.id}: unknown prerequisite ${p}`);
    before(c.id);
    check(c.modules.length >= 4, `${c.id}: at least 4 modules`);
    check(c.outcomes.length >= 3 && c.tools.length >= 1 && c.blurb, `${c.id}: outline`);
    for (const m of c.modules) for (const l of m.lessons) {
      const where = `${c.id}/${l.id}`;
      check(!ids.has(l.id) && /^[\w-]+$/.test(l.id), `bad or duplicate lesson id ${l.id}`); ids.add(l.id);
      check(l.beats.length >= 2 && l.goals.length >= 1, `${where}: needs 2+ beats and goals`);
      for (const [i, b] of l.beats.entries()) {
        const at = `${where} beat ${i + 1}`;
        check(b.say.length >= 2, `${at}: talking points`);
        for (const p of [...visualProblems(b.visual), ...quizProblems(b.check)]) problems.push(`${at}: ${p}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("every code walkthrough's output is real and up to date", async () => {
  await loadAll();
  const stale = RUNNABLES.filter((r) => !outputFresh(r)).map((r) => r.id);
  assert.deepEqual(stale, [], "run `npm run courses:run` and commit courses/outputs.json");
});

test("every coding lesson has an executed notebook that matches the lesson", async () => {
  const specs = notebookSpecs(await loadAll()), dir = new URL("../courses/notebooks/", import.meta.url);
  const hashOf = (c: string, l: string) => { try { return JSON.parse(readFileSync(new URL(`${c}/${l}.ipynb`, dir), "utf8")).metadata.liveboard.hash; } catch { return null; } };
  assert.deepEqual(specs.filter((s) => hashOf(s.course, s.lesson) !== s.hash).map((s) => s.lesson), [], "run `npm run notebooks` and commit courses/notebooks");
  const index: Record<string, string[]> = {};
  for (const s of specs) (index[s.course] ??= []).push(s.lesson);
  assert.deepEqual(JSON.parse(readFileSync(new URL("index.json", dir), "utf8")), index);
  assert.ok(specs.some((s) => s.course === "django") && specs.some((s) => s.course === "sql"));
});
