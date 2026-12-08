import { z } from "zod";
import { EngineError, compatJSON, stripFence, type CompatProvider } from "./openaiCompat.js";

/**
 * Google Gemini (AI Studio / Gemini API) — native generateContent REST call.
 *   GEMINI_API_KEY   required
 *   GEMINI_MODEL     default gemini-3.1-flash-lite — set to the exact id on your account
 *   GEMINI_BASE_URL  default https://generativelanguage.googleapis.com/v1beta
 *
 * Caching: the system instruction (the live-overlay-compiler skill = the primitive library)
 * is byte-identical on every call and comes first, so Gemini's implicit prefix caching can
 * reuse it; only the small per-request context is new.
 */
export const GEMINI = {
  key: process.env.GEMINI_API_KEY ?? "",
  model: process.env.GEMINI_MODEL ?? "gemini-3.1-flash-lite",
  base: (process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, ""),
};
export const geminiConfigured = () => GEMINI.key.length > 0;

/**
 * GEMINI_API_STYLE=openai uses Gemini's OpenAI-compatible endpoint ({base}/openai/chat/completions,
 * key sent as Authorization: Bearer). Use it when the key is injected by a proxy or gateway that
 * only sets Authorization. Default "native" uses generateContent with x-goog-api-key.
 */
const style = process.env.GEMINI_API_STYLE === "openai" ? "openai" : "native";
/** GEMINI_REASONING=none|low|medium|high (OpenAI-compatible reasoning_effort). Lower = faster. */
const reasoning = process.env.GEMINI_REASONING;
const COMPAT: CompatProvider = {
  id: "gemini", label: "Gemini", key: GEMINI.key, base: `${GEMINI.base}/openai`, model: GEMINI.model, mode: "json_schema",
  extra: reasoning ? { reasoning_effort: reasoning } : undefined,
};
export const geminiLabel = () => `Gemini · ${GEMINI.model}`;

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

export async function geminiJSON(opts: {
  /** Override GEMINI_MODEL / GEMINI_REASONING for this call (e.g. the lesson-3D route). */
  model?: string;
  reasoning?: string;
  system: string;
  text: string;
  schema: z.ZodType;
  imageJpegBase64?: string;
  signal?: AbortSignal;
}): Promise<unknown> {
  if (!geminiConfigured()) throw new EngineError("Gemini: GEMINI_API_KEY is not set");
  if (style === "openai") {
    const p = { ...COMPAT, model: opts.model ?? COMPAT.model, extra: (opts.reasoning ?? reasoning) ? { reasoning_effort: opts.reasoning ?? reasoning } : undefined };
    return compatJSON(p, { system: opts.system, text: opts.text, schema: opts.schema, name: "output", imageJpegBase64: opts.imageJpegBase64, signal: opts.signal });
  }
  const parts: Record<string, unknown>[] = [];
  if (opts.imageJpegBase64) parts.push({ inline_data: { mime_type: "image/jpeg", data: opts.imageJpegBase64 } });
  parts.push({ text: opts.text });
  const schema = z.toJSONSchema(opts.schema);

  const call = async (withSchemaField: boolean) =>
    fetch(`${GEMINI.base}/models/${encodeURIComponent(opts.model ?? GEMINI.model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": GEMINI.key },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: withSchemaField ? opts.system : `${opts.system}\n\nReply with one JSON object matching this JSON Schema:\n${JSON.stringify(schema)}` }],
        },
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", ...(withSchemaField ? { responseJsonSchema: schema } : {}) },
      }),
      signal: opts.signal,
    });

  let r = await call(true);
  // Older API versions/models reject responseJsonSchema: retry once with the schema in the prompt.
  if (r.status === 400) r = await call(false);
  if (!r.ok) throw new EngineError(r.status === 401 || r.status === 403 ? "Gemini: API key rejected" : `Gemini: HTTP ${r.status}`);
  const j = (await r.json()) as GeminiResponse;
  if (j.promptFeedback?.blockReason) throw new EngineError(`Gemini blocked the request: ${j.promptFeedback.blockReason}`);
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!text) throw new EngineError(`Gemini: no content (${j.candidates?.[0]?.finishReason ?? "unknown"})`);
  return JSON.parse(stripFence(text));
}

/**
 * Streams a tutor answer from Gemini (OpenAI-compatible endpoint, SSE). The key goes as
 * Authorization: Bearer, which that endpoint accepts. GEMINI_TUTOR_MODEL defaults to GEMINI_MODEL.
 */
export async function geminiStream(opts: {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  onText: (t: string) => void;
  signal: AbortSignal;
}) {
  if (!geminiConfigured()) throw new EngineError("Gemini: GEMINI_API_KEY is not set");
  const r = await fetch(`${GEMINI.base}/openai/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${GEMINI.key}` },
    body: JSON.stringify({
      model: process.env.GEMINI_TUTOR_MODEL ?? GEMINI.model,
      stream: true,
      messages: [{ role: "system", content: opts.system }, ...opts.messages],
    }),
    signal: opts.signal,
  });
  if (!r.ok || !r.body) throw new EngineError(r.status === 401 || r.status === 403 ? "Gemini: API key rejected" : r.status === 429 ? "Gemini: rate limited (free tier), try again in a minute" : `Gemini: HTTP ${r.status}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const t = (JSON.parse(data) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta?.content;
        if (t) opts.onText(t);
      } catch { /* partial keep-alive line */ }
    }
  }
}
