import type { CompatProvider } from "./openaiCompat.js";

/**
 * GPT Sol (Ultrafast) — OpenAI-compatible.
 *   SOL_API_KEY, SOL_BASE_URL (default https://api.openai.com/v1), SOL_MODEL (default gpt-6.2-sol),
 *   SOL_SERVICE_TIER (optional; sent as service_tier, e.g. the Ultrafast tier name you were given)
 */
const tier = process.env.SOL_SERVICE_TIER ?? "";
export const SOL: CompatProvider = {
  id: "sol",
  label: `GPT Sol · ${process.env.SOL_MODEL ?? "gpt-6.2-sol"}${tier ? ` (${tier})` : ""}`,
  key: process.env.SOL_API_KEY ?? "",
  base: process.env.SOL_BASE_URL ?? "https://api.openai.com/v1",
  model: process.env.SOL_MODEL ?? "gpt-6.2-sol",
  mode: "json_schema",
  extra: tier ? { service_tier: tier } : undefined,
};

/**
 * Qwen3 Coder Flash — Alibaba Cloud Model Studio, OpenAI-compatible mode.
 *   QWEN_API_KEY (DashScope key; keys are region-specific)
 *   QWEN_BASE_URL (default Singapore: https://dashscope-intl.aliyuncs.com/compatible-mode/v1)
 *   QWEN_MODEL (default qwen3-coder-flash)
 * Model Studio documents JSON mode (json_object) for Qwen3-Coder, so the schema goes in the prompt
 * and the output is validated by zod afterwards.
 */
export const QWEN: CompatProvider = {
  id: "qwen",
  label: `Qwen · ${process.env.QWEN_MODEL ?? "qwen3-coder-flash"}`,
  key: process.env.QWEN_API_KEY ?? "",
  base: process.env.QWEN_BASE_URL ?? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  model: process.env.QWEN_MODEL ?? "qwen3-coder-flash",
  mode: "json_object",
};
