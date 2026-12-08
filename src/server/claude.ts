import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

/** Credentials: ANTHROPIC_API_KEY, or a profile from `ant auth login` (picked up automatically). */
export const client = new Anthropic();

export const MODELS = {
  /** Pedagogical brain: grilling, curriculum, beat manifests. */
  orchestrator: process.env.ORCHESTRATOR_MODEL ?? "claude-sonnet-5-5",
  /** Claude fallback for 3D scenes and templates (the cheapest current Claude). */
  live: process.env.LIVE_OVERLAY_MODEL ?? "claude-haiku-5-5",
};

export class ModelRefusal extends Error {}

/**
 * Long, high-quality structured generation (orchestrator). Streams to avoid HTTP timeouts,
 * uses adaptive thinking, and opts into server-side refusal fallbacks.
 */
export async function generateStructured<S extends z.ZodType>(opts: {
  system: string;
  user: string;
  schema: S;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
}): Promise<z.infer<S>> {
  const stream = client.beta.messages.stream({
    model: MODELS.orchestrator,
    max_tokens: opts.maxTokens ?? 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: opts.effort ?? "high", format: zodOutputFormat(opts.schema) },
    // Skill text is stable → cache it; only the user turn varies between calls.
    system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: opts.user }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new ModelRefusal(msg.stop_details?.explanation ?? "refused");
  if (msg.stop_reason === "max_tokens") throw new Error("output truncated (max_tokens)");
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return opts.schema.parse(JSON.parse(text));
}

/** Fast structured call for the live path (small output, low effort, no streaming needed). */
export async function generateFast<S extends z.ZodType>(opts: {
  system: string;
  content: Anthropic.ContentBlockParam[];
  schema: S;
  signal?: AbortSignal;
}): Promise<z.infer<S>> {
  const res = await client.messages.parse(
    {
      model: MODELS.live,
      max_tokens: 8000,
      output_config: { effort: "low", format: zodOutputFormat(opts.schema) },
      system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: opts.content }],
    },
    { signal: opts.signal, timeout: 20_000, maxRetries: 0 },
  );
  if (res.stop_reason === "refusal") throw new ModelRefusal("refused");
  if (!res.parsed_output) throw new Error(`no parsed output (stop_reason=${res.stop_reason})`);
  return res.parsed_output as z.infer<S>;
}

/** Tutor model: the default orchestrator model at low effort keeps answers fast. */
export const TUTOR_MODEL = process.env.TUTOR_MODEL ?? MODELS.orchestrator;

/** Streams a plain-text answer, calling onText for each delta. */
export async function streamAnswer(opts: {
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  onText: (t: string) => void;
  signal: AbortSignal;
}) {
  const stream = client.beta.messages.stream(
    {
      model: TUTOR_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
      messages: opts.messages,
    },
    { signal: opts.signal },
  );
  stream.on("text", opts.onText);
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new ModelRefusal(msg.stop_details?.explanation ?? "refused");
  return msg;
}

/**
 * Research step with the web search server tool. Returns dated notes with source URLs that
 * the structured lesson call then builds on (citations and structured output can't be
 * combined in one call, so research and writing are separate).
 */
export async function research(question: string, system: string): Promise<string> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
  for (let turn = 0; turn < 4; turn++) {
    const stream = client.beta.messages.stream({
      model: MODELS.orchestrator,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system,
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 6 }],
      messages,
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content });
      continue;
    }
    if (msg.stop_reason === "refusal") throw new ModelRefusal(msg.stop_details?.explanation ?? "refused");
    return msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  }
  return "";
}
