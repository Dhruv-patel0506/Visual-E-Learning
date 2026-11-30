"""ORM models. Every tenant-owned row carries institute_id; every query filters by it."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    Boolean, Computed, DateTime, Float, ForeignKey, Index, Integer, LargeBinary, String, Text, UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR, UUID
from sqlalchemy.orm import Mapped, mapped_column

from .config import get_settings
from .database import Base

DIMS = get_settings().embedding_dims


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _id() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


class Institute(Base):
    __tablename__ = "institutes"
    id: Mapped[uuid.UUID] = _id()
    name: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    monthly_budget_usd: Mapped[float] = mapped_column(Float, default=50.0)  # hard stop for paid model calls
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata")  # budget month starts here
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutes.id"), index=True, nullable=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(20))  # admin (platform) | teacher | student
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Course(Base):
    __tablename__ = "courses"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    title: Mapped[str] = mapped_column(String(300))
    subject_domain: Mapped[str] = mapped_column(String(120), default="")
    learning_phase: Mapped[str] = mapped_column(String(30), default="FOUNDATION")
    ingredients: Mapped[dict] = mapped_column(JSONB, default=dict)  # teacher's workbench mix
    syllabus: Mapped[dict] = mapped_column(JSONB, default=dict)     # generated CourseOutline
    status: Mapped[str] = mapped_column(String(20), default="draft")  # draft | generating | ready | failed
    error: Mapped[str] = mapped_column(Text, default="")
    build_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # One builder at a time: whoever holds the lease works on the build; it is renewed at every checkpoint, so a
    # crashed or frozen builder (restart, serverless timeout) lets the next poll resume the build.
    build_lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    syllabus_sources: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # transcripts the current outline was built from
    today_topic_ids: Mapped[list] = mapped_column(JSONB, default=list)  # the teacher's focus for today's class
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Module(Base):
    __tablename__ = "modules"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(300))
    learning_phase: Mapped[str] = mapped_column(String(30))
    brief: Mapped[dict] = mapped_column(JSONB, default=dict)  # ModuleOutline (project, deliverables, case studies)
    visual_cache_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("visual_cache.id"), nullable=True)
    pinned_visual_ids: Mapped[list] = mapped_column(JSONB, default=list)  # teacher-pinned cache entries


class CourseTranscript(Base):
    """Every lecture uploaded to a course (already anonymised). The course is always built from all of them."""

    __tablename__ = "course_transcripts"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    indexed: Mapped[bool] = mapped_column(Boolean, default=False)  # chunks are in rag_knowledge_base
    notes: Mapped[list] = mapped_column(JSONB, default=list)  # LectureNotes per part, so rebuilds don't re-pay
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Topic(Base):
    """A teachable topic found in the teacher's lectures. Teachers choose which they teach (included) and which
    students may see and ask about (unlocked). Students never see or ask about anything else."""

    __tablename__ = "topics"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    module_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("modules.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(200))
    depth: Mapped[str] = mapped_column(String(20))  # in_depth | overview (how the teacher covered it)
    summary: Mapped[str] = mapped_column(Text, default="")
    included: Mapped[bool] = mapped_column(Boolean, default=True)
    unlocked: Mapped[bool] = mapped_column(Boolean, default=False)
    lesson: Mapped[dict] = mapped_column(JSONB, default=dict)  # TopicLesson
    visual_cache_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("visual_cache.id", ondelete="SET NULL"), nullable=True)
    embedding = mapped_column(Vector(DIMS))


class Enrollment(Base):
    __tablename__ = "enrollments"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    __table_args__ = (UniqueConstraint("course_id", "user_id"),)


class VisualCache(Base):
    """Layer 1: every generated explanation (voice steps + 2D strokes + 3D scene) is kept and reused."""

    __tablename__ = "visual_cache"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    # cache scope: a replay only matches questions in the same course and learning phase
    course_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("courses.id", ondelete="SET NULL"), index=True, nullable=True)
    learning_phase: Mapped[str] = mapped_column(String(30), default="")
    subject_domain: Mapped[str] = mapped_column(String(120), default="")
    concept_title: Mapped[str] = mapped_column(String(300))
    prompt_text: Mapped[str] = mapped_column(Text)
    embedding = mapped_column(Vector(DIMS))
    visual_type: Mapped[str] = mapped_column(String(10))  # 2D_CANVAS | 3D_SCENE | HYBRID
    timeline_json: Mapped[dict] = mapped_column(JSONB)
    audio_urls: Mapped[list] = mapped_column(JSONB, default=list)
    models_used: Mapped[dict] = mapped_column(JSONB, default=dict)
    hit_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    __table_args__ = (
        Index("ix_visual_cache_embedding", "embedding", postgresql_using="hnsw",
              postgresql_ops={"embedding": "vector_cosine_ops"}),
    )


class RagChunk(Base):
    """Layer 2: searchable passages from transcripts, PDFs, workbench notes and saved visual explanations."""

    __tablename__ = "rag_knowledge_base"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    course_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True, nullable=True)
    module_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("modules.id", ondelete="SET NULL"), nullable=True)
    learning_phase: Mapped[str] = mapped_column(String(30), default="")
    source_type: Mapped[str] = mapped_column(String(20))  # transcript | pdf | note | visual
    source_ref: Mapped[str] = mapped_column(String(300), default="")
    visual_cache_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("visual_cache.id", ondelete="SET NULL"), nullable=True)
    text: Mapped[str] = mapped_column(Text)
    tsv = mapped_column(TSVECTOR, Computed("to_tsvector('simple', text)", persisted=True))
    embedding = mapped_column(Vector(DIMS))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    __table_args__ = (
        Index("ix_rag_embedding", "embedding", postgresql_using="hnsw", postgresql_ops={"embedding": "vector_cosine_ops"}),
        Index("ix_rag_tsv", "tsv", postgresql_using="gin"),
    )


class StudentMemory(Base):
    """Cross-project memory: which concepts (and which saved visuals) a user has already covered."""

    __tablename__ = "student_project_memory"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    course_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("courses.id", ondelete="SET NULL"), nullable=True)
    concept: Mapped[str] = mapped_column(String(300))
    visual_cache_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("visual_cache.id", ondelete="SET NULL"), nullable=True)
    embedding = mapped_column(Vector(DIMS))
    times_seen: Mapped[int] = mapped_column(Integer, default=1)
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    __table_args__ = (UniqueConstraint("user_id", "visual_cache_id"),)


class UsageEvent(Base):
    __tablename__ = "usage_events"
    id: Mapped[uuid.UUID] = _id()
    institute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutes.id"), index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    task: Mapped[str] = mapped_column(String(20))
    model: Mapped[str] = mapped_column(String(120))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cached_input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float | None] = mapped_column(Float, nullable=True)  # None = model has no known price
    cache_hit: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class MediaBlob(Base):
    """Narration audio kept in Postgres when there is no persistent disk or R2 bucket (serverless hosting)."""

    __tablename__ = "media_blobs"
    key: Mapped[str] = mapped_column(String(120), primary_key=True)
    content_type: Mapped[str] = mapped_column(String(40))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class ModelSetting(Base):
    """Admin overrides: per task model id, on/off switch (e.g. disable 3D scenes to save cost) and, for models
    LiteLLM can't price, the price (USD per 1M tokens, or per call for audio) so budgets still count them."""

    __tablename__ = "model_settings"
    task: Mapped[str] = mapped_column(String(20), primary_key=True)
    model: Mapped[str] = mapped_column(String(120))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    price_input: Mapped[float | None] = mapped_column(Float, nullable=True)
    price_output: Mapped[float | None] = mapped_column(Float, nullable=True)
    price_cached_input: Mapped[float | None] = mapped_column(Float, nullable=True)
    price_per_call: Mapped[float | None] = mapped_column(Float, nullable=True)


class ProviderKey(Base):
    """AI provider credentials entered in the admin panel. A model id "name/model" is called through this row:
    LiteLLM provider `kind`, the decrypted key and optional `api_base` (any OpenAI-compatible endpoint works with
    kind "openai"). The key is encrypted at rest and never returned to any client, only its last 4 characters."""

    __tablename__ = "provider_keys"
    name: Mapped[str] = mapped_column(String(40), primary_key=True)
    kind: Mapped[str] = mapped_column(String(40))
    api_key_enc: Mapped[str] = mapped_column(Text, default="")
    key_hint: Mapped[str] = mapped_column(String(12), default="")
    api_base: Mapped[str] = mapped_column(String(300), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)
