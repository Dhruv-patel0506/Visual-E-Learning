"""All configuration comes from environment variables (prefix TUTOR_ except provider keys, which keep the names
their SDKs read: OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, DEEPSEEK_API_KEY, OPENROUTER_API_KEY).

Model ids are configuration, not code: providers rename models often, and the admin dashboard can override each
task's model at runtime (stored in the database, see models.ModelSetting)."""
from __future__ import annotations

from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Task -> default LiteLLM model id. "anthropic/..." models are called through the official Anthropic SDK so prompt
# caching and adaptive thinking work natively; everything else goes through LiteLLM.
DEFAULT_MODELS = {
    "course": "deepseek/deepseek-v4.1-flash",       # transcript -> project-first course
    "tutor": "anthropic/claude-haiku-5-5",          # live Socratic tutor (prompt-cached)
    "visual": "openai/gpt-6.1-sol",                 # 2D canvas actions + 3D scenes (streamed JSON)
    "vision": "gemini/gemini-3.5-flash-lite",       # screenshot -> normalized boxes
    "tts": "openai/gpt-4o-mini-tts",                # narration MP3
    "stt": "openai/gpt-4o-mini-transcribe",         # push-to-talk questions
    "embed": "openai/text-embedding-3-small",       # 1536-d embeddings for cache + RAG
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TUTOR_", env_file=".env", extra="ignore")

    env: str = "development"
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/tutor"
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
    tutor_effort: str = "low"  # Claude effort for the live tutor (latency first)
    tts_voice: str = "alloy"

    # Cloudflare R2 (S3-compatible). Empty account id => MP3s are stored locally under media_dir (development).
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = "tutor-audio"
    r2_public_base_url: str = ""  # e.g. https://audio.example.com
    media_dir: str = "media"
    public_base_url: str = "http://localhost:8000"

    rate_limit_per_minute: int = 60
    login_limit_per_minute: int = 10  # password guesses per account
    login_ip_limit_per_minute: int = 300  # all logins from one IP (a school behind one router)
    ws_max_message_bytes: int = 4 * 1024 * 1024  # screenshots are resized to 1280px WebP on the client

    bootstrap_admin_email: str = "admin@example.com"
    bootstrap_admin_password: str = "change-me-now-please"

    @field_validator("models")
    @classmethod
    def _merge_models(cls, v: dict[str, str]) -> dict[str, str]:
        """A partial TUTOR_MODELS overrides only the tasks it names."""
        unknown = set(v) - set(DEFAULT_MODELS)
        if unknown:
            raise ValueError(f"Unknown model tasks: {sorted(unknown)}; known: {sorted(DEFAULT_MODELS)}")
        return {**DEFAULT_MODELS, **v}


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
