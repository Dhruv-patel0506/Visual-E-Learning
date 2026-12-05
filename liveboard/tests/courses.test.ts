// The course library is content, but it is checked like code: every visual must be a valid scene plan whose text
// isn't silently cut, every quiz must be a valid live quiz, and every code walkthrough's output must come from
// actually running that exact code (npm run courses:run).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadAll } from "../courses/index.ts";
import { RUNNABLES, outputFresh } from "../courses/kit.ts";
import { parsePlan } from "../shared/schema.ts";
import { applyPlan, emptyScene } from "../shared/scene.ts";
import { expand, bounds } from "../shared/draw.ts";
import { PollInput } from "../server/sessions.ts";

const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
};

test("course library: structure, visuals, quizzes", async () => {
  const courses = await loadAll(), problems: string[] = [], ids = new Set<string>();
  const check = (ok: unknown, msg: string) => { if (!ok) problems.push(msg); };
  assert.equal(courses.length, 9);
  for (const c of courses) {
    check(c.modules.length >= 4, `${c.id}: at least 4 modules`);
    check(c.outcomes.length >= 3 && c.tools.length >= 1 && c.blurb, `${c.id}: outline`);
    for (const m of c.modules) for (const l of m.lessons) {
      const where = `${c.id}/${l.id}`;
      check(!ids.has(l.id) && /^[\w-]+$/.test(l.id), `bad or duplicate lesson id ${l.id}`); ids.add(l.id);
      check(l.beats.length >= 2 && l.goals.length >= 1, `${where}: needs 2+ beats and goals`);
      for (const [i, b] of l.beats.entries()) {
        const at = `${where} beat ${i + 1}`;
        check(b.say.length >= 2, `${at}: talking points`);
        if (b.visual) {
          const { plan, dropped } = parsePlan({ schemaVersion: "1", decision: "new", ...b.visual });
          check(plan && !dropped.length, `${at}: ${dropped.join("; ")}`);
          if (!plan) continue;
          const kept = new Set(strings(plan.ops));
          for (const s of strings(b.visual.ops)) check(kept.has(s.replace(/\s+$/, "")), `${at}: text was cut: "${s}"`);
          for (const o of applyPlan(emptyScene(), plan).state.objects) {
            const bx = bounds(expand(o));
            check(bx && bx.x > -30 && bx.y > -30 && bx.x + bx.w < 1060 && bx.y + bx.h < 640, `${at}: ${o.type} runs off the board ${JSON.stringify(bx)}`);
          }
        }
        if (b.check) {
          const r = PollInput.safeParse(b.check);
          check(r.success && JSON.stringify(strings(r.data)) === JSON.stringify(strings({ ...b.check })), `${at} quiz invalid or cut: ${r.error?.message ?? ""}`);
        }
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
