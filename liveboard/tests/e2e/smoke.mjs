// End-to-end smoke test in a real browser (no AI keys needed): start a lesson, open teacher + student views,
// draw templates manually, step through them, and check the student's board follows. Run: npm run build && npm run e2e
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright"); // a local devDependency or a global install

const PORT = 8800 + Math.floor(Math.random() * 100), BASE = `http://localhost:${PORT}`;
const shots = process.env.SHOTS; // optional directory for screenshots
if (shots) mkdirSync(shots, { recursive: true });
const server = spawn(process.execPath, ["server/index.ts"], { env: { PATH: process.env.PATH, PORT: String(PORT), DATA_DIR: mkdtempSync(join(tmpdir(), "lb-")) }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((ok, fail) => { server.stdout.on("data", (d) => String(d).includes("LiveBoard on") && ok()); server.on("exit", fail); });

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const teacher = await ctx.newPage();
  const errors = []; teacher.on("pageerror", (e) => errors.push(e.message));
  await teacher.goto(BASE);
  await teacher.getByLabel("Subject or topic").fill("Science demo");
  await teacher.getByLabel("I understand").check();
  await teacher.getByRole("button", { name: "Start lesson" }).click();
  await teacher.waitForURL(/\/teach\//);
  await teacher.locator(".chip.live").waitFor();
  assert.equal(new URL(teacher.url()).hash, "", "teacher key is removed from the address bar");
  const id = teacher.url().split("/").pop();

  const student = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  student.on("pageerror", (e) => errors.push(e.message));
  await student.goto(`${BASE}/s/${id}`);
  await student.locator(".chip.live").waitFor();
  await teacher.getByText("👥 1").waitFor();

  // Quick template: process steps, then step forward.
  await teacher.getByLabel("Template content").fill("Evaporation, Condensation, Precipitation, Collection");
  await teacher.getByRole("button", { name: "Draw", exact: true }).click();
  await student.locator("svg text", { hasText: "Condensation" }).waitFor();
  await teacher.getByRole("button", { name: "Step ▶" }).click();
  await teacher.waitForTimeout(900);
  if (shots) await student.screenshot({ path: `${shots}/student-process.png` });

  // Every example scene renders on the student board.
  for (const [name, word] of [["Photosynthesis", "Glucose"], ["Simple circuit", ""], ["Graph of a function", ""], ["Sorting (steps)", ""], ["Blood circulation", "Heart"], ["Plant cell", "Nucleus"]]) {
    await teacher.getByRole("button", { name, exact: true }).click();
    if (word) await student.locator("svg text", { hasText: word }).first().waitFor();
    await student.waitForTimeout(1500);
    const n = await student.locator("svg g[data-id]").count();
    assert.ok(n > 0, `${name}: student board has objects`);
    if (shots) await student.screenshot({ path: `${shots}/student-${name.replace(/\W+/g, "-").toLowerCase()}.png` });
  }

  // Typed transcript reaches the teacher's transcript panel (AI disabled → the note says so, the lesson goes on).
  await teacher.getByLabel("Typed transcript").fill("Now let's look at how the heart pumps blood through the lungs and the body.");
  await teacher.getByRole("button", { name: "Send", exact: true }).click();
  await teacher.locator(".log .lines p", { hasText: "heart pumps" }).waitFor();

  // Clear, then end the lesson: both sides see the end state; the summary has no transcript for students.
  await teacher.getByRole("button", { name: "Clear" }).click();
  await student.waitForFunction(() => document.querySelectorAll("svg g[data-id]").length === 0);
  teacher.once("dialog", (d) => d.accept());
  await teacher.getByRole("button", { name: "End lesson" }).click();
  await teacher.getByText("Lesson summary").waitFor();
  await student.getByText("The lesson has ended").waitFor();
  if (shots) await teacher.screenshot({ path: `${shots}/teacher-summary.png` });
  const sum = await (await fetch(`${BASE}/api/sessions/${id}/summary`)).json();
  assert.equal(sum.transcript, undefined);
  assert.ok(sum.visuals.length >= 7, "summary lists the visuals shown");
  assert.deepEqual(errors, [], "no page errors");
  console.log(`e2e smoke passed (${sum.visuals.length} visuals)`);
} finally {
  await browser.close();
  server.kill();
}
