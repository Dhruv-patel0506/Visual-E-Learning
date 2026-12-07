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
const server = spawn(process.execPath, ["server/index.ts"], { env: { PATH: process.env.PATH, PORT: String(PORT), DATA_DIR: mkdtempSync(join(tmpdir(), "lb-")), AI_DEMO: "off" }, stdio: ["ignore", "pipe", "inherit"] });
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
  await teacher.getByRole("tab", { name: /Live Board/ }).click(); // the teaching modes: Course Mat, Live Tutor, Live Board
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

  // Premade course: choose one, its first beat's visual reaches the student; walk to a beat with a quiz and run it.
  await teacher.getByLabel("Course", { exact: true }).selectOption("data-analytics");
  await teacher.getByRole("button", { name: "Show visual again" }).waitFor();
  await student.waitForFunction(() => document.querySelectorAll("svg g[data-id]").length > 0);
  for (let i = 0; i < 12 && !(await teacher.getByRole("button", { name: "❓ Ask the class" }).isVisible()); i++)
    await teacher.locator(".row button.primary", { hasText: "Next" }).click();
  await teacher.getByRole("button", { name: "❓ Ask the class" }).click();
  await student.getByText("Quick check").waitFor();
  await student.locator(".quiz .options button").first().click();
  await teacher.getByText("Quiz live · 1 of 1 answered").waitFor();
  // A student on the HTTP polling fallback (WebSockets blocked) sees the question without the answer, and can vote.
  const { quiz } = await (await fetch(`${BASE}/api/sessions/${id}/scene`)).json();
  assert.ok(quiz.poll.question && quiz.poll.answer === undefined && quiz.reveal === null);
  await fetch(`${BASE}/api/sessions/${id}/vote`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: quiz.poll.id, choice: 0, voter: "polling-student-1" }) });
  await teacher.getByText("Quiz live · 2 of 1 answered").waitFor();
  await teacher.getByRole("button", { name: "Reveal answer" }).click();
  await student.locator(".quiz .options button.right").waitFor();
  if (shots) await student.screenshot({ path: `${shots}/student-quiz.png` });
  await teacher.getByRole("button", { name: "Close quiz" }).click();
  await student.getByText("Quick check").waitFor({ state: "detached" });

  // Word bank: add topics, drag one onto the board (AI is off, so it becomes the board title the teacher talks over).
  await teacher.getByLabel("New word bank topics").fill("Osmosis, Diffusion");
  await teacher.getByRole("button", { name: "Add", exact: true }).click();
  await teacher.getByRole("button", { name: "Teach Osmosis" }).click();
  await student.locator("svg text", { hasText: "Osmosis" }).waitFor();
  // Native HTML5 drag events with a real DataTransfer (Playwright's mouse drag doesn't carry dataTransfer reliably).
  await teacher.evaluate(() => {
    const dt = new DataTransfer(), zone = document.querySelector(".dropzone");
    const chip = [...document.querySelectorAll(".bank li")].find((li) => li.textContent.includes("Diffusion"));
    chip.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    for (const t of ["dragenter", "dragover", "drop"]) zone.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await student.locator("svg text", { hasText: "Diffusion" }).waitFor();

  // Workbench: without an AI key the server says so; a saved AI lesson is taught with the normal lesson player.
  await teacher.getByLabel("Lesson topic").fill("SQL joins");
  await teacher.getByRole("button", { name: "Generate lesson" }).click();
  await teacher.locator(".workbench .error", { hasText: "GEMINI_API_KEY" }).waitFor();
  await teacher.evaluate(() => localStorage.setItem("lb-my-lessons", JSON.stringify([{ id: "ai-e2e", title: "Joins draft", minutes: 20, goals: ["g"], beats: [
    { title: "Recap", say: ["a", "b"], visual: { topic: "Joins", ops: [{ op: "add", object: { id: "p", type: "process", steps: ["FROM", "JOIN", "WHERE"] } }] },
      lab: { setup: "CREATE TABLE t (n INT); INSERT INTO t VALUES (1), (2);", solution: "SELECT n FROM t WHERE n > 1;" },
      overlay: { title: "Join pipeline", primitives: [{ id: "a", shape: "node", x: -0.6, y: 0, z: 0, size: 0.3, color: "blue", label: "orders", animate: "none" },
        { id: "b", shape: "stack", x: 0.6, y: 0, z: 0, size: 0.3, color: "green", label: "result", animate: "pulse", layers: 3 },
        { id: "c", shape: "arrow", x: 0, y: 0, z: 0, size: 0.25, color: "orange", animate: "none", from: "a", to: "b" }] } },
    { title: "Inner join", say: ["a", "b"] }] }])));
  await teacher.reload();
  await teacher.locator(".chip.live").waitFor();
  await teacher.locator(".workbench summary", { hasText: "My lessons" }).click();
  await teacher.getByRole("button", { name: "Teach", exact: true }).click();
  await student.locator("svg text", { hasText: "WHERE" }).waitFor();
  await teacher.getByText("AI-written lab").waitFor();
  // 3D overlay: the beat's own overlay reaches the student, drawn with WebGL.
  await teacher.getByRole("button", { name: "🧊 3D overlay" }).click();
  await student.locator(".overlay-title", { hasText: "Join pipeline" }).waitFor();
  await student.waitForFunction(() => { // something was drawn: the 3D canvas is not empty
    const c = document.querySelector("canvas.overlay3d"); if (!c || !c.width) return false;
    const x = document.createElement("canvas"); x.width = 64; x.height = 40; const g = x.getContext("2d"); g.drawImage(c, 0, 0, 64, 40);
    return g.getImageData(0, 0, 64, 40).data.some((v, i) => i % 4 === 3 && v > 0);
  });
  if (shots) await student.screenshot({ path: `${shots}/student-3d-overlay.png` });
  await teacher.getByRole("button", { name: "Remove 3D overlay" }).click();
  await student.locator(".overlay-title").waitFor({ state: "detached" });
  await teacher.getByRole("button", { name: "🧪 Open lab for class" }).click();
  await student.getByRole("button", { name: /Run/ }).click();
  await student.getByText("✓ matches the lesson's answer").waitFor();
  await teacher.getByText("1 runs, 1 matched").waitFor();
  await teacher.getByRole("button", { name: "Close the lab" }).click();
  await student.getByLabel("SQL query").waitFor({ state: "detached" });
  await teacher.getByRole("button", { name: "Leave the course" }).click();

  // Course Mat: a library lesson onto the mat, confirm, see its contents, teach it with the lesson player.
  await teacher.getByRole("tab", { name: /Course Mat/ }).click();
  await teacher.getByLabel("Search lessons").fill("Decisions and loops");
  await teacher.getByRole("button", { name: "Add Decisions and loops to the mat" }).click();
  await teacher.getByRole("button", { name: "✓ Confirm the flow" }).click();
  await teacher.locator(".flow-beat summary", { hasText: "if / elif / else" }).waitFor();
  await teacher.locator(".mat-code .code-panel li", { hasText: "scores = [72, 95, 88]" }).first().waitFor({ state: "attached" }); // real code inside the card
  if (shots) await teacher.screenshot({ path: `${shots}/course-mat-flow.png`, fullPage: true });
  await teacher.getByRole("button", { name: "▶ Teach this flow" }).click();
  await student.locator("svg text", { hasText: "score >= 90?" }).waitFor();
  await teacher.getByRole("button", { name: "Leave the course" }).click();
  await teacher.getByRole("tab", { name: /Live Tutor/ }).click();

  // Live Explainer, no AI needed: a saved course opens, steps draw in, and students' screens follow the drawing.
  const scene = { title: "Heart pump", steps: ["Blood returns through the veins.", "The right side pumps it to the lungs.", "The left side pumps it to the body."].map((say, i) => ({ say, focus: i ? [`a${i}`] : [] })),
    elements: [{ id: "heart", kind: "path", d: "M500 200 C 420 120 300 200 380 300 L 500 420 L 620 300 C 700 200 580 120 500 200 Z", color: "red", fill: true, at: 0 },
      { id: "a1", kind: "arrow", points: [[380, 300], [200, 300]], flow: true, label: "to the lungs", color: "sky", at: 1 },
      { id: "a2", kind: "arrow", points: [[620, 300], [820, 300]], flow: true, label: "to the body", color: "red", at: 2 }] };
  const model3d = { title: "Heart in 3D", parts: [{ id: "heart", shape: "sphere", radius: 1.5, color: "red", label: "Heart" },
    { id: "vein", shape: "tube", path: [[-4, 0, 0], [-1.5, 0.5, 0]], tube: 0.2, color: "sky", label: "Vena cava" },
    { id: "pump", parent: "heart", shape: "rotor", radius: 0.6, label: "Pump" }, { id: "lung", shape: "capsule", pos: [3, 1, 0], label: "Lung" }],
    anims: [{ id: "beat", part: "heart", kind: "pulse", period: 1 }, { id: "blood", part: "vein", kind: "flow", count: 8, color: "#38bdf8" }],
    shots: [{ step: 0, focus: ["vein"], view: "front" }, { step: 1, focus: ["heart", "lung"], highlight: ["heart"], xray: ["heart"] }] };
  await teacher.locator(".explainer input[type=file]").setInputFiles({ name: "heart.explainer.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ course: { title: "Circulation", summary: "", level: "beginner", concepts: [], parts: [{ title: "Heart pump", goal: "", module: "Heart" }] }, scenes: { 0: scene }, models: { p0: model3d } })) });
  await teacher.locator(".explain-stage svg.sketch").waitFor();
  await teacher.locator(".model3d .model3d-title", { hasText: "Heart in 3D" }).waitFor(); // the 3D engine built the saved model
  await teacher.waitForFunction(() => { const c = document.querySelector(".model3d canvas"); return !!c && c.width > 0; });
  await teacher.getByLabel("Show on students' screens").check();
  await student.locator(".lesson-card .say", { hasText: "Blood returns through the veins." }).waitFor();
  await teacher.getByLabel("Next step").click();
  await student.locator("svg.sketch text", { hasText: "to the lungs" }).waitFor();
  await student.locator(".lesson-card .say", { hasText: "pumps it to the lungs" }).waitFor();
  await student.locator(".model3d .model3d-title", { hasText: "Heart in 3D" }).waitFor();
  await student.locator(".tag3d.hl", { hasText: "Heart" }).waitFor(); // step 2 highlights the heart on the student's 3D view too
  if (shots) await student.screenshot({ path: `${shots}/student-explainer.png` });
  await teacher.getByLabel("Show on students' screens").uncheck();
  await student.locator(".sketch-stage").waitFor({ state: "detached" });
  await teacher.getByRole("button", { name: "Close the course" }).click();
  await teacher.getByRole("tab", { name: /Live Board/ }).click();

  // SQL lab: the teacher opens the beat's lab for the class; a student edits and runs it; the teacher sees the count.
  await teacher.getByLabel("Course", { exact: true }).selectOption("sql");
  await teacher.getByLabel("Lesson", { exact: true }).selectOption("sq-2-1");
  await teacher.getByRole("button", { name: "🧊 3D overlay" }).click(); // premade beat: the AI makes it; no key here
  await teacher.getByText(/No AI key is set/).waitFor();
  await teacher.getByRole("button", { name: "🧪 Open lab for class" }).click();
  await student.getByLabel("SQL query").waitFor();
  await student.getByRole("button", { name: /Run/ }).click();
  await student.getByText("✓ matches the lesson's answer").waitFor();
  await student.getByLabel("SQL query").fill("DROP TABLE nothing_here");
  await student.getByRole("button", { name: /Run/ }).click();
  await student.locator(".lab .error").waitFor();
  if (shots) await student.screenshot({ path: `${shots}/student-sql-lab.png` });
  await teacher.getByText("2 runs, 1 matched the answer, 1 errors").waitFor();
  await teacher.getByRole("button", { name: "Close the lab" }).click();
  await student.getByLabel("SQL query").waitFor({ state: "detached" });
  await teacher.getByRole("button", { name: "Leave the course" }).click();

  // Library and rehearsal pages: all courses listed; a code walkthrough renders and steps.
  const lib = await ctx.newPage(); lib.on("pageerror", (e) => errors.push(e.message));
  await lib.goto(`${BASE}/courses`);
  await lib.getByRole("heading", { name: "Course library" }).waitFor();
  await lib.locator(".course-card h3").nth(13).waitFor();
  assert.equal(await lib.locator(".course-card h3").count(), 14, "all courses in the library");
  await lib.goto(`${BASE}/courses/data-science/ds-3-2`);
  await lib.locator("svg text", { hasText: "DecisionTreeClassifier" }).first().waitFor();
  const nbLink = lib.getByRole("link", { name: "Download .ipynb" });
  assert.equal(await nbLink.getAttribute("href"), "/notebooks/data-science/ds-3-2.ipynb");
  assert.equal((await fetch(`${BASE}/notebooks/data-science/ds-3-2.ipynb`)).status, 200, "notebook downloads");
  await lib.getByRole("button", { name: "Step ▶" }).click();
  if (shots) await lib.screenshot({ path: `${shots}/rehearse.png` });
  await lib.close();

  // Whiteboard: draw with the mouse, a shape, undo, erase; every change reaches the server (and students).
  const ink = async () => (await (await fetch(`${BASE}/api/sessions/${id}/scene`)).json()).ink;
  const drag = async (from, to) => {
    await teacher.locator("canvas.ink").scrollIntoViewIfNeeded();
    const box = await teacher.locator("canvas.ink").boundingBox();
    await teacher.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]); await teacher.mouse.down();
    for (let i = 1; i <= 8; i++) await teacher.mouse.move(box.x + box.width * (from[0] + (to[0] - from[0]) * i / 8), box.y + box.height * (from[1] + (to[1] - from[1]) * i / 8));
    await teacher.mouse.up();
  };
  const until = async (n) => { for (let i = 0; i < 40 && (await ink()).length !== n; i++) await teacher.waitForTimeout(100); assert.equal((await ink()).length, n); };
  await teacher.getByRole("button", { name: "Pen", exact: true }).click();
  await drag([0.1, 0.2], [0.4, 0.3]);
  await until(1);
  assert.equal((await ink())[0].tool, "pen");
  await teacher.getByRole("button", { name: "Colour #2563eb" }).click();
  await teacher.getByRole("button", { name: "Rectangle" }).click();
  await drag([0.5, 0.5], [0.8, 0.8]);
  await until(2);
  assert.deepEqual([(await ink())[1].tool, (await ink())[1].color], ["rect", "#2563eb"]);
  await teacher.getByRole("button", { name: "↶ Undo" }).click();
  await until(1);
  await teacher.getByRole("button", { name: /Eraser/ }).click();
  await drag([0.25, 0.1], [0.25, 0.4]);
  await until(0);
  await teacher.getByRole("button", { name: "Pen", exact: true }).click();
  await drag([0.2, 0.6], [0.3, 0.7]);
  await until(1);
  if (shots) await student.screenshot({ path: `${shots}/student-ink.png` });

  // Clear, then end the lesson: both sides see the end state; the summary has no transcript for students.
  await teacher.getByRole("button", { name: "Clear", exact: true }).click();
  await student.waitForFunction(() => document.querySelectorAll("svg g[data-id]").length === 0);
  teacher.once("dialog", (d) => d.accept());
  const downloads = []; teacher.on("download", (d) => downloads.push(d));
  await teacher.getByRole("button", { name: "End lesson" }).click();
  await teacher.getByText("Lesson summary").waitFor();
  await student.locator(".review").waitFor(); // the same link now shows the review
  if (shots) await teacher.screenshot({ path: `${shots}/teacher-summary.png` });
  const sum = await (await fetch(`${BASE}/api/sessions/${id}/summary`)).json();
  assert.equal(sum.transcript, undefined);
  assert.ok(sum.visuals.length >= 7, "summary lists the visuals shown");
  // Ending saved the board to the teacher's device: an image and the data (with the ink).
  for (let i = 0; i < 50 && downloads.length < 2; i++) await teacher.waitForTimeout(100);
  const files = Object.fromEntries(downloads.map((d) => [d.suggestedFilename().split(".").pop(), d]));
  assert.match(files.png?.suggestedFilename() ?? "", /^liveboard-science-demo-.*\.png$/);
  const { readFileSync } = await import("node:fs");
  const png = readFileSync(await files.png.path()), saved = JSON.parse(readFileSync(await files.json.path(), "utf8"));
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(saved.ink.length, 1);
  assert.deepEqual(errors, [], "no page errors");
  console.log(`e2e smoke passed (${sum.visuals.length} visuals)`);
} finally {
  await browser.close();
  server.kill();
}
