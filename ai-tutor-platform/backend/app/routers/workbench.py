"""Teacher's Workbench (teachers and admins of the institute only): courses, ingredients, learning phase, lectures
-> course build, topics (what I teach / what students see / today's class), in-depth lessons, students, asset vault."""
from __future__ import annotations

import asyncio
import time
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..database import SessionLocal, get_db
from ..models import Course, CourseTranscript, Enrollment, Module, Topic, User, VisualCache
from ..schemas import Ingredients, LearningPhase
from ..security import Principal, current, hash_password
from ..services import cache_librarian as lib
from ..services import metering
from ..services.anonymise import anonymise
from ..services.course_generator import build_course, write_lesson
from ..services.explainer import Context, explain
from ..services.model_router import router as model_router

router = APIRouter(prefix="/workbench", tags=["workbench"])
_jobs: set[asyncio.Task] = set()  # keep references so background builds are not garbage-collected
MAX_TRANSCRIPT_BYTES = 5 * 1024 * 1024
MAX_FILES = 50
TEXT_EXT = (".txt", ".vtt", ".srt", ".md", ".json")
STEP_SECONDS = 200  # one build step must finish well inside a serverless request limit (Vercel Hobby: 300 s)


def teacher(p: Principal = Depends(current)) -> Principal:
    p.require("teacher", "admin")
    if not p.institute_id:
        raise HTTPException(400, "Your account has no institute")
    return p


class CourseIn(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    subject_domain: str = Field("", max_length=120)
    learning_phase: LearningPhase = "FOUNDATION"
    ingredients: Ingredients = Ingredients()


class CoursePatch(BaseModel):
    title: str | None = Field(None, min_length=2, max_length=300)
    learning_phase: LearningPhase | None = None
    ingredients: Ingredients | None = None


async def _course(db: AsyncSession, p: Principal, course_id: uuid.UUID) -> Course:
    c = await db.get(Course, course_id)
    if not c or c.institute_id != p.institute_id:
        raise HTTPException(404, "Course not found")
    return c


async def _topic(db: AsyncSession, p: Principal, topic_id: uuid.UUID) -> Topic:
    t = await db.get(Topic, topic_id)
    if not t or t.institute_id != p.institute_id:
        raise HTTPException(404, "Topic not found")
    return t


def topic_out(t: Topic, today: list[str]) -> dict:
    return {"id": str(t.id), "module_id": str(t.module_id), "position": t.position, "title": t.title, "depth": t.depth,
            "summary": t.summary, "included": t.included, "unlocked": t.unlocked, "today": str(t.id) in today,
            "lesson": t.lesson or None, "visual_cache_id": str(t.visual_cache_id) if t.visual_cache_id else None}


def _course_out(c: Course) -> dict:
    return {"id": str(c.id), "title": c.title, "subject_domain": c.subject_domain, "learning_phase": c.learning_phase,
            "ingredients": c.ingredients, "status": c.status, "error": c.error, "syllabus": c.syllabus,
            "today_topic_ids": c.today_topic_ids}


async def course_detail(db: AsyncSession, c: Course) -> dict:
    mods = (await db.execute(select(Module).where(Module.course_id == c.id).order_by(Module.position))).scalars().all()
    tops = (await db.execute(select(Topic).where(Topic.course_id == c.id).order_by(Topic.position))).scalars().all()
    out = _course_out(c)
    out["modules"] = [{"id": str(m.id), "position": m.position, "title": m.title, "learning_phase": m.learning_phase,
                       "brief": m.brief, "visual_cache_id": str(m.visual_cache_id) if m.visual_cache_id else None,
                       "pinned_visual_ids": m.pinned_visual_ids,
                       "topics": [topic_out(t, c.today_topic_ids) for t in tops if t.module_id == m.id]} for m in mods]
    return out


@router.get("/courses")
async def list_courses(p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(Course).where(Course.institute_id == p.institute_id)
                             .order_by(Course.created_at.desc()))).scalars()
    return [_course_out(c) for c in rows]


@router.post("/courses", status_code=201)
async def create_course(body: CourseIn, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    c = Course(institute_id=p.institute_id, title=body.title, subject_domain=body.subject_domain,
               learning_phase=body.learning_phase, ingredients=body.ingredients.model_dump(), created_by=p.user.id,
               today_topic_ids=[])
    db.add(c)
    await db.commit()
    return await course_detail(db, c)


@router.get("/courses/{course_id}")
async def get_course(course_id: uuid.UUID, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    return await course_detail(db, await _course(db, p, course_id))


@router.patch("/courses/{course_id}")
async def patch_course(course_id: uuid.UUID, body: CoursePatch, p: Principal = Depends(teacher),
                       db: AsyncSession = Depends(get_db)) -> dict:
    c = await _course(db, p, course_id)
    if body.title is not None:
        c.title = body.title
    if body.learning_phase is not None:
        c.learning_phase = body.learning_phase
    if body.ingredients is not None:
        c.ingredients = body.ingredients.model_dump()
    await db.commit()
    return _course_out(c)


@router.post("/courses/{course_id}/transcripts", status_code=202)
async def upload_transcripts(course_id: uuid.UUID, text: str = Form(""), files: list[UploadFile] = File(default=[]),
                             names_to_remove: str = Form("", max_length=5000),
                             p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    """Adds lectures (plain text, .vtt/.srt subtitles, markdown; any subject or language) and rebuilds the course
    from all lectures so far. Names are removed before anything is stored. On a normal server the build runs in
    the background; on serverless hosting the Workbench drives it with /build-step while it shows "Building…"."""
    c = await _course(db, p, course_id)
    now = datetime.now(timezone.utc)
    if c.status == "generating" and c.build_lease_until and c.build_lease_until > now:
        raise HTTPException(409, "This course is being built right now; add these lectures when it finishes")
    if len(files) > MAX_FILES:
        raise HTTPException(413, f"Upload at most {MAX_FILES} files at a time")
    raw = [text] if text.strip() else []
    for f in files:
        if not (f.filename or "").lower().endswith(TEXT_EXT):
            raise HTTPException(422, f"{f.filename}: upload text transcripts ({', '.join(TEXT_EXT)})")
        data = await f.read(MAX_TRANSCRIPT_BYTES + 1)
        if len(data) > MAX_TRANSCRIPT_BYTES:
            raise HTTPException(413, f"{f.filename} is larger than 5 MB")
        raw.append(data.decode("utf-8", errors="replace"))
    if not raw:
        raise HTTPException(422, "Paste a transcript or upload at least one file")
    await metering.ensure_budget(db, p.institute_id)
    student_emails = (await db.execute(select(User.email).where(
        User.institute_id == p.institute_id, User.role == "student"))).scalars().all()
    remove = [n for n in names_to_remove.split(",") if n.strip()]
    db.add_all([CourseTranscript(institute_id=c.institute_id, course_id=c.id, text=anonymise(t, remove, student_emails),
                                 notes=[]) for t in raw])
    c.status, c.error, c.build_started_at = "generating", "", now
    await db.commit()
    if not get_settings().serverless:  # serverless can't work after the response: the Workbench steps it instead
        task = asyncio.create_task(build_course(SessionLocal, model_router, c.id, user_id=p.user.id))
        _jobs.add(task)
        task.add_done_callback(_jobs.discard)
    return {"course_id": str(c.id), "status": "generating", "transcripts": len(raw)}


@router.post("/courses/{course_id}/build-step")
async def build_step(course_id: uuid.UUID, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    """Polled by the Workbench while a course is "generating": continues the build for up to STEP_SECONDS
    (or just reports progress if another step or the background job is working on it). Also resumes a build
    that a server restart interrupted."""
    c = await _course(db, p, course_id)
    if c.status == "generating":
        await build_course(SessionLocal, model_router, c.id, user_id=p.user.id,
                           deadline=time.monotonic() + STEP_SECONDS)
        await db.refresh(c)
    return await course_detail(db, c)


# ------------------------------------------------------------------------------ topics: what students see
class TopicPatch(BaseModel):
    included: bool | None = None
    unlocked: bool | None = None


@router.patch("/topics/{topic_id}")
async def patch_topic(topic_id: uuid.UUID, body: TopicPatch, p: Principal = Depends(teacher),
                      db: AsyncSession = Depends(get_db)) -> dict:
    t = await _topic(db, p, topic_id)
    if body.included is not None:
        t.included = body.included
    if body.unlocked is not None:
        t.unlocked = body.unlocked
    if not t.included:
        t.unlocked = False  # a topic the teacher doesn't teach is never open to students
    c = await db.get(Course, t.course_id)
    if not t.unlocked and str(t.id) in c.today_topic_ids:
        c.today_topic_ids = [x for x in c.today_topic_ids if x != str(t.id)]
    await db.commit()
    return topic_out(t, c.today_topic_ids)


class TodayIn(BaseModel):
    topic_ids: list[uuid.UUID] = Field(max_length=30)


@router.put("/courses/{course_id}/today")
async def set_today(course_id: uuid.UUID, body: TodayIn, p: Principal = Depends(teacher),
                    db: AsyncSession = Depends(get_db)) -> dict:
    """Today's class: these topics are opened to students (earlier opened topics stay open for revision)."""
    c = await _course(db, p, course_id)
    ids = {str(x) for x in body.topic_ids}
    rows = (await db.execute(select(Topic).where(Topic.course_id == c.id, Topic.id.in_(body.topic_ids)))).scalars().all()
    if len(rows) != len(ids):
        raise HTTPException(404, "Some topics are not in this course")
    for t in rows:
        if not t.included:
            raise HTTPException(422, f"“{t.title}” is not one of the topics you teach")
        t.unlocked = True
    c.today_topic_ids = [str(t.id) for t in sorted(rows, key=lambda t: t.position)]
    await db.commit()
    return await course_detail(db, c)


@router.post("/topics/{topic_id}/lesson")
async def regenerate_lesson(topic_id: uuid.UUID, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    t = await _topic(db, p, topic_id)
    if not t.included:
        raise HTTPException(422, "Include this topic before preparing its lesson")
    c = await db.get(Course, t.course_id)
    await model_router.refresh(db)
    await metering.ensure_budget(db, p.institute_id)

    async def bill(*usages) -> None:
        await metering.record_now(p.institute_id, p.user.id, *usages)

    await write_lesson(db, model_router, c, t, bill)
    await db.commit()
    return topic_out(t, c.today_topic_ids)


@router.post("/topics/{topic_id}/visual")
async def prepare_visual(topic_id: uuid.UUID, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    """Draws the topic's key concept (2D/3D + voice) from its lesson's visual brief; reused from the cache if seen."""
    t = await _topic(db, p, topic_id)
    if not t.lesson:
        raise HTTPException(422, "Prepare the lesson first")
    c = await db.get(Course, t.course_id)
    module = await db.get(Module, t.module_id)

    async def drop(_: dict) -> None:
        return None

    ctx = Context(institute_id=p.institute_id, user_id=None, course=c, phase=module.learning_phase if module else "")
    result = await explain(db, model_router, ctx, f"{t.title}: {t.lesson['visual_brief']}", drop)
    t.visual_cache_id = uuid.UUID(result["visual_id"])
    await db.commit()
    return topic_out(t, c.today_topic_ids)


# ------------------------------------------------------------------------------ students
class StudentIn(BaseModel):
    email: EmailStr
    password: str | None = Field(None, min_length=10, max_length=200, description="Only for a new student account")


@router.get("/courses/{course_id}/students")
async def list_students(course_id: uuid.UUID, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> list[dict]:
    c = await _course(db, p, course_id)
    rows = (await db.execute(select(User).join(Enrollment, Enrollment.user_id == User.id)
                             .where(Enrollment.course_id == c.id).order_by(User.email))).scalars()
    return [{"id": str(u.id), "email": u.email, "active": u.active} for u in rows]


@router.post("/courses/{course_id}/students", status_code=201)
async def enroll(course_id: uuid.UUID, body: StudentIn, p: Principal = Depends(teacher),
                 db: AsyncSession = Depends(get_db)) -> dict:
    """Enrols an existing student of this institute, or creates the student account (password required)."""
    c = await _course(db, p, course_id)
    email = str(body.email).lower()
    u = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if u is None:
        if not body.password:
            raise HTTPException(422, "New student: set a first password (at least 10 characters)")
        u = User(email=email, password_hash=hash_password(body.password), role="student", institute_id=p.institute_id)
        db.add(u)
        await db.flush()
    elif u.role != "student" or u.institute_id != p.institute_id:
        raise HTTPException(409, "That email belongs to an account that isn't a student of your institute")
    if not (await db.execute(select(Enrollment.id).where(Enrollment.course_id == c.id, Enrollment.user_id == u.id))).first():
        db.add(Enrollment(institute_id=c.institute_id, course_id=c.id, user_id=u.id))
    await db.commit()
    return {"id": str(u.id), "email": u.email}


@router.delete("/courses/{course_id}/students/{user_id}")
async def unenroll(course_id: uuid.UUID, user_id: uuid.UUID, p: Principal = Depends(teacher),
                   db: AsyncSession = Depends(get_db)) -> dict:
    c = await _course(db, p, course_id)
    row = (await db.execute(select(Enrollment).where(Enrollment.course_id == c.id, Enrollment.user_id == user_id))).scalar_one_or_none()
    if row:
        await db.delete(row)
        await db.commit()
    return {"removed": bool(row)}


# ------------------------------------------------------------------------------ notes, vault, pins, search
class NoteIn(BaseModel):
    text: str = Field(min_length=3, max_length=50_000)
    title: str = Field("Teacher note", max_length=200)
    module_id: uuid.UUID | None = None


@router.post("/courses/{course_id}/notes", status_code=201)
async def add_note(course_id: uuid.UUID, body: NoteIn, p: Principal = Depends(teacher),
                   db: AsyncSession = Depends(get_db)) -> dict:
    c = await _course(db, p, course_id)
    await model_router.refresh(db)
    await metering.ensure_budget(db, p.institute_id)
    n, usages = await lib.index_text(db, model_router.embed, institute_id=c.institute_id, text_=body.text,
                                     source_type="note", source_ref=body.title, course_id=c.id, module_id=body.module_id,
                                     learning_phase=c.learning_phase)
    for u in usages:
        metering.record(db, institute_id=p.institute_id, user_id=p.user.id, usage=u)
    await db.commit()
    return {"chunks": n}


@router.get("/vault")
async def vault(q: str = "", limit: int = 50, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> list[dict]:
    """Asset vault: every saved explanation (2D/3D + voice) of this institute, most reused first."""
    stmt = select(VisualCache).where(VisualCache.institute_id == p.institute_id)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(VisualCache.concept_title.ilike(like), VisualCache.prompt_text.ilike(like)))
    rows = (await db.execute(stmt.order_by(VisualCache.hit_count.desc(), VisualCache.created_at.desc())
                             .limit(min(limit, 200)))).scalars()
    return [{"id": str(v.id), "concept_title": v.concept_title, "subject_domain": v.subject_domain,
             "visual_type": v.visual_type, "prompt_text": v.prompt_text, "hit_count": v.hit_count,
             "steps": len(v.timeline_json.get("steps", [])), "created_at": v.created_at.isoformat()} for v in rows]


def visual_out(v: VisualCache) -> dict:
    return {"id": str(v.id), "timeline": v.timeline_json, "audio_urls": v.audio_urls, "visual_type": v.visual_type}


@router.get("/vault/{visual_id}")
async def vault_item(visual_id: uuid.UUID, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    v = await db.get(VisualCache, visual_id)
    if not v or v.institute_id != p.institute_id:
        raise HTTPException(404, "Visual not found")
    return visual_out(v)


class PinIn(BaseModel):
    visual_id: uuid.UUID


@router.post("/modules/{module_id}/pins")
async def pin(module_id: uuid.UUID, body: PinIn, p: Principal = Depends(teacher), db: AsyncSession = Depends(get_db)) -> dict:
    m = await db.get(Module, module_id)
    v = await db.get(VisualCache, body.visual_id)
    if not m or m.institute_id != p.institute_id or not v or v.institute_id != p.institute_id:
        raise HTTPException(404, "Module or visual not found")
    if str(v.id) not in m.pinned_visual_ids:
        m.pinned_visual_ids = [*m.pinned_visual_ids, str(v.id)]
    await db.commit()
    return {"pinned_visual_ids": m.pinned_visual_ids}


@router.delete("/modules/{module_id}/pins/{visual_id}")
async def unpin(module_id: uuid.UUID, visual_id: uuid.UUID, p: Principal = Depends(teacher),
                db: AsyncSession = Depends(get_db)) -> dict:
    m = await db.get(Module, module_id)
    if not m or m.institute_id != p.institute_id:
        raise HTTPException(404, "Module not found")
    m.pinned_visual_ids = [x for x in m.pinned_visual_ids if x != str(visual_id)]
    await db.commit()
    return {"pinned_visual_ids": m.pinned_visual_ids}


@router.get("/search")
async def search(q: str, course_id: uuid.UUID | None = None, p: Principal = Depends(teacher),
                 db: AsyncSession = Depends(get_db)) -> list[dict]:
    if len(q.strip()) < 2:
        raise HTTPException(422, "Query too short")
    await model_router.refresh(db)
    (emb,), usage = await model_router.embed([q])
    metering.record(db, institute_id=p.institute_id, user_id=p.user.id, usage=usage)
    hits = await lib.hybrid_search(db, institute_id=p.institute_id, query=q, embedding=emb, course_id=course_id)
    await db.commit()
    return [{"id": str(h.id), "text": h.text, "source_type": h.source_type, "source_ref": h.source_ref,
             "visual_cache_id": str(h.visual_cache_id) if h.visual_cache_id else None, "score": round(h.score, 5)}
            for h in hits]
