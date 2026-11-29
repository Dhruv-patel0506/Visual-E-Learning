"""Universal transcript -> market-ready, project-first course (any subject).

map:    each transcript part (~24k chars) -> LectureNotes (what was actually taught, examples, quotes)
reduce: all notes + teacher ingredients -> CourseOutline (modules with real projects, deliverables, case studies)
visual: each module's visual_brief -> a reusable visual timeline through the same cache-aware explainer
        (so overlapping concepts across courses/institutes are generated once).
Transcripts are also indexed into the RAG librarian for the live tutor.
"""
from __future__ import annotations

import logging
import uuid

from pydantic import Field
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ..models import Course, Module
from ..schemas import CourseOutline, Ingredients, Strict
from . import cache_librarian as lib
from . import metering
from .explainer import Context, explain
from .model_router import Router

log = logging.getLogger(__name__)
PART_CHARS = 24_000


class LectureNotes(Strict):
    topics: list[str] = Field(min_length=1, max_length=20)
    key_points: list[str] = Field(max_length=40)
    examples_used: list[str] = Field(default_factory=list, max_length=20)
    quotes: list[str] = Field(default_factory=list, max_length=10, description="Short verbatim phrases, translated to English")
    language: str = Field("", max_length=40)


NOTES_SYSTEM = """You read a raw classroom transcript (any subject, any language, possibly messy ASR with
code-mixed speech and off-topic chatter). Extract only what was actually taught, in English: topics in order,
key points, the teacher's own examples, and a few short quotes. Ignore attendance, audio checks and chit-chat."""

COURSE_SYSTEM = """You design a current-market, project-first course from lecture notes. Never write a generic
textbook summary. Every module must have: a real-world project or production task, concrete deliverables a
reviewer/employer would accept, relevant case studies, the tools professionals use today, the concepts it needs,
and a visual_brief describing the one concept worth visualising (2D or 3D) and how. Respect the teacher's
ingredients (audience, goals, must-include, avoid, tools, language). Order modules FOUNDATION ->
GUIDED_PRACTICE -> MARKET_CAPSTONE, and keep transcript_refs pointing at what the lecture covered."""


def split_parts(text: str, size: int = PART_CHARS) -> list[str]:
    return [text[i:i + size] for i in range(0, len(text), size)] or [""]


async def build_course(sessionmaker: async_sessionmaker, router: Router, course_id: uuid.UUID, transcripts: list[str],
                       *, user_id: uuid.UUID | None = None, pregenerate_visuals: bool = True) -> None:
    """Background job. Writes status/errors onto the course row; never raises to the caller."""
    async with sessionmaker() as db:
        course = await db.get(Course, course_id)
        if not course:
            return
        try:
            await _build(db, router, course, transcripts, user_id, pregenerate_visuals)
            course.status = "ready"
        except Exception as e:  # noqa: BLE001 - surfaced to the teacher in the workbench
            log.exception("Course build failed")
            await db.rollback()
            course = await db.get(Course, course_id)
            course.status, course.error = "failed", f"{type(e).__name__}: {e}"[:2000]
        await db.commit()


async def _build(db: AsyncSession, router: Router, course: Course, transcripts: list[str],
                 user_id: uuid.UUID | None, pregenerate: bool) -> None:
    await router.refresh(db)
    await metering.ensure_budget(db, course.institute_id)
    ingredients = Ingredients.model_validate(course.ingredients or {})

    for i, t in enumerate(transcripts):  # librarian first: the tutor can answer from the raw lectures right away
        await lib.index_text(db, router.embed, institute_id=course.institute_id, text_=t, source_type="transcript",
                             source_ref=f"{course.title} — transcript {i + 1}", course_id=course.id)
    await db.commit()

    notes: list[LectureNotes] = []
    for part in (p for t in transcripts for p in split_parts(t)):
        n, usage = await router.structured("course", LectureNotes, [{"role": "user", "content": part}],
                                           system=[{"type": "text", "text": NOTES_SYSTEM}], max_tokens=4000)
        metering.record(db, institute_id=course.institute_id, user_id=user_id, usage=usage)
        notes.append(n)

    brief = "\n\n".join(f"Lecture part {i + 1}:\n{n.model_dump_json()}" for i, n in enumerate(notes))
    outline, usage = await router.structured(
        "course", CourseOutline,
        [{"role": "user", "content": f"Teacher ingredients: {ingredients.model_dump_json()}\n\nLecture notes:\n{brief}"}],
        system=[{"type": "text", "text": COURSE_SYSTEM}], max_tokens=12000)
    metering.record(db, institute_id=course.institute_id, user_id=user_id, usage=usage)

    course.syllabus = outline.model_dump(mode="json")
    course.subject_domain = course.subject_domain or outline.subject_domain
    await db.execute(delete(Module).where(Module.course_id == course.id))
    modules = [Module(institute_id=course.institute_id, course_id=course.id, position=i, title=m.title,
                      learning_phase=m.learning_phase, brief=m.model_dump(mode="json"))
               for i, m in enumerate(outline.modules)]
    db.add_all(modules)
    await db.commit()

    if not pregenerate:
        return

    async def drop(_: dict) -> None:  # pre-generation has no live listener
        return None

    teacher_phase = course.learning_phase
    try:
        for mod, m in zip(modules, outline.modules):
            course.learning_phase = m.learning_phase  # each module's visual follows that module's phase
            ctx = Context(institute_id=course.institute_id, user_id=None, course=course)
            result = await explain(db, router, ctx, f"{m.title}: {m.visual_brief}", drop)
            mod.visual_cache_id = uuid.UUID(result["visual_id"])
            await db.commit()
    finally:
        course.learning_phase = teacher_phase
