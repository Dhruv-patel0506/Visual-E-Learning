// The desktop buddy (desktop-buddy/, a Windows app that points at things on the student's screen) asks its questions
// through this server, so the institution's AI keys never leave the server and every question is tied to a live class.
// Screenshots go to the AI provider and nowhere else: never stored, never logged.
import { z } from "zod";
import { describeScene, type SceneState } from "../shared/scene.ts";
import type { Scene } from "../shared/sketch.ts";

// A 1280-wide JPEG (what the buddy sends) is ~100-400 kB, ~0.5 MB as base64.
const IMAGE = z.string().max(2_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/, "images must be base64 JPEG");
export const BuddyRequest = z.strictObject({
  question: z.string().trim().min(1).max(4000),
  system: z.string().max(16_000).default(""),       // the buddy's own instructions (pointing format, locator grids)
  images: z.array(IMAGE).max(4).default([]),
  history: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).max(12).default([]),
});
export type BuddyRequest = z.infer<typeof BuddyRequest>;
export const BUDDY_MAX_BODY = 8_500_000;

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

/** The prompt for the router: the buddy's instructions, the class context, then the conversation so far. */
export function buddyPrompt(r: BuddyRequest, context: string): { system: string; user: string } {
  const system = `${r.system || "You are a patient tutor who can see the student's screen. Answer in short spoken sentences."}

CLASS CONTEXT (from the teacher's live lesson; use it to connect your answer to what the class is learning):
${context}`;
  const past = r.history.map((m) => `${m.role === "user" ? "Student" : "You"}: ${m.content}`).join("\n");
  return { system, user: past ? `Conversation so far:\n${past}\n\nStudent now: ${r.question}` : r.question };
}
