// LiveBoard Buddy: a student shares their screen in the browser and asks about it; the AI answers aloud and draws on
// it (shared/buddy.ts). Questions go through this server, so the institution's AI keys never reach the student and
// every question is tied to a live class. Screenshots go to the AI provider and nowhere else: never stored or logged.
import { z } from "zod";
import { BUDDY_PROMPT, BuddyAnswer } from "../shared/buddy.ts";
import { describeScene, type SceneState } from "../shared/scene.ts";
import type { Scene } from "../shared/sketch.ts";

// A 1600-wide JPEG (what the page sends) is ~150-500 kB, ~0.7 MB as base64.
const IMAGE = z.string().max(2_500_000).regex(/^[A-Za-z0-9+/]+={0,2}$/, "images must be base64 JPEG");
const Px = z.number().int().min(16).max(8000);
export const BuddyRequest = z.strictObject({
  question: z.string().trim().min(1).max(2000),
  images: z.array(IMAGE).max(2).default([]),                     // the shared screen now (and optionally a zoomed part)
  size: z.strictObject({ w: Px, h: Px }).optional(),             // pixel size of images[0]
  history: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) })).max(10).default([]),
});
export type BuddyRequest = z.infer<typeof BuddyRequest>;
export const BUDDY_MAX_BODY = 5_500_000;

export function parseBuddyRequest(b: unknown): BuddyRequest | string {
  const r = BuddyRequest.safeParse(b);
  return r.success ? r.data : `Invalid buddy request: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`;
}

/** What the class is on right now, so the buddy answers in the context of the lesson. */
export function classContext(s: { subject: string; scene: SceneState; explain?: { scene: Scene; step: number } | null }): string {
  const lines = [`The student is in a live class${s.subject ? ` on "${s.subject}"` : ""}.`];
  if (s.explain) {
    const step = s.explain.scene.steps[s.explain.step];
    lines.push(`The tutor is teaching "${s.explain.scene.title}"${step?.title ? `, now at "${step.title}"` : ""}${step?.key ? `: ${step.key}` : ""}.`);
  }
  if (s.scene.objects.length) lines.push(`The class board shows: ${describeScene(s.scene, 800)}`);
  return lines.join("\n");
}

export function buddyPrompt(r: BuddyRequest, context: string): { system: string; user: string } {
  const past = r.history.map((m) => `${m.role === "user" ? "Student" : "You"}: ${m.content}`).join("\n");
  const screen = !r.images.length ? "No screen is shared: answer without marks."
    : `The screenshot is ${r.size ? `${r.size.w}x${r.size.h}` : "unknown size"} pixels.${r.images.length > 1 ? " The second image is a zoomed part of it, for reading; mark on the first." : ""}`;
  return {
    system: `${BUDDY_PROMPT}\n\nCLASS CONTEXT (the teacher's live lesson):\n${context}`,
    user: [past && `Conversation so far:\n${past}`, screen, `Student now: <<<${r.question}>>>`].filter(Boolean).join("\n\n"),
  };
}

/** The AI's JSON, checked; marks are clamped to the screenshot so nothing is drawn off screen. */
export function acceptBuddy(text: string, size?: { w: number; h: number }): BuddyAnswer {
  const m = text.match(/\{[\s\S]*\}/);
  let raw: unknown;
  try { raw = JSON.parse(m ? m[0] : text); } catch { throw new Error("the answer was not JSON"); }
  const r = BuddyAnswer.safeParse(raw);
  if (!r.success) throw new Error(`the answer did not match: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
  if (!size) return { ...r.data, marks: [], model: r.data.model && { ...r.data.model, x: 0, y: 0 } };
  const cx = (v: number) => Math.min(v, size.w), cy = (v: number) => Math.min(v, size.h);
  const marks = r.data.marks.map((k) => k.kind === "arrow" ? { ...k, x1: cx(k.x1), y1: cy(k.y1), x2: cx(k.x2), y2: cy(k.y2) }
    : k.kind === "box" ? { ...k, x: cx(k.x), y: cy(k.y), w: Math.min(k.w, size.w - cx(k.x)), h: Math.min(k.h, size.h - cy(k.y)) }
    : { ...k, x: cx(k.x), y: cy(k.y) });
  return { ...r.data, marks, model: r.data.model && { ...r.data.model, x: cx(r.data.model.x), y: cy(r.data.model.y) } };
}
