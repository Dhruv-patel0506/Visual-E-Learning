/**
 * Verifies every authored lesson:
 *  1. validates against the Lesson schema
 *  2. re-runs every python/javascript code segment and compares stdout to `output`
 *  3. runs python "predict" practice questions where they are self-contained
 * Run: npm run verify
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Lesson } from "../src/shared/lessonSchema.js";
import { AUTHORED } from "../src/content/lessons/index.js";
import { findLesson } from "../src/content/curricula.js";

function run(lang: string, code: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-"));
  const file = path.join(dir, lang === "python" ? "main.py" : "main.mjs");
  fs.writeFileSync(file, code);
  try {
    return execFileSync(lang === "python" ? "python3" : "node", lang === "python" ? ["-I", file] : [file], { cwd: dir, encoding: "utf8", timeout: 20000 }).trimEnd();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

let failures = 0;
const fail = (msg: string) => { failures++; console.log("  ✗ " + msg); };
for (const l of Object.values(AUTHORED)) {
  console.log(`• ${l.id}`);
  const r = Lesson.safeParse(l);
  if (!r.success) fail("schema: " + r.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; "));
  if (!findLesson(l.id)) fail("not in catalog");
  for (const s of l.segments) {
    if (s.kind !== "code") continue;
    if (!["python", "javascript"].includes(s.language)) continue;
    const got = run(s.language, s.code);
    if (got !== s.output.trimEnd()) fail(`code "${s.title}" output differs:\n--- expected\n${s.output}\n--- got\n${got}`);
    else console.log(`  ✓ code "${s.title}" output matches`);
    const lines = s.code.split("\n").length;
    for (const w of s.walkthrough) if (w.lines.some((n) => n < 1 || n > lines)) fail(`walkthrough line out of range in "${s.title}": ${w.lines}`);
  }
  for (const a of l.api) {
    if (l.curriculum !== "data-science") continue;
    const got = run("python", `import numpy as np\nprint(repr(${a.example}))`);
    if (got !== a.output) fail(`api ${a.name} example: expected ${JSON.stringify(a.output)} got ${JSON.stringify(got)}`);
    else console.log(`  ✓ api ${a.name} example`);
  }
  for (const q of l.practice) {
    if (q.type !== "predict") continue;
    let code = q.code;
    if (l.id === "color-contrast-systems") {
      const seg = l.segments.find((s) => s.kind === "code");
      code = (seg && seg.kind === "code" ? seg.code.split("\n\nprint")[0] : "") + "\n" + q.code;
    }
    if (l.id === "sql-injection-defense") {
      const seg = l.segments.find((s) => s.kind === "code");
      code = (seg && seg.kind === "code" ? seg.code.split("\nunsafe")[0] : "") + "\n" + `print(${q.code})`;
    }
    const lang = l.curriculum === "nodejs" ? "javascript" : "python";
    if (lang === "javascript") code = code; // ESM file; question is about callbacks/CommonJS order, run via -e below
    const got = lang === "javascript"
      ? execFileSync("node", ["-e", q.code], { encoding: "utf8" }).trimEnd()
      : run("python", code);
    if (got !== q.answer.trimEnd()) fail(`practice ${q.id}: expected ${JSON.stringify(q.answer)} got ${JSON.stringify(got)}`);
    else console.log(`  ✓ practice ${q.id}`);
  }
}
console.log(failures ? `\n${failures} problem(s)` : "\nall authored lessons verified");
process.exit(failures ? 1 : 0);
