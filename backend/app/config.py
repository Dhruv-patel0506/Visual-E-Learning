"""Central configuration. All values come from environment variables (see .env.example)."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="VEL_", env_file=".env", extra="ignore")

    env: str = "development"
    database_url: str = f"sqlite:///{REPO_DIR / 'storage' / 'vel.db'}"
    storage_dir: Path = REPO_DIR / "storage"
    inbox_dir: Path = REPO_DIR / "storage" / "inbox"

    # Admin panel bootstrap account (created on first start if no admin exists).
    admin_email: str = "admin@example.com"
    admin_password: str = "change-me-now"
    session_secret: str = "dev-only-session-secret-change-me"

    # LLM provider: "anthropic" (needs ANTHROPIC_API_KEY) or "offline" (deterministic baseline).
    # "auto" uses anthropic when a key is present, otherwise offline — and records which one ran.
    llm_provider: str = "auto"
    llm_model: str = "claude-opus-5-5"
    llm_effort: str = "high"

    # Research provider: "claude_web" (Claude web_search server tool), "wikipedia", "none", or "auto".
    research_provider: str = "auto"
    research_max_searches: int = 6
    # Web scraper tool: fetch + extract the pages found during research and keep them in the knowledge library.
    scraper_enabled: bool = True
    scraper_pages_per_topic: int = 3
    # Discovery when no LLM key is present: "wikipedia" or "none".
    offline_discovery: str = "wikipedia"

    # Optional cheaper model for the high-volume refine/translate/categorize stages (defaults to llm_model).
    llm_model_bulk: str = ""
    # Render the HTML preview stage. The JSON package is always produced (frontends embed it later).
    render_preview: bool = True

    # ASR for audio/video input: "faster_whisper" (local, optional install) or "none".
    asr_provider: str = "faster_whisper"
    asr_model: str = "small"

    display_timezone: str = "Asia/Kolkata"  # admin panel times

    # Payments: "razorpay" (India), "dev" (simulated, refused in production) or "" (off)
    payment_provider: str = ""
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""
    worker_poll_seconds: float = 2.0
    max_upload_mb: int = 1024

    # Premium (pay-as-you-go) features: built and enabled for demos, not advertised as paid yet.
    feature_youtube_research: bool = False
    feature_favourite_youtuber: bool = False
    youtube_api_key: str = ""  # YouTube Data API v3 key (Google Cloud console)
    youtube_videos_per_topic: int = 2


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.env == "production":
        weak = [n for n in ("admin_password", "session_secret") if getattr(s, n) == Settings.model_fields[n].default]
        if weak or len(s.session_secret) < 32:
            raise RuntimeError(f"Refusing to start in production with default/weak settings: "
                               f"{', '.join('VEL_' + n.upper() for n in weak) or 'VEL_SESSION_SECRET (min 32 chars)'}")
    s.storage_dir.mkdir(parents=True, exist_ok=True)
    s.inbox_dir.mkdir(parents=True, exist_ok=True)
    return s
