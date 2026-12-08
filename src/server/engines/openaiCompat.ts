import { z } from "zod";

/**
 * One adapter for every OpenAI-compatible Chat Completions provider (GPT Sol, Alibaba Model
 * Studio / Qwen, gateways). Plain fetch: we only need "messages in, JSON out", and every
 * response is re-validated with zod by the caller.
 */
export interface CompatProvider {
  id: string;
  label: string;
  key: string;
  base: string;
  model: string;
  /** "json_schema": provider enforces the schema. "json_object": JSON mode + schema in the prompt. */
  mode: "json_schema" | "json_object";
  extra?: Record<string, unknown>;
}

export class EngineError extends Error {}

export async function compatJSON(p: CompatProvider, opts: {
  system: string;
  text: string;
  schema: z.ZodType;
  name: string;
  imageJpegBase64?: string;
  signal?: AbortSignal;
}): Promise<unknown> {
  if (!p.key) throw new EngineError(`${p.label}: API key is not set`);
  const schemaJson = z.toJSONSchema(opts.schema);
  const system =
    p.mode === "json_object"
      ? `${opts.system}\n\nReply with one JSON object only, matching this JSON Schema exactly:\n${JSON.stringify(schemaJson)}`
      : opts.system;
  const user = opts.imageJpegBase64
    ? [{ type: "text", text: opts.text }, { type: "image_url", image_url: { url: `data:image/jpeg;base64,${opts.imageJpegBase64}` } }]
    : opts.text;
  const r = await fetch(`${p.base.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${p.key}` },
    body: JSON.stringify({
      model: p.model,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      response_format:
        p.mode === "json_schema"
          ? { type: "json_schema", json_schema: { name: opts.name, schema: schemaJson, strict: false } }
          : { type: "json_object" },
      ...p.extra,
    }),
    signal: opts.signal,
  });
  // Never echo the provider body to the browser; it can contain account details.
  if (!r.ok) throw new EngineError(r.status === 401 || r.status === 403 ? `${p.label}: API key rejected` : `${p.label}: HTTP ${r.status}`);
  const j = (await r.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null } }[] };
  const msg = j.choices?.[0]?.message;
  if (msg?.refusal) throw new EngineError(`${p.label} declined: ${msg.refusal.slice(0, 200)}`);
  if (!msg?.content) throw new EngineError(`${p.label}: no content`);
  return JSON.parse(stripFence(msg.content));
}

/** Some JSON-mode models still wrap output in ```json fences. */
export const stripFence = (s: string) => s.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
