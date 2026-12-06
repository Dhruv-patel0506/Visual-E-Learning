// Checks one beat of a lesson the way the board will show it: the visual must be a valid scene plan whose text isn't
// silently cut and that stays on the board, and the quiz must be a valid live quiz. Used by the course test (premade
// lessons must have no problems) and by the AI lesson generator (it drops what fails instead of showing it).
import type { Beat } from "./kit.ts";
import { parsePlan } from "../shared/schema.ts";
import { applyPlan, emptyScene } from "../shared/scene.ts";
import { expand, bounds } from "../shared/draw.ts";
import { PollInput } from "../server/sessions.ts";

export const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
};

export function visualProblems(visual: Beat["visual"]): string[] {
  if (!visual) return [];
  const { plan, dropped } = parsePlan({ schemaVersion: "1", decision: "new", ...visual });
  if (!plan) return dropped.length ? dropped : ["invalid visual"];
  const problems = [...dropped], kept = new Set(strings(plan.ops));
  for (const s of strings(visual.ops)) if (!kept.has(s.replace(/\s+$/, ""))) problems.push(`text was cut: "${s}"`);
  for (const o of applyPlan(emptyScene(), plan).state.objects) {
    const bx = bounds(expand(o));
    if (!(bx && bx.x > -30 && bx.y > -30 && bx.x + bx.w < 1060 && bx.y + bx.h < 640)) problems.push(`${o.type} runs off the board ${JSON.stringify(bx)}`);
  }
  return problems;
}

export function quizProblems(check: Beat["check"]): string[] {
  if (!check) return [];
  const r = PollInput.safeParse(check);
  if (!r.success) return [`quiz invalid: ${r.error.message}`];
  return JSON.stringify(strings(r.data)) === JSON.stringify(strings({ ...check })) ? [] : ["quiz text was cut"];
}
