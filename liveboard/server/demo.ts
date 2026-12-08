// Demo mode: a stand-in AI that answers from the sample files in demo/ (plain JSON anyone can edit), so the whole
// product can be shown and tested with no key and no spend. "{{topic}}" in a sample becomes the topic asked about.
// It is a provider like any other: switching to real AI is only a matter of adding keys (admin page).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUDDY_PROMPT } from "../shared/buddy.ts";
import { CLIP_PROMPT } from "./clips.ts";
import { NOTES_PROMPT } from "./notes.ts";
import { ARC_PROMPT, CODE_PROMPT, GRILL_PROMPT, LAB_PROMPT, MODEL_PROMPT, PLAN_PROMPT, SCENE_PROMPT, TRANSLATE_PROMPT } from "./explainer.ts";
import { SYSTEM_PROMPT as BOARD_PROMPT } from "./planner.ts";
import { ProviderError, type CompletionRequest, type Provider } from "./router.ts";

export const DEMO_DIR = process.env.DEMO_DIR || join(import.meta.dirname, "..", "demo");
const EXAMPLES = join(import.meta.dirname, "..", "examples"); // ready-made live-board drawings
const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8"); // read each time: edits show at once
const fill = (s: string, topic: string) => s.replaceAll("{{topic}}", topic.replace(/["\\\n]/g, " ").slice(0, 60));
const topicOf = (user: string) => /^TOPIC: (.+)$/m.exec(user)?.[1]?.trim() || "this topic";

export function demoProvider(dir = DEMO_DIR): Provider {
  const answer = (r: CompletionRequest): string => {
    const topic = topicOf(r.user);
    const is = (prompt: string) => r.system.startsWith(prompt); // some jobs append context to their prompt
    switch (true) {
      case is(SCENE_PROMPT): return fill(read(dir, "scene.json"), topic);
      case is(MODEL_PROMPT): return fill(read(dir, "model.json"), topic);
      case is(PLAN_PROMPT): return fill(read(dir, "plan.json"), topic === "this topic" ? "your lecture" : topic);
      case is(LAB_PROMPT): return read(dir, "lab.json");
      case is(GRILL_PROMPT): return fill(read(dir, "grill.json"), topic);
      case is(ARC_PROMPT): { const n = Number(/^DAYS: (\d+)/m.exec(r.user)?.[1]) || 2;
        return JSON.stringify({ title: `${topic} in ${n} days (demo)`, summary: "A sample multi-day course.", days: Array.from({ length: n }, (_, i) => ({ title: `Day ${i + 1} of ${topic}`, goal: "A sample day." })) }); }
      case is(BOARD_PROMPT): { // the live board: the example drawing whose name the teacher said, else the first
        const files = readdirSync(EXAMPLES).filter((f) => f.endsWith(".json")).sort(), said = r.user.toLowerCase();
        return read(EXAMPLES, files.find((f) => said.includes(f.replace(/\.json$/, "").split("-")[0])) ?? files[0]);
      }
      case is(NOTES_PROMPT): return fill(read(dir, "notes.json"), /^SUBJECT: (.+)$/m.exec(r.user)?.[1]?.trim() || "Today's lesson");
      case is(CLIP_PROMPT): return fill(read(dir, "clip.txt"), topic);
      case is(TRANSLATE_PROMPT): return JSON.stringify({ language: "not translated (demo)", paragraphs: r.user.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).slice(0, 40) });
      case is(CODE_PROMPT): return JSON.stringify({ title: "Your program, step by step (demo)", steps: Array.from({ length: 40 }, (_, i) =>
        ({ i, say: i === 0 ? "Demo mode: the real run is shown line by line; with an AI key each step is explained." : `Step ${i + 1} of the run.` })) });
      case is(BUDDY_PROMPT): { // sample marks are fractions of the screen; scale them to the screenshot
        const [, w, h] = /screenshot is (\d+)x(\d+) pixels/.exec(r.user) ?? ["", "1600", "900"];
        const sx = (v: unknown) => Math.round(Number(v) * Number(w)), sy = (v: unknown) => Math.round(Number(v) * Number(h));
        const b = JSON.parse(read(dir, "buddy.json")) as { marks: Record<string, unknown>[]; model?: Record<string, unknown> };
        b.marks = b.marks.map((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, /^(x|x1|x2|w)$/.test(k) ? sx(v) : /^(y|y1|y2|h)$/.test(k) ? sy(v) : k === "r" ? sx(v) : v])));
        if (b.model) b.model = { ...b.model, x: sx(b.model.x), y: sy(b.model.y) };
        return JSON.stringify(b);
      }
      default: throw new ProviderError("bad_request", "Demo mode has no sample for this feature. Add an AI key on the admin page.");
    }
  };
  return { name: "demo", model: "demo", configured: true, dailyLimit: 1_000_000,
    async complete(r) { return { text: answer(r), tokensIn: 0, tokensOut: 0 }; } };
}

/** "on": always demo. "off": real providers only. "auto" (default): demo only while no AI key is set. */
export type DemoMode = "auto" | "on" | "off";
export const useDemo = (mode: DemoMode, anyKey: boolean) => mode === "on" || (mode === "auto" && !anyKey);
