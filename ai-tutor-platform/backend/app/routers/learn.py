"""Student panel: enrolled courses and only the topics the teacher has opened (never future or excluded ones)."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import Course, Enrollment, Module, Topic, VisualCache
from ..security import Principal, current
from ..services import topics
from .workbench import topic_out, visual_out

router = APIRouter(prefix="/learn", tags=["learn"])


def student(p: Principal = Depends(current)) -> Principal:
    p.require("student")
    return p


async def _enrolled_course(db: AsyncSession, p: Principal, course_id: uuid.UUID) -> Course:
    c = await db.get(Course, course_id)
    if not c or c.institute_id != p.institute_id or not await topics.enrolled(db, p.user.id, c.id):
        raise HTTPException(404, "Course not found")
    return c


def _open(t: Topic) -> bool:
    return t.included and t.unlocked


@router.get("/courses")
async def my_courses(p: Principal = Depends(student), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(Course).join(Enrollment, Enrollment.course_id == Course.id)
                             .where(Enrollment.user_id == p.user.id).order_by(Course.title))).scalars()
    return [{"id": str(c.id), "title": c.title, "subject_domain": c.subject_domain} for c in rows]


@router.get("/courses/{course_id}")
async def course(course_id: uuid.UUID, p: Principal = Depends(student), db: AsyncSession = Depends(get_db)) -> dict:
    c = await _enrolled_course(db, p, course_id)
    mods = (await db.execute(select(Module).where(Module.course_id == c.id).order_by(Module.position))).scalars().all()
    tops = [t for t in (await db.execute(select(Topic).where(Topic.course_id == c.id).order_by(Topic.position))).scalars()
            if _open(t)]
    out = []
    for m in mods:
        mine = [topic_out(t, c.today_topic_ids) for t in tops if t.module_id == m.id]
        if mine:  # modules with nothing open stay invisible, so students can't see what's coming
            out.append({"id": str(m.id), "title": m.title, "topics": mine})
    return {"id": str(c.id), "title": c.title, "modules": out}


@router.get("/topics/{topic_id}/visual")
async def topic_visual(topic_id: uuid.UUID, p: Principal = Depends(student), db: AsyncSession = Depends(get_db)) -> dict:
    t = await db.get(Topic, topic_id)
    if not t or not _open(t) or not t.visual_cache_id:
        raise HTTPException(404, "Visual not found")
    await _enrolled_course(db, p, t.course_id)
    v = await db.get(VisualCache, t.visual_cache_id)
    if not v:
        raise HTTPException(404, "Visual not found")
    return visual_out(v)
