// Dev helper: screenshot every beat of a course lesson in the rehearsal page. Usage: node scripts/shoot-course.mjs <base> <course> <lesson> <outdir>
import { createRequire } from "node:module";
const [base, course, lesson, out] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)("playwright");
const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1500, height: 950 } });
const errors = []; p.on("pageerror", (e) => errors.push(e.message));
await p.goto(`${base}/courses/${course}/${lesson}`);
await p.locator(".beats button").first().waitFor();
const n = await p.locator(".beats button").count();
for (let i = 0; i < n; i++) {
  await p.locator(".beats button").nth(i).click();
  await p.waitForTimeout(1600);
  await p.locator(".board svg").screenshot({ path: `${out}/${lesson}-${i + 1}.png` });
  const code = await p.locator('svg g[data-id] text.mono').count();
  if (code) { // step through a code walkthrough: a middle line and the output
    for (const k of [3, 99]) { for (let s = 0; s < (k === 99 ? 20 : k); s++) await p.getByRole("button", { name: "Step ▶" }).click(); await p.waitForTimeout(900);
      await p.locator(".board svg").screenshot({ path: `${out}/${lesson}-${i + 1}-step${k === 99 ? "out" : k}.png` }); }
  }
}
console.log(errors.length ? `page errors: ${errors.join("; ")}` : `ok ${n} beats`);
await b.close();
