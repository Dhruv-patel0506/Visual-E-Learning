"""Tests run against a real PostgreSQL + pgvector (TUTOR_TEST_DATABASE_URL). Paid model calls are replaced by
FakeRouter (deterministic embeddings and canned structured outputs); everything else is the production code."""
from __future__ import annotations

import asyncio
import hashlib
import math
import os
import re
import sys
import tempfile
from pathlib import Path

os.environ["TUTOR_DATABASE_URL"] = os.environ.get(
    "TUTOR_TEST_DATABASE_URL", "postgresql+asyncpg://postgres@127.0.0.1:55432/tutor_test")
os.environ["TUTOR_DB_NULL_POOL"] = "true"
os.environ["TUTOR_MEDIA_DIR"] = tempfile.mkdtemp(prefix="tutor-media-")
os.environ["TUTOR_RATE_LIMIT_PER_MINUTE"] = "10000"
os.environ["TUTOR_LOGIN_LIMIT_PER_MINUTE"] = "10000"
os.environ["TUTOR_LOGIN_IP_LIMIT_PER_MINUTE"] = "10000"
os.environ["TUTOR_BOOTSTRAP_ADMIN_EMAIL"] = "owner@test.dev"
os.environ["TUTOR_BOOTSTRAP_ADMIN_PASSWORD"] = "owner-password-123"
for k in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY", "OPENROUTER_API_KEY"):
    os.environ.pop(k, None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.config import DEFAULT_MODELS, get_settings  # noqa: E402
from app.database import engine  # noqa: E402
from app.schemas import (  # noqa: E402
    CourseOutline, ScreenLocate, TimelineStep, TopicLesson, TutorPlan, VisualTimeline,
)
from app.services.model_router import ModelError, TaskDisabled, Usage  # noqa: E402

TOPICS = {  # module -> topics the fake lectures "taught"
    "Keyword research": [
        ("Search volume and keyword difficulty", "in_depth",
         "how search volume and keyword difficulty decide which keywords to target"),
        ("Long tail keywords", "in_depth", "long tail keywords with low competition for small shops")],
    "Ship an audit": [
        ("Technical site audit", "in_depth", "crawl errors broken links and sitemap problems in a technical audit"),
        ("Blockchain marketing", "overview", "blockchain marketing trends were mentioned briefly")],
}

DIMS = get_settings().embedding_dims


def fake_embedding(text_: str) -> list[float]:
    """Bag-of-words hashing: texts sharing most words get cosine ~1, unrelated texts ~0."""
    v = [0.0] * DIMS
    for w in re.findall(r"[a-z0-9]+", text_.lower()):
        h = int(hashlib.md5(w.encode()).hexdigest(), 16)
        v[h % DIMS] += 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


def _topics(module: str) -> list[dict]:
    return [{"title": t, "depth": d, "summary": s} for t, d, s in TOPICS[module]]


class FakeRouter:
    """Drop-in for services.model_router.Router with no network and fixed prices."""

    def __init__(self) -> None:
        self.disabled: set[str] = set()
        self.fail_visual = False  # raise half-way through the visual stream
        self.held_during_calls: list[int] = []  # DB connections held open in a transaction during model calls
        self.calls: list[str] = []
        self.overrides: dict = {}
        self._loaded_at = 0.0

    async def refresh(self, db, max_age_s: float = 30) -> None:
        return None

    def model_for(self, task: str) -> str:
        if task in self.disabled:
            raise TaskDisabled(task)
        return DEFAULT_MODELS[task]

    def enabled(self, task: str) -> bool:
        return task not in self.disabled

    def target(self, model: str):
        return model, {}

    def has_key(self, model: str) -> bool:
        return False

    async def embed(self, texts):
        self.calls.append("embed")
        return [fake_embedding(t) for t in texts], Usage("embed", DEFAULT_MODELS["embed"], 10, 0, 0, cost_usd=0.00001)

    async def _held(self) -> None:
        async with engine.connect() as conn:
            n = (await conn.execute(text(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                "AND state = 'idle in transaction'"))).scalar()
        self.held_during_calls.append(n)

    async def structured(self, task, schema, messages, *, system=None, max_tokens=8000):
        self.model_for(task)
        self.calls.append(task)
        await self._held()
        content = messages[-1]["content"]
        if schema is TutorPlan:
            q = content.split("\n", 1)[0].removeprefix("Learner's question: ")
            recall = re.search(r"^- ([0-9a-f-]{36}): ", content, re.M) if "RECALL" in q else None
            obj = TutorPlan(concept_title=q[:80], subject_domain="Computer Science", visual_type="HYBRID",
                            steps=[{"narration": f"Step one about {q[:40]}.", "visual_intent": "arrow"},
                                   {"narration": "Step two shows the structure.", "visual_intent": "3d box"}],
                            socratic_question="What changes if n doubles?",
                            recalls_visual_id=recall.group(1) if recall else "")
        elif schema is ScreenLocate:
            obj = ScreenLocate(summary="A Python error on line 3", targets=[
                {"label": "error", "box": [100, 200, 300, 600], "action": "circle"}])
        elif schema is CourseOutline:
            obj = CourseOutline(title="SEO for small businesses", subject_domain="Digital Marketing", audience="beginners",
                                market_context="Search drives most local purchases", capstone="Audit a real site",
                                modules=[{"title": "Keyword research", "learning_phase": "FOUNDATION",
                                          "outcome": "Pick keywords", "project": "Keyword map for a bakery",
                                          "deliverables": ["sheet"], "concepts": ["search volume"],
                                          "visual_brief": "funnel from search to purchase",
                                          "topics": _topics("Keyword research")},
                                         {"title": "Ship an audit", "learning_phase": "MARKET_CAPSTONE",
                                          "outcome": "Audit", "project": "Audit a client site",
                                          "deliverables": ["report"], "concepts": ["on-page SEO"],
                                          "visual_brief": "3D site architecture", "topics": _topics("Ship an audit")}])
        elif schema is TopicLesson:
            topic = re.search(r"^Topic: (.*)$", content, re.M).group(1)
            obj = TopicLesson(objectives=[f"Use {topic}"], sections=[
                {"heading": "Idea", "explanation": f"{topic} in depth.", "worked_example": "Step 1, step 2."},
                {"heading": "Practice", "explanation": "Apply it.", "common_mistakes": ["Skipping data"]}],
                teaching_steps=["Ask", "Show", "Try"], practice=[{"question": "Q1", "answer": "A1"},
                                                               {"question": "Q2", "answer": "A2"}],
                visual_brief=f"diagram of {topic}")
        else:  # LectureNotes
            obj = schema(topics=["keywords"], key_points=["volume vs competition"], language="hi")
        return obj, Usage(task, DEFAULT_MODELS[task], 1000, 800, 200, cost_usd=0.002)

    async def stream_structured(self, task, schema, messages, *, system=None, max_tokens=12000, on_abort=None):
        self.model_for(task)
        self.calls.append(task)
        await self._held()
        if self.fail_visual:
            if on_abort:
                await on_abort(Usage(task, DEFAULT_MODELS[task], 1500, 0, 100, cost_usd=0.004, estimated=True))
            raise ModelError("visual stream broke")
        plan = TutorPlan.model_validate_json(messages[-1]["content"].split("\n", 1)[1])
        steps = []
        for i, s in enumerate(plan.steps):
            steps.append(TimelineStep(index=i, narration=s.narration, canvas_actions=[
                {"type": "draw_arrow", "id": f"a{i}", "start": [100, 100], "end": [500, 500], "label": "flow"},
                {"type": "latex_equation", "id": f"e{i}", "at": [600, 200], "latex": "O(n^2)"}],
                scene3d={"primitives": [{"id": "cube", "shape": "box", "emissive": 1.2}]} if i == 1 else None))
            yield VisualTimeline(concept_title=plan.concept_title, subject_domain=plan.subject_domain,
                                 visual_type=plan.visual_type, steps=list(steps))
        yield Usage(task, DEFAULT_MODELS[task], 1500, 0, 900, cost_usd=0.01, estimated=True)

    def audio_format(self, model):
        return "wav" if model.startswith("gemini/") else "mp3"

    async def speak(self, text_, voice, fmt="mp3"):
        self.calls.append(f"tts:{fmt}:{voice}")
        return b"RIFFfake-wav-" + text_.encode(), Usage("tts", DEFAULT_MODELS["tts"], len(text_), 0, 0, cost_usd=0.0003)

    async def transcribe(self, audio, filename="q.webm"):
        self.calls.append("stt")
        return "what is a nested loop", Usage("stt", DEFAULT_MODELS["stt"], 0, 0, 0, cost_usd=None, estimated=True)

    async def locate(self, question, b64):
        return await self.structured("vision", ScreenLocate, [{"role": "user", "content": question}])


async def _reset() -> None:
    """Empty database; the app's startup then builds the schema through the Alembic migrations."""
    async with engine.begin() as conn:
        await conn.execute(text("DROP SCHEMA public CASCADE"))
        await conn.execute(text("CREATE SCHEMA public"))
    await engine.dispose()


@pytest.fixture(scope="session", autouse=True)
def fresh_db():
    from app import models  # noqa: F401
    asyncio.run(_reset())
    yield


@pytest.fixture
def fake_router(monkeypatch):
    fr = FakeRouter()
    import app.routers.admin as admin_mod
    import app.routers.workbench as wb
    import app.routers.ws_tutor as ws
    for mod in (ws, wb, admin_mod):
        monkeypatch.setattr(mod, "model_router", fr)
    return fr
