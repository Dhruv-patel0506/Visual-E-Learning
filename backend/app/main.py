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
from sqlalchemy.orm import Session
from starlette.middleware.sessions import SessionMiddleware

from .admin.routes import router as admin_router
from .auth import LoginRequired, Principal, api_principal
from .config import get_settings
from .db import get_db, init_db, session_scope
from .lectures import create_lecture
from .models import Course, Lecture, Lesson, ProcessingRun, User
from .pipeline.contracts import LessonSpec
from .renderer.render import STATIC, render_lesson
from .services import ensure_bootstrap_admin

log = logging.getLogger("vel")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    with session_scope() as db:
        ensure_bootstrap_admin(db)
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


@app.exception_handler(LoginRequired)
async def _login_required(request: Request, _: LoginRequired):
    return RedirectResponse(f"/admin/login", status_code=303)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp: Response = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return resp


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/admin")


# ------------------------------------------------------------------------------ lesson viewer
def _lesson_for_viewer(db: Session, lesson_id: str, request: Request) -> Lesson:
    les = db.get(Lesson, lesson_id)
    if not les:
        raise HTTPException(404)
    if les.status != "published":  # drafts only for staff of that institution
        uid = request.session.get("uid")
        user = db.get(User, uid) if uid else None
        if not user or user.role == "student" or (user.role != "super_admin" and user.institution_id != les.institution_id):
            raise HTTPException(404)
    return les


@app.get("/lessons/{lesson_id}", response_class=HTMLResponse)
def view_lesson(lesson_id: str, request: Request, db: Session = Depends(get_db)):
    les = _lesson_for_viewer(db, lesson_id, request)
    return HTMLResponse(Path(les.html_path).read_text("utf-8"))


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


app.include_router(api)


@app.exception_handler(HTTPException)
async def _http_error(request: Request, exc: HTTPException):
    if request.url.path.startswith("/api/"):
        return JSONResponse({"error": {"status": exc.status_code, "message": exc.detail}}, status_code=exc.status_code)
    return HTMLResponse(f"<!doctype html><meta charset=utf-8><title>{exc.status_code}</title>"
                        f"<body style='font-family:system-ui;padding:40px;background:#f6f5f2'><h1>{exc.status_code}</h1>"
                        f"<p>{__import__('html').escape(str(exc.detail))}</p><p><a href='javascript:history.back()'>Go back</a></p>",
                        status_code=exc.status_code)
