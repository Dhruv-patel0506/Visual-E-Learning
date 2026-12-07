// 3D overlays from the AI router (Gemini first, Claude Haiku when its key is set): the teacher asks for one on a beat
// (premade course or Workbench lesson) and every student sees it over the board. Results are cached by request, so a
// beat taught again, in any session, costs no tokens.
import { createHash } from "node:crypto";
import { OVERLAY_CATALOGUE, parseOverlay, type Overlay } from "../shared/overlay.ts";
import { sanitizeText } from "../shared/schema.ts";
import { ProviderError, type Router } from "./router.ts";

export const OVERLAY_PROMPT = `You design a small 3D scene that helps students see one idea from a lesson. It is drawn
over the teacher's whiteboard while they explain it.

OUTPUT: one JSON object, nothing else (no prose, no markdown fences).
${OVERLAY_CATALOGUE}

RULES
- Show the structure of the idea (parts, layers, flow, relationships), not decoration. 3-8 primitives is usually right.
- Use arrows for flow or dependency, stacks for layers, nodes for named parts. Labels are the terms the teacher uses.
- Accurate, standard facts only. No student names, no personal data, no URLs.
- Animate at most two primitives, and only where motion means something (spin = rotation/cycle, pulse = the focus,
  float = loose/independent, orbit = something circling a centre).`;

export interface OverlayRequest { topic: string; points: string[] }
export interface OverlayResult { overlay: Overlay; provider: string; model: string; tokensIn: number; tokensOut: number; cached: boolean }

export function parseOverlayRequest(b: Record<string, unknown>): OverlayRequest | string {
  const topic = sanitizeText(String(b.topic ?? "").slice(0, 480), 120);
  if (topic.length < 2) return "Give the beat's topic.";
  const points = Array.isArray(b.points) ? b.points.filter((p) => typeof p === "string").slice(0, 6).map((p) => sanitizeText(p.slice(0, 1200), 300)).filter(Boolean) : [];
  return { topic, points };
}

export function acceptOverlay(text: string): Overlay {
  let v: unknown;
  try { v = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch { throw new ProviderError("bad_output", "model did not return valid JSON"); }
  const r = parseOverlay(v);
  if ("error" in r) throw new ProviderError("bad_output", r.error);
  return r.overlay;
}

export class OverlayMaker {
  private cache = new Map<string, Omit<OverlayResult, "cached" | "tokensIn" | "tokensOut">>();
  private max: number;
  constructor(max = 500) { this.max = max; }

  /** Cached result for this request, if any (free: no AI call). */
  cached(req: OverlayRequest): OverlayResult | null {
    const hit = this.cache.get(key(req));
    return hit ? { ...hit, tokensIn: 0, tokensOut: 0, cached: true } : null;
  }

  async make(router: Router, req: OverlayRequest, timeoutMs = 30_000): Promise<OverlayResult> {
    const hit = this.cached(req);
    if (hit) return hit;
    const user = `TOPIC: ${req.topic}\nWHAT THE TEACHER SAYS:\n${req.points.map((p) => `- ${p}`).join("\n") || "- (no notes)"}`;
    const { value, provider, model, completion } = await router.complete({ role: "model3d", system: OVERLAY_PROMPT, user, maxTokens: 2000 }, acceptOverlay, timeoutMs);
    const k = key(req);
    if (this.cache.size >= this.max) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(k, { overlay: value, provider, model });
    return { overlay: value, provider, model, tokensIn: completion.tokensIn, tokensOut: completion.tokensOut, cached: false };
  }
}
const key = (r: OverlayRequest) => createHash("sha256").update(JSON.stringify([r.topic, r.points])).digest("hex");
