"""All configuration comes from environment variables (prefix TUTOR_ except provider keys, which keep the names
their SDKs read: OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, DEEPSEEK_API_KEY, OPENROUTER_API_KEY).

Model ids are configuration, not code: providers rename models often, and the admin dashboard can override each
task's model at runtime (stored in the database, see models.ModelSetting)."""
from __future__ import annotations

import os
from functools import lru_cache
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Task -> default LiteLLM model id. "anthropic/..." models are called through the official Anthropic SDK so prompt
# caching and adaptive thinking work natively; everything else goes through LiteLLM.
DEFAULT_MODELS = {
    "course": "gemini/gemini-3.8-flash",            # transcript -> project-first course + in-depth lessons
    "tutor": "gemini/gemini-3.8-flash",             # live Socratic tutor (answers questions)
    "visual": "gemini/gemini-3.8-flash",            # 2D canvas actions + 3D scenes (streamed JSON)
    "vision": "gemini/gemini-3.5-flash-lite",       # screenshot -> normalized boxes
    "tts": "gemini/gemini-3.8-flash-tts",           # narration
    "stt": "gemini/gemini-3.5-flash-lite",          # push-to-talk questions (audio in, transcript out)
    "embed": "gemini/gemini-embedding-2",           # 1536-d embeddings (cache + RAG); changing it means re-indexing
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TUTOR_", env_file=".env", extra="ignore")

    env: str = "development"
    # Serverless hosting (Vercel sets VERCEL=1): no persistent disk, no work after a response, fresh instances.
    serverless: bool = Field(default_factory=lambda: bool(os.environ.get("VERCEL")))
    # Falls back to the host's DATABASE_URL, then DATABASE_URL_UNPOOLED / POSTGRES_URL (e.g. Neon on Vercel).
    # DATABASE_URL wins: it is the one a person sets on purpose; the others may come from an integration that
    # was connected to the project for something else.
    database_url: str = ""
    db_null_pool: bool = False  # true for tests/serverless: no pooled connections shared across event loops
    redis_url: str = ""  # empty: in-process rate limiter (single API process only)
    jwt_secret: str = "dev-only-jwt-secret-change-me-at-least-32-chars"
    jwt_ttl_minutes: int = 12 * 60
    # Fernet key (base64, 32 bytes) for provider API keys stored in the database. Generate with:
    # python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    secrets_key: str = ""
    cors_origins: list[str] = ["app://.", "http://localhost:5173"]

    models: dict[str, str] = Field(default_factory=lambda: dict(DEFAULT_MODELS))
    # USD per 1M tokens {model: {"input": x, "output": y, "cached_input": z}} for models LiteLLM has no price for.
    # Unknown prices are recorded as cost=None ("unpriced"), never guessed.
    price_overrides: dict[str, dict[str, float]] = Field(default_factory=dict)

    cache_similarity: float = 0.92
    # Students may only ask about unlocked topics: a question must be closer to an unlocked topic than to any
    # locked one, and at least this similar to it.
    topic_gate_min_similarity: float = 0.25
    embedding_dims: int = 1536
    rag_top_k: int = 6
    tutor_effort: str = "low"  # reasoning effort for live answers (tutor, overlay, screen): latency first
    tts_voice: str = ""  # empty: the provider's default voice (Gemini "Kore", OpenAI "alloy")

    # Cloudflare R2 (S3-compatible). Empty account id => MP3s are stored locally under media_dir (development).
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = "tutor-audio"
    r2_public_base_url: str = ""  # e.g. https://audio.example.com
    media_dir: str = "media"
    # Empty: narration links are server-relative (/media/...) and the app resolves them against the server it is
    # connected to, so they survive a changing address (Cloudflare quick tunnel, new domain). Set only to serve
    # local media from a different host.
    public_base_url: str = ""

    rate_limit_per_minute: int = 60
    login_limit_per_minute: int = 10  # password guesses per account
    login_ip_limit_per_minute: int = 300  # all logins from one IP (a school behind one router)
    ws_max_message_bytes: int = 4 * 1024 * 1024  # screenshots are resized to 1280px WebP on the client

    bootstrap_admin_email: str = "admin@example.com"
    bootstrap_admin_password: str = "change-me-now-please"

    @model_validator(mode="after")
    def _database(self) -> "Settings":
        if not self.database_url:
            host_url = next((os.environ[k] for k in ("DATABASE_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL")
                             if os.environ.get(k)), "")
            self.database_url = asyncpg_url(host_url) if host_url else "postgresql+asyncpg://postgres:postgres@localhost:5432/tutor"
        if self.serverless:
            self.db_null_pool = True  # every instance may be frozen or dropped: never hold pooled connections
        return self

    @field_validator("models")
    @classmethod
    def _merge_models(cls, v: dict[str, str]) -> dict[str, str]:
        """A partial TUTOR_MODELS overrides only the tasks it names."""
        unknown = set(v) - set(DEFAULT_MODELS)
        if unknown:
            raise ValueError(f"Unknown model tasks: {sorted(unknown)}; known: {sorted(DEFAULT_MODELS)}")
        return {**DEFAULT_MODELS, **v}


def asyncpg_url(url: str) -> str:
    """postgres://…?sslmode=require (Neon, Supabase, Heroku style) -> postgresql+asyncpg://…?ssl=require."""
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query))
    mode = query.pop("sslmode", "")
    query.pop("channel_binding", None)  # libpq-only option
    if mode and mode != "disable":
        query["ssl"] = "require"
    return urlunsplit(("postgresql+asyncpg", parts.netloc, parts.path, urlencode(query), parts.fragment))


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.env == "production":
        weak = [n for n in ("jwt_secret", "bootstrap_admin_password")
                if getattr(s, n) == Settings.model_fields[n].default]
        if weak or len(s.jwt_secret) < 32:
            raise RuntimeError("Refusing to start in production with default secrets: " + ", ".join(weak or ["jwt_secret"]))
        if not s.secrets_key:
            raise RuntimeError("Set TUTOR_SECRETS_KEY in production: it encrypts the AI provider keys saved in the admin panel")
    if s.secrets_key:
        from cryptography.fernet import Fernet
        try:
            Fernet(s.secrets_key.encode())
        except ValueError:
            raise RuntimeError("TUTOR_SECRETS_KEY is not a valid key; generate one with: python -c \"from cryptography.fernet "
                               "import Fernet; print(Fernet.generate_key().decode())\"") from None
    return s
