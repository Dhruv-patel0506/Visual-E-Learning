"""Universal transcript -> market-ready, project-first course (any subject).

Input:  every transcript uploaded to the course (anonymised at upload).
map:    each transcript part (~24k chars) -> LectureNotes (what was actually taught, examples, quotes)
reduce: all notes + teacher ingredients -> CourseOutline (modules with real projects, deliverables, case studies)
visual: each module's visual_brief -> a reusable visual timeline through the same cache-aware explainer
        (so overlapping concepts across courses/institutes are generated once).
Transcripts are also indexed into the RAG librarian for the live tutor.
"""
from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timedelta, timezone

from pydantic import Field
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ..models import Course, CourseTranscript, Module, Topic
from ..schemas import CourseOutline, Ingredients, Strict, TopicLesson
from . import cache_librarian as lib
from . import metering, topics
from .explainer import Context, explain
from .model_router import Router, Usage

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
a visual_brief describing the one concept worth visualising (2D or 3D) and how, and its teachable topics in
teaching order. Topics come only from what the lectures taught: mark depth "in_depth" when the teacher explained
it thoroughly, "overview" when it was only mentioned. Respect the teacher's ingredients (audience, goals,
must-include, avoid, tools, language). Order modules FOUNDATION -> GUIDED_PRACTICE -> MARKET_CAPSTONE, and keep
transcript_refs pointing at what the lecture covered. Keep module and topic titles stable and specific."""

LESSON_SYSTEM = """You write the complete study material for ONE topic of a course: in depth, not an overview.
Teach it the way the teacher did in the lecture passages (their examples, order and emphasis), then go deeper:
precise explanations, a fully worked example per section, common mistakes, and practice with full worked answers.
teaching_steps is the order a teacher presents it live, one short instruction per step. Plain text, no markdown.
Stay strictly within this topic; mention later topics only as "coming up"."""


def split_parts(text: str, size: int = PART_CHARS) -> list[str]:
    return [text[i:i + size] for i in range(0, len(text), size)] or [""]


LEASE = timedelta(seconds=280)  # longer than one unit of work; renewed at every checkpoint


class Paused(Exception):
    """The step's time is up; progress is saved and the next step continues from here."""


async def claim(db: AsyncSession, course_id: uuid.UUID) -> bool:
    """Atomically take the build lease, so two steps or processes never build the same course at once."""
    now = datetime.now(timezone.utc)
    got = (await db.execute(update(Course).where(
        Course.id == course_id, Course.status == "generating",
        or_(Course.build_lease_until.is_(None), Course.build_lease_until < now),
    ).values(build_lease_until=now + LEASE).returning(Course.id))).first()
    await db.commit()
    return got is not None


async def build_course(sessionmaker: async_sessionmaker, router: Router, course_id: uuid.UUID,
                       *, user_id: uuid.UUID | None = None, deadline: float | None = None) -> str:
    """(Re)builds the course from ALL its transcripts, or continues a build that was paused or interrupted.
    deadline (time.monotonic()) stops after the unit of work in progress: serverless hosting runs the build as a
    series of short steps. Returns the course status; never raises to the caller."""
    async with sessionmaker() as db:
        if not await claim(db, course_id):  # someone else is building it, or there's nothing to build
            course = await db.get(Course, course_id)
            return course.status if course else "missing"
        course = await db.get(Course, course_id)
        try:
            await _build(db, router, course, user_id, deadline)
            course.status, course.build_started_at = "ready", None
        except Paused:
            pass  # progress is committed at every checkpoint
        except Exception as e:  # noqa: BLE001 - surfaced to the teacher in the workbench
            log.exception("Course build failed")
            await db.rollback()
            course = await db.get(Course, course_id)
            course.status, course.error, course.build_started_at = "failed", f"{type(e).__name__}: {e}"[:2000], None
        course.build_lease_until = None
        await db.commit()
        return course.status


async def _build(db: AsyncSession, router: Router, course: Course, user_id: uuid.UUID | None,
                 deadline: float | None) -> None:
    async def bill(*usages: Usage) -> None:
        await metering.record_now(course.institute_id, user_id, *usages)

    progressed = False

    async def checkpoint() -> None:
        """Save progress and renew the lease, so a long build is never mistaken for a dead one."""
        nonlocal progressed
        now = datetime.now(timezone.utc)
        course.build_started_at, course.build_lease_until = now, now + LEASE
        await db.commit()
        progressed = True

    def time_left() -> None:  # every step finishes at least one unit, so a build always moves forward
        if progressed and deadline is not None and time.monotonic() > deadline:
            raise Paused

    await router.refresh(db)
    await metering.ensure_budget(db, course.institute_id)
    ingredients = Ingredients.model_validate(course.ingredients or {})
    rows = (await db.execute(select(CourseTranscript).where(CourseTranscript.course_id == course.id)
                             .order_by(CourseTranscript.created_at))).scalars().all()
    if not rows:
        raise ValueError("No transcripts uploaded yet")

    for i, row in enumerate(rows):  # librarian first: the tutor can answer from the raw lectures right away
        if row.indexed:
            continue
        time_left()
        _, usages = await lib.index_text(db, router.embed, institute_id=course.institute_id, text_=row.text,
                                         source_type="transcript", source_ref=f"{course.title} — lecture {i + 1}",
                                         course_id=course.id)
        await bill(*usages)
        row.indexed = True
        await checkpoint()

    notes: list[LectureNotes] = []
    for row in rows:
        parts = split_parts(row.text)
        while len(row.notes) < len(parts):  # one part per unit, so a step never runs out of time mid-lecture
            time_left()
            n, usage = await router.structured("course", LectureNotes,
                                               [{"role": "user", "content": parts[len(row.notes)]}],
                                               system=[{"type": "text", "text": NOTES_SYSTEM}], max_tokens=4000)
            await bill(usage)
            row.notes = [*row.notes, n.model_dump(mode="json")]
            await checkpoint()
        notes += [LectureNotes.model_validate(n) for n in row.notes]

    if course.syllabus_sources != len(rows) or not course.syllabus:  # new lectures since the last outline
        time_left()
        brief = "\n\n".join(f"Lecture part {i + 1}:\n{n.model_dump_json()}" for i, n in enumerate(notes))
        outline, usage = await router.structured(
            "course", CourseOutline,
            [{"role": "user", "content": f"Teacher ingredients: {ingredients.model_dump_json()}\n\nLecture notes:\n{brief}"}],
            system=[{"type": "text", "text": COURSE_SYSTEM}], max_tokens=16000)
        await bill(usage)
        course.syllabus = outline.model_dump(mode="json")
        course.subject_domain = course.subject_domain or outline.subject_domain
        await topics.sync_modules(db, course, outline.modules)
        new_topics = (await db.execute(select(Topic).where(Topic.course_id == course.id))).scalars().all()
        if new_topics:
            vecs, usage = await router.embed([f"{t.title}: {t.summary}" for t in new_topics])
            await bill(usage)
            for t, v in zip(new_topics, vecs):
                t.embedding = v
        course.today_topic_ids = [x for x in course.today_topic_ids if x in {str(t.id) for t in new_topics}]
        course.syllabus_sources = len(rows)
        await checkpoint()

    all_topics = (await db.execute(select(Topic).where(Topic.course_id == course.id)
                                   .order_by(Topic.module_id, Topic.position))).scalars().all()
    for t in all_topics:  # in-depth material for every topic the teacher teaches
        if t.included and not t.lesson:
            time_left()
            await metering.ensure_budget(db, course.institute_id)
            await write_lesson(db, router, course, t, bill)
            await checkpoint()

    async def drop(_: dict) -> None:  # pre-generation has no live listener
        return None

    modules = (await db.execute(select(Module).where(Module.course_id == course.id)
                                .order_by(Module.position))).scalars().all()
    for mod in modules:  # one reusable 2D/3D visual per module (cache-aware: shared concepts are drawn once)
        if mod.visual_cache_id:
            continue
        time_left()
        ctx = Context(institute_id=course.institute_id, user_id=None, course=course, phase=mod.learning_phase)
        result = await explain(db, router, ctx, f"{mod.title}: {mod.brief.get('visual_brief', '')}", drop)
        mod.visual_cache_id = uuid.UUID(result["visual_id"])
        await checkpoint()


async def write_lesson(db: AsyncSession, router: Router, course: Course, topic: Topic, bill) -> None:
    """Generates the topic's in-depth lesson, grounded in what the teacher said about it."""
    module = await db.get(Module, topic.module_id)
    (emb,), usage = await router.embed([f"{topic.title}: {topic.summary}"])
    await bill(usage)
    passages = await lib.hybrid_search(db, institute_id=course.institute_id, query=topic.title, embedding=emb,
                                       course_id=course.id, k=8)
    content = (f"Course: {course.title} ({course.subject_domain}); learning phase {module.learning_phase if module else ''}\n"
               f"Module: {module.title if module else ''}\nTopic: {topic.title}\nWhat the lecture covered: {topic.summary}\n"
               f"Teacher ingredients: {course.ingredients}\n\nLecture passages:\n"
               + "\n".join(f"- {p.text[:1200]}" for p in passages if p.source_type != "visual"))
    lesson, usage = await router.structured("course", TopicLesson, [{"role": "user", "content": content}],
                                            system=[{"type": "text", "text": LESSON_SYSTEM}], max_tokens=12000)
    await bill(usage)
    topic.lesson = lesson.model_dump(mode="json")
