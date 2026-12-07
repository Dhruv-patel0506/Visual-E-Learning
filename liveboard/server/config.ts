// All configuration comes from environment variables (see .env.example). Secrets never leave the server.
const env = process.env;
const int = (k: string, d: number, lo = 0, hi = Number.MAX_SAFE_INTEGER) => {
  const n = Number(env[k]);
  return Number.isFinite(n) && env[k] !== "" && env[k] !== undefined ? Math.min(hi, Math.max(lo, Math.trunc(n))) : d;
};
const list = (k: string, d: string) => (env[k] ?? d).split(",").map((s) => s.trim()).filter(Boolean);

export interface ProviderConfig {
  name: string;
  kind: "gemini" | "openai" | "anthropic";
  apiKey: string;
  model: string;
  baseUrl: string;
  dailyLimit: number;        // our own budget (stay well under the provider's free quota)
  extraHeaders?: Record<string, string>;
  jsonMode: boolean;         // ask the provider for a JSON object response
  official?: boolean;        // api.openai.com: GPT-5/6 take max_completion_tokens and reasoning_effort, no temperature
}

/** Keys and models an admin may set from the admin page (stored encrypted, see admin.ts); they override the env. */
export const KEY_GROUPS = {
  teaching: ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "GEMINI_API_KEY", "GEMINI_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL",
    "GROQ_API_KEY", "OPENROUTER_API_KEY", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"],
  voice: ["VOICE_PROVIDER", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "ELEVENLABS_MODEL", "GOOGLE_TTS_API_KEY", "GOOGLE_TTS_VOICE"],
  video: ["VIDEO_PROVIDER", "HIGGSFIELD_API_KEY", "HIGGSFIELD_API_SECRET", "HIGGSFIELD_VIDEO_PATH", "VEO_MODEL"],
} as const;
export const ADMIN_SETTABLE = Object.values(KEY_GROUPS).flat();
export const isSecret = (k: string) => /KEY|TOKEN|SECRET/.test(k);

export function providers(overrides: Record<string, string> = {}): ProviderConfig[] {
  const env: Record<string, string | undefined> = { ...process.env, ...overrides };
  const all: Record<string, ProviderConfig> = {
    // GEMINI_API=openai uses Gemini's OpenAI-compatible endpoint (key sent as "Authorization: Bearer"), e.g. when the
    // key is injected by a proxy that only fills that header.
    gemini: { name: "gemini", kind: env.GEMINI_API === "openai" ? "openai" : "gemini", apiKey: env.GEMINI_API_KEY ?? "", model: env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      baseUrl: env.GEMINI_BASE_URL || `https://generativelanguage.googleapis.com/v1beta${env.GEMINI_API === "openai" ? "/openai" : ""}`,
      dailyLimit: int("GEMINI_DAILY_LIMIT", 400), jsonMode: true },
    anthropic: { name: "anthropic", kind: "anthropic", apiKey: env.ANTHROPIC_API_KEY ?? "", model: env.ANTHROPIC_MODEL || "claude-haiku-5-5",
      baseUrl: "", dailyLimit: int("ANTHROPIC_DAILY_LIMIT", 300), jsonMode: true },
    openai: { name: "openai", kind: "openai", apiKey: env.OPENAI_API_KEY ?? "", model: env.OPENAI_MODEL || "gpt-6-sol",
      baseUrl: "https://api.openai.com/v1", dailyLimit: int("OPENAI_DAILY_LIMIT", 300), jsonMode: true, official: true },
    groq: { name: "groq", kind: "openai", apiKey: env.GROQ_API_KEY ?? "", model: env.GROQ_MODEL || "llama-3.3-70b-versatile",
      baseUrl: "https://api.groq.com/openai/v1", dailyLimit: int("GROQ_DAILY_LIMIT", 800), jsonMode: true },
    openrouter: { name: "openrouter", kind: "openai", apiKey: env.OPENROUTER_API_KEY ?? "", model: env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free",
      baseUrl: "https://openrouter.ai/api/v1", dailyLimit: int("OPENROUTER_DAILY_LIMIT", 45), jsonMode: true,
      extraHeaders: { "X-Title": "LiveBoard" } },
    cloudflare: { name: "cloudflare", kind: "openai", apiKey: env.CLOUDFLARE_API_TOKEN ?? "", model: env.CLOUDFLARE_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      baseUrl: `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID ?? "missing"}/ai/v1`,
      dailyLimit: int("CLOUDFLARE_DAILY_LIMIT", 150), jsonMode: false },
  };
  // When one Gemini model is overloaded (HTTP 503) the same key often still works on another model: each fallback is its
  // own provider "gemini:<model>", with its own cooldown, tried right after the main one.
  // They share the key, so they share its daily budget, and turning "gemini" off turns them off too.
  const off = new Set(list("AI_DISABLED", "")), backups = list("GEMINI_FALLBACK_MODELS", "gemini-3.5-flash").filter((m) => m !== all.gemini.model);
  const share = Math.max(1, Math.floor(all.gemini.dailyLimit / (backups.length + 1)));
  if (backups.length) all.gemini.dailyLimit = share;
  const geminiBackups = off.has("gemini") ? [] : backups.map((m) => ({ ...all.gemini, name: `gemini:${m}`, model: m, dailyLimit: share }));
  return list("AI_PROVIDERS", "gemini,anthropic,openai,groq,openrouter,cloudflare").filter((n) => all[n])
    .flatMap((n) => (n === "gemini" ? [all.gemini, ...geminiBackups] : [all[n]]));
}

export const config = {
  port: int("PORT", 8080, 1, 65535),
  host: env.HOST || "0.0.0.0",
  allowedOrigins: list("ALLOWED_ORIGINS", ""),     // empty: same-origin only (frontend served by this server)
  dataDir: env.DATA_DIR || "data",
  databaseUrl: env.DATABASE_URL || "",             // PostgreSQL: enables institutions, seats and usage metering
  seatsLiveMax: int("SEAT_MAX_LIVE_SESSIONS", 2, 1, 50), // live lessons one seat may run at once (stops seat sharing)
  sandboxConcurrency: int("SANDBOX_CONCURRENCY", 4, 1, 64), // SQL lab processes running at once (about one per CPU)
  adminToken: env.ADMIN_TOKEN || "",               // enables /api/admin/* (provider health, enable/disable)
  keysSecret: env.KEYS_SECRET ?? "",               // encrypts keys entered on the admin page (32+ characters); unset = env keys only
  disabledProviders: new Set(list("AI_DISABLED", "")),
  aiTimeoutMs: int("AI_TIMEOUT_MS", 20000, 2000, 120000),
  aiMinIntervalSec: int("AI_MIN_INTERVAL_SEC", 15, 0, 600),   // per session: at most one automatic AI call per N seconds
  aiMaxCallsPerSession: int("AI_MAX_CALLS_PER_SESSION", 120, 0, 2000),
  lessonsPerSession: int("AI_LESSONS_PER_SESSION", 10, 0, 100),
  overlaysPerSession: int("AI_OVERLAYS_PER_SESSION", 60, 0, 500),   // AI 3D overlays (cached repeats are free)
  scenesPerSession: int("AI_SCENES_PER_SESSION", 300, 0, 2000),     // Live Explainer scenes + 3D models (a 4-hour course is ~96; saved repeats are free)
  voiceCharsPerSession: int("VOICE_CHARS_PER_SESSION", 60_000, 0, 2_000_000), // studio-voice characters per lesson (~1 hour of talk); repeats are free
  clipsPerSession: int("CLIPS_PER_SESSION", 10, 0, 200),        // new cinematic clips per lesson (each costs video seconds; saved clips are free)
  buddyPerSession: int("AI_BUDDY_PER_SESSION", 600, 0, 5000),     // desktop buddy questions per lesson, whole class (one question can take 2-3 calls)
  aiMaxOutputTokens: int("AI_MAX_OUTPUT_TOKENS", 2500, 256, 8192),
  stt: { provider: env.STT_PROVIDER || (env.GROQ_API_KEY ? "groq" : "none"), apiKey: env.GROQ_API_KEY ?? "",
    model: env.GROQ_STT_MODEL || "whisper-large-v3-turbo", dailyLimit: int("STT_DAILY_LIMIT", 1800) },
  sessionMaxMinutes: int("SESSION_MAX_MINUTES", 240, 5, 300),
  maxActiveSessions: int("MAX_ACTIVE_SESSIONS", 25, 1, 1000),
  maxClientsPerSession: int("MAX_CLIENTS_PER_SESSION", 200, 2, 5000),
  logTranscripts: env.LOG_TRANSCRIPTS === "true",  // off by default: lesson speech is never written to logs
};
export type Config = typeof config;
