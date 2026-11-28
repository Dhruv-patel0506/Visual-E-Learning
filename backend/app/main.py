"""FastAPI application: admin panel, ingestion API, lesson viewer."""
from __future__ import annotations

import logging
import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session, joinedload
from starlette.middleware.sessions import SessionMiddleware

from .admin.routes import router as admin_router
from .auth import LoginRequired, Principal, api_principal
from .config import get_settings
from .db import get_db, init_db, session_scope
from .lectures import create_lecture
from .models import Course, Lecture, Lesson, ProcessingRun, User
from pydantic import BaseModel, Field

from .admin.routes import librarian_answer
from .pipeline.contracts import LessonSpec
from .pipeline.orchestrator import package_path
from .renderer.render import STATIC, render_lesson
from .payments import ensure_default_plans
from .portal import StudentLogin, can_view_lesson, hooks as payment_hooks, router as portal_router
from .services import ensure_bootstrap_admin

log = logging.getLogger("vel")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    with session_scope() as db:
        ensure_bootstrap_admin(db)
        ensure_default_plans(db)
    if os.environ.get("VEL_EMBEDDED_WORKER", "").lower() in ("1", "true", "yes"):
        from .worker import main as worker_main

        threading.Thread(target=worker_main, daemon=True, name="vel-worker").start()
    yield


settings = get_settings()
app = FastAPI(title="Visual E-Learning API", version="0.1.0", lifespan=lifespan)
app.add_middleware(SessionMiddleware, secret_key=settings.session_secret, same_site="lax",
                   https_only=settings.env == "production", max_age=60 * 60 * 12)
app.mount("/static", StaticFiles(directory=str(STATIC)), name="static")
app.include_router(admin_router)
app.include_router(portal_router)
app.include_router(payment_hooks)


@app.exception_handler(LoginRequired)
async def _login_required(request: Request, _: LoginRequired):
    return RedirectResponse("/admin/login", status_code=303)


@app.exception_handler(StudentLogin)
async def _student_login_required(request: Request, _: StudentLogin):
    if request.url.path.startswith("/learn/") and request.method != "GET":
        return JSONResponse({"error": {"status": 401, "message": "Please sign in again"}}, status_code=401)
    return RedirectResponse("/learn/login", status_code=303)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp: Response = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return resp


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/learn")


# ------------------------------------------------------------------------------ lesson viewer
def _lesson_for_viewer(db: Session, lesson_id: str, request: Request) -> Lesson:
    les = db.get(Lesson, lesson_id)
    uid = request.session.get("uid")
    user = db.get(User, uid) if uid else None
    if not les or not can_view_lesson(db, user, les):
        raise HTTPException(404)
    if not les.spec_path or not Path(les.spec_path).exists():
        raise HTTPException(404, "This lesson's files are missing on the server; reprocess the lecture")
    return les


@app.get("/lessons/{lesson_id}", response_class=HTMLResponse)
def view_lesson(lesson_id: str, request: Request, db: Session = Depends(get_db)):
    les = _lesson_for_viewer(db, lesson_id, request)
    if les.html_path and Path(les.html_path).exists():
        return HTMLResponse(Path(les.html_path).read_text("utf-8"))
    spec = LessonSpec.model_validate_json(Path(les.spec_path).read_text("utf-8"))  # preview stage disabled
    return HTMLResponse(render_lesson(spec, lesson_id=les.id))


@app.get("/lessons/{lesson_id}/download")
def download_lesson(lesson_id: str, request: Request, db: Session = Depends(get_db)):
    les = _lesson_for_viewer(db, lesson_id, request)
    spec = LessonSpec.model_validate_json(Path(les.spec_path).read_text("utf-8"))
    html = render_lesson(spec, lesson_id=les.id, inline=True)
    name = "".join(c if c.isalnum() else "_" for c in les.title)[:60] or "lesson"
    return Response(html, media_type="text/html", headers={"Content-Disposition": f'attachment; filename="{name}.html"'})


@app.get("/lessons/{lesson_id}/spec.json")
def lesson_spec(lesson_id: str, request: Request, db: Session = Depends(get_db)):
    les = _lesson_for_viewer(db, lesson_id, request)
    return FileResponse(les.spec_path, media_type="application/json")


# ------------------------------------------------------------------------------ API v1
api = APIRouter(prefix="/api/v1", tags=["pipeline"])


@api.get("/health")
def health():
    from .providers.llm import anthropic_available

    return {"status": "ok", "llm": "anthropic" if anthropic_available() and settings.llm_provider != "offline" else "offline"}


@api.post("/lectures", status_code=202)
async def api_create_lecture(course_code: str = Form(...), input_kind: str = Form(...), title: str = Form(""),
                             mode: str = Form("authentic"), language_hint: str = Form("auto"), text: str = Form(""),
                             file: UploadFile | None = File(None), p: Principal = Depends(api_principal),
                             db: Session = Depends(get_db)):
    """Queue one lecture. Auth: X-API-Key (institution) or an admin session. Exactly one of text/file."""
    if not p.institution_id:
        raise HTTPException(400, "Platform admins must use the institution's API key")
    course = db.query(Course).filter_by(institution_id=p.institution_id, code=course_code).one_or_none()
    if not course:
        raise HTTPException(404, f"Course {course_code!r} not found in your institution")
    lec, run = await create_lecture(db, course=course, title=title, input_kind=input_kind, mode=mode,
                                    language_hint=language_hint, text=text, upload=file, actor=p.user)
    return {"lecture_id": lec.id, "run_id": run.id, "status": run.status}


@api.get("/lectures/{lecture_id}")
def api_lecture_status(lecture_id: str, p: Principal = Depends(api_principal), db: Session = Depends(get_db)):
    lec = db.get(Lecture, lecture_id)
    if not lec or not p.can_access(lec.institution_id):
        raise HTTPException(404)
    run: ProcessingRun | None = lec.runs[-1] if lec.runs else None
    lessons = db.query(Lesson).filter_by(lecture_id=lec.id).order_by(Lesson.version.desc()).all()
    return {
        "lecture_id": lec.id, "title": lec.title, "status": lec.status,
        "run": run and {"id": run.id, "status": run.status, "current_stage": run.current_stage, "error": run.error,
                        "stages": [{"stage": s.stage, "status": s.status, "provider": s.provider} for s in run.stages]},
        "lessons": [{"id": l.id, "version": l.version, "status": l.status, "url": f"/lessons/{l.id}"} for l in lessons],
    }


@api.get("/lessons/{lesson_id}/package")
def api_lesson_package(lesson_id: str, p: Principal = Depends(api_principal), db: Session = Depends(get_db)):
    """Frontend embedding contract: the full LessonPackage JSON (schema: pipeline/contracts.py::LessonPackage)."""
    les = db.get(Lesson, lesson_id)
    if not les or not p.can_access(les.institution_id):
        raise HTTPException(404)
    run = db.get(ProcessingRun, les.run_id)
    path = package_path(run)
    if not path.exists():
        raise HTTPException(409, "Package not produced yet for this lesson version")
    return FileResponse(path, media_type="application/json")


@api.get("/catalog")
def api_catalog(course_code: str | None = None, subject: str | None = None, q: str | None = None,
                status: str | None = None, p: Principal = Depends(api_principal), db: Session = Depends(get_db)):
    """Library catalogue: lectures with taxonomy and latest lesson, for listing/search in frontends."""
    if not p.institution_id and not p.is_super:
        raise HTTPException(403)
    query = db.query(Lecture).options(joinedload(Lecture.course))
    if not p.is_super:
        query = query.filter(Lecture.institution_id == p.institution_id)
    if course_code:
        query = query.join(Course).filter(Course.code == course_code)
    lectures = query.order_by(Lecture.recorded_on, Lecture.created_at).limit(1000).all()
    latest_of: dict[str, Lesson] = {}  # one query for all lessons instead of one per lecture
    for les in db.query(Lesson).filter(Lesson.lecture_id.in_([lec.id for lec in lectures])).order_by(Lesson.version):
        latest_of[les.lecture_id] = les
    items = []
    for lec in lectures:
        tax = lec.taxonomy or {}
        hay = " ".join([lec.title, *(tax.get("topics") or []), *(tax.get("keywords") or []), tax.get("subject", "")]).lower()
        if subject and subject.lower() not in (tax.get("subject") or "").lower():
            continue
        if q and q.lower() not in hay:
            continue
        latest = latest_of.get(lec.id)
        if status and (not latest or latest.status != status):
            continue
        items.append({
            "lecture_id": lec.id, "title": lec.title, "course_code": lec.course.code, "recorded_on": lec.recorded_on,
            "status": lec.status, "taxonomy": tax,
            "lesson": latest and {"id": latest.id, "version": latest.version, "status": latest.status,
                                  "package_url": f"/api/v1/lessons/{latest.id}/package", "preview_url": f"/lessons/{latest.id}"},
        })
    return {"count": len(items), "items": items}


class AskRequest(BaseModel):
    question: str = Field(min_length=3, max_length=1000)
    course_code: str | None = None


@api.post("/librarian/ask")
def api_librarian_ask(body: AskRequest, p: Principal = Depends(api_principal), db: Session = Depends(get_db)):
    """RAG librarian: answers only from this institution's lessons + scraped public pages, with citations."""
    return librarian_answer(db, p, body.question, body.course_code)


app.include_router(api)


@app.exception_handler(HTTPException)
async def _http_error(request: Request, exc: HTTPException):
    if request.url.path.startswith("/api/"):
        return JSONResponse({"error": {"status": exc.status_code, "message": exc.detail}}, status_code=exc.status_code)
    return HTMLResponse(f"<!doctype html><meta charset=utf-8><title>{exc.status_code}</title>"
                        f"<body style='font-family:system-ui;padding:40px;background:#f6f5f2'><h1>{exc.status_code}</h1>"
                        f"<p>{__import__('html').escape(str(exc.detail))}</p><p><a href='javascript:history.back()'>Go back</a></p>",
                        status_code=exc.status_code)
