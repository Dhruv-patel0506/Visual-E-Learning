"""Teacher's Workbench: courses, ingredients, learning phase, transcript upload -> course build, asset vault, pins."""
from __future__ import annotations

import asyncio
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import SessionLocal, get_db
from ..models import Course, Module, VisualCache
from ..schemas import Ingredients, LearningPhase
from ..security import Principal, current
from ..services import cache_librarian as lib
from ..services import metering
from ..services.course_generator import build_course
from ..services.model_router import router as model_router

router = APIRouter(prefix="/workbench", tags=["workbench"])
_jobs: set[asyncio.Task] = set()  # keep references so background builds are not garbage-collected
MAX_TRANSCRIPT_BYTES = 5 * 1024 * 1024
TEXT_EXT = (".txt", ".vtt", ".srt", ".md", ".json")


class CourseIn(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    subject_domain: str = Field("", max_length=120)
    learning_phase: LearningPhase = "FOUNDATION"
    ingredients: Ingredients = Ingredients()


class CoursePatch(BaseModel):
    title: str | None = Field(None, min_length=2, max_length=300)
    learning_phase: LearningPhase | None = None
    ingredients: Ingredients | None = None


def _teacher(p: Principal) -> None:
    p.require("teacher", "admin")
    if not p.institute_id:
        raise HTTPException(400, "Your account has no institute")


async def _course(db: AsyncSession, p: Principal, course_id: uuid.UUID) -> Course:
    c = await db.get(Course, course_id)
    if not c or c.institute_id != p.institute_id:
        raise HTTPException(404, "Course not found")
    return c


def _course_out(c: Course, modules: list[Module] | None = None) -> dict:
    out = {"id": str(c.id), "title": c.title, "subject_domain": c.subject_domain, "learning_phase": c.learning_phase,
           "ingredients": c.ingredients, "status": c.status, "error": c.error, "syllabus": c.syllabus}
    if modules is not None:
        out["modules"] = [{"id": str(m.id), "position": m.position, "title": m.title, "learning_phase": m.learning_phase,
                           "brief": m.brief, "visual_cache_id": str(m.visual_cache_id) if m.visual_cache_id else None,
                           "pinned_visual_ids": m.pinned_visual_ids} for m in modules]
    return out


@router.get("/courses")
async def list_courses(p: Principal = Depends(current), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(Course).where(Course.institute_id == p.institute_id)
                             .order_by(Course.created_at.desc()))).scalars()
    return [_course_out(c) for c in rows]


@router.post("/courses", status_code=201)
async def create_course(body: CourseIn, p: Principal = Depends(current), db: AsyncSession = Depends(get_db)) -> dict:
    _teacher(p)
    c = Course(institute_id=p.institute_id, title=body.title, subject_domain=body.subject_domain,
               learning_phase=body.learning_phase, ingredients=body.ingredients.model_dump(), created_by=p.user.id)
    db.add(c)
    await db.commit()
    return _course_out(c, [])


@router.get("/courses/{course_id}")
async def get_course(course_id: uuid.UUID, p: Principal = Depends(current), db: AsyncSession = Depends(get_db)) -> dict:
    c = await _course(db, p, course_id)
    mods = (await db.execute(select(Module).where(Module.course_id == c.id).order_by(Module.position))).scalars().all()
    return _course_out(c, list(mods))


@router.patch("/courses/{course_id}")
async def patch_course(course_id: uuid.UUID, body: CoursePatch, p: Principal = Depends(current),
                       db: AsyncSession = Depends(get_db)) -> dict:
    _teacher(p)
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
                             pregenerate_visuals: bool = Form(True), p: Principal = Depends(current),
                             db: AsyncSession = Depends(get_db)) -> dict:
    """Any subject, any number of transcripts (plain text, .vtt/.srt subtitles, markdown). Builds in the background."""
    _teacher(p)
    c = await _course(db, p, course_id)
    if c.status == "generating":
        raise HTTPException(409, "This course is already being generated")
    transcripts = [text] if text.strip() else []
    for f in files[:50]:
        if not (f.filename or "").lower().endswith(TEXT_EXT):
            raise HTTPException(422, f"{f.filename}: upload text transcripts ({', '.join(TEXT_EXT)})")
        data = await f.read(MAX_TRANSCRIPT_BYTES + 1)
        if len(data) > MAX_TRANSCRIPT_BYTES:
            raise HTTPException(413, f"{f.filename} is larger than 5 MB")
        transcripts.append(data.decode("utf-8", errors="replace"))
    if not transcripts:
        raise HTTPException(422, "Paste a transcript or upload at least one file")
    await metering.ensure_budget(db, p.institute_id)
    c.status, c.error = "generating", ""
    await db.commit()
    task = asyncio.create_task(build_course(SessionLocal, model_router, c.id, transcripts, user_id=p.user.id,
                                            pregenerate_visuals=pregenerate_visuals))
    _jobs.add(task)
    task.add_done_callback(_jobs.discard)
    return {"course_id": str(c.id), "status": "generating", "transcripts": len(transcripts)}


class NoteIn(BaseModel):
    text: str = Field(min_length=3, max_length=50_000)
    title: str = Field("Teacher note", max_length=200)
    module_id: uuid.UUID | None = None


@router.post("/courses/{course_id}/notes", status_code=201)
async def add_note(course_id: uuid.UUID, body: NoteIn, p: Principal = Depends(current),
                   db: AsyncSession = Depends(get_db)) -> dict:
    _teacher(p)
    c = await _course(db, p, course_id)
    await model_router.refresh(db)
    n = await lib.index_text(db, model_router.embed, institute_id=c.institute_id, text_=body.text, source_type="note",
                             source_ref=body.title, course_id=c.id, module_id=body.module_id,
                             learning_phase=c.learning_phase)
    await db.commit()
    return {"chunks": n}


@router.get("/vault")
async def vault(q: str = "", limit: int = 50, p: Principal = Depends(current), db: AsyncSession = Depends(get_db)) -> list[dict]:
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


@router.get("/vault/{visual_id}")
async def vault_item(visual_id: uuid.UUID, p: Principal = Depends(current), db: AsyncSession = Depends(get_db)) -> dict:
    v = await db.get(VisualCache, visual_id)
    if not v or v.institute_id != p.institute_id:
        raise HTTPException(404, "Visual not found")
    return {"id": str(v.id), "timeline": v.timeline_json, "audio_urls": v.audio_urls, "visual_type": v.visual_type}


class PinIn(BaseModel):
    visual_id: uuid.UUID


@router.post("/modules/{module_id}/pins")
async def pin(module_id: uuid.UUID, body: PinIn, p: Principal = Depends(current), db: AsyncSession = Depends(get_db)) -> dict:
    _teacher(p)
    m = await db.get(Module, module_id)
    v = await db.get(VisualCache, body.visual_id)
    if not m or m.institute_id != p.institute_id or not v or v.institute_id != p.institute_id:
        raise HTTPException(404, "Module or visual not found")
    if str(v.id) not in m.pinned_visual_ids:
        m.pinned_visual_ids = [*m.pinned_visual_ids, str(v.id)]
    await db.commit()
    return {"pinned_visual_ids": m.pinned_visual_ids}


@router.delete("/modules/{module_id}/pins/{visual_id}")
async def unpin(module_id: uuid.UUID, visual_id: uuid.UUID, p: Principal = Depends(current),
                db: AsyncSession = Depends(get_db)) -> dict:
    _teacher(p)
    m = await db.get(Module, module_id)
    if not m or m.institute_id != p.institute_id:
        raise HTTPException(404, "Module not found")
    m.pinned_visual_ids = [x for x in m.pinned_visual_ids if x != str(visual_id)]
    await db.commit()
    return {"pinned_visual_ids": m.pinned_visual_ids}


@router.get("/search")
async def search(q: str, course_id: uuid.UUID | None = None, p: Principal = Depends(current),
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
