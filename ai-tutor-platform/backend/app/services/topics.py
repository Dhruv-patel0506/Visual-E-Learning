"""Topic gating: students only see, and can only ask about, topics their teacher has unlocked.

The check is server-side and costs no model call beyond the question embedding the tutor needs anyway:
the question must be closer to an unlocked topic than to any locked or excluded one, and similar enough to it.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import Enrollment, Module, Topic
from ..schemas import ModuleOutline


@dataclass
class Gate:
    allowed: bool
    message: str = ""
    topic: str = ""                    # nearest unlocked topic when allowed
    unlocked: tuple[str, ...] = ()     # titles the tutor may teach


async def check(db: AsyncSession, course_id: uuid.UUID, embedding: list[float]) -> Gate:
    dist = Topic.embedding.cosine_distance(embedding)
    rows = (await db.execute(
        select(Topic.title, Topic.included, Topic.unlocked, (1 - dist).label("sim"))
        .where(Topic.course_id == course_id, Topic.embedding.is_not(None)).order_by(dist))).all()
    unlocked = tuple(r.title for r in rows if r.included and r.unlocked)
    if not unlocked:
        return Gate(False, "Your teacher hasn't opened any topics in this course yet.")
    best = rows[0]
    best_open = next(r for r in rows if r.included and r.unlocked)
    if not (best.included and best.unlocked) and best.sim > best_open.sim:
        msg = (f"“{best.title}” comes later in your course; your teacher will open it soon."
               if best.included else f"“{best.title}” isn't part of this course.")
        return Gate(False, msg, unlocked=unlocked)
    if best_open.sim < get_settings().topic_gate_min_similarity:
        return Gate(False, "That question is outside the topics your teacher has opened. Try asking about: "
                    + ", ".join(unlocked[:5]) + ".", unlocked=unlocked)
    return Gate(True, topic=best_open.title, unlocked=unlocked)


async def enrolled(db: AsyncSession, user_id: uuid.UUID, course_id: uuid.UUID) -> bool:
    return (await db.execute(select(Enrollment.id).where(
        Enrollment.user_id == user_id, Enrollment.course_id == course_id))).first() is not None


def _key(title: str) -> str:
    return " ".join(title.casefold().split())


async def sync_modules(db: AsyncSession, course, outlines: list[ModuleOutline]) -> list[tuple[Module, ModuleOutline]]:
    """Updates modules and topics in place, matched by title, so a rebuild after a new lecture keeps the
    teacher's pins, topic choices, unlocks and generated lessons. Modules/topics no longer in the outline go."""
    existing = {_key(m.title): m for m in (await db.execute(
        select(Module).where(Module.course_id == course.id))).scalars()}
    keep: list[tuple[Module, ModuleOutline]] = []
    for i, o in enumerate(outlines):
        m = existing.pop(_key(o.title), None)
        if m is None:
            m = Module(institute_id=course.institute_id, course_id=course.id, title=o.title, pinned_visual_ids=[])
            db.add(m)
        m.position, m.title, m.learning_phase, m.brief = i, o.title, o.learning_phase, o.model_dump(mode="json")
        keep.append((m, o))
    await db.flush()

    old_topics = {_key(t.title): t for t in (await db.execute(
        select(Topic).where(Topic.course_id == course.id))).scalars()}
    for m, o in keep:
        for j, t in enumerate(o.topics):
            row = old_topics.pop(_key(t.title), None)
            if row is None:  # new topic: the teacher teaches what they covered in depth, until they say otherwise
                row = Topic(institute_id=course.institute_id, course_id=course.id, module_id=m.id,
                            title=t.title, included=t.depth == "in_depth", unlocked=False, lesson={})
                db.add(row)
            row.module_id, row.position, row.title, row.depth, row.summary = m.id, j, t.title, t.depth, t.summary
            row.embedding = None  # re-embedded by the caller from the new title + summary
    for gone in old_topics.values():
        await db.delete(gone)
    for gone in existing.values():  # after topics moved off them
        await db.delete(gone)
    await db.flush()
    return keep
