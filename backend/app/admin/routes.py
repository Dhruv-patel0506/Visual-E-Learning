"""Server-rendered admin panel: institutions, courses, users, lectures/pipeline, lesson library, audit."""
from __future__ import annotations

import json
import re
import secrets
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..auth import ROLES_ADMIN, Principal, check_csrf, csrf_token, current_admin, hash_api_key, new_api_key, sign_in
from ..config import get_settings
from ..db import get_db
from ..lectures import create_lecture, requeue, stream_to_disk
from .. import dataset, librarian
from ..models import (
    AuditLog, Course, Enrollment, Institution, KnowledgeChunk, Lecture, Lesson, Payment, Plan, ProcessingRun,
    ResearchSource, UsageEvent, User, WebDocument,
)
from ..pipeline.orchestrator import STAGES, artifact_json
from ..providers.llm import anthropic_available, get_llm
from ..services import audit, hash_password

router = APIRouter(prefix="/admin")
templates = Jinja2Templates(directory=str(Path(__file__).parent / "templates"))
_TZ = ZoneInfo(get_settings().display_timezone)
# stored times are UTC (SQLite returns them without tzinfo); show them in the institution's local time
templates.env.filters["dt"] = lambda d: (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(_TZ).strftime(
    "%d %b %Y %H:%M") if d else "—"
templates.env.filters["pretty"] = lambda o: json.dumps(o, indent=2, ensure_ascii=False)


def page(request: Request, name: str, p: Principal | None, **ctx) -> HTMLResponse:
    return templates.TemplateResponse(request, name, {"me": p.user if p else None, "p": p, "csrf": csrf_token(request), **ctx})


def scoped(q, model, p: Principal):
    return q if p.is_super else q.filter(model.institution_id == p.institution_id)


def back(url: str, msg: str = "", request: Request | None = None) -> RedirectResponse:
    if request is not None and msg:
        request.session["flash"] = msg
    return RedirectResponse(url, status_code=303)


# ------------------------------------------------------------------------------ auth
@router.get("/login", response_class=HTMLResponse)
def login_form(request: Request):
    return page(request, "login.html", None, error=None)


@router.post("/login")
async def login(request: Request, email: str = Form(...), password: str = Form(...), db: Session = Depends(get_db)):
    await check_csrf(request)
    user, error = sign_in(request, db, email, password, roles=ROLES_ADMIN)
    return back("/admin") if user else page(request, "login.html", None, error=error)


@router.post("/logout")
async def logout(request: Request):
    await check_csrf(request)
    request.session.clear()
    return back("/admin/login")


# ------------------------------------------------------------------------------ dashboard
@router.get("", response_class=HTMLResponse)
def dashboard(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    def count(model, **f):
        return scoped(db.query(model), model, p).filter_by(**f).count()

    runs = scoped(db.query(ProcessingRun), ProcessingRun, p).order_by(ProcessingRun.created_at.desc()).limit(12).all()
    usage = dict(scoped(db.query(UsageEvent.meter, func.sum(UsageEvent.quantity)), UsageEvent, p).group_by(UsageEvent.meter).all())
    stats = {
        "institutions": db.query(Institution).count() if p.is_super else 1,
        "courses": count(Course), "lectures": count(Lecture), "lessons": count(Lesson),
        "published": count(Lesson, status="published"), "queued": count(ProcessingRun, status="queued"),
        "running": count(ProcessingRun, status="running"), "failed": count(ProcessingRun, status="failed"),
    }
    return page(request, "dashboard.html", p, stats=stats, runs=runs, usage=usage, provider=provider_status())


def provider_status() -> dict:
    s = get_settings()
    try:
        import faster_whisper  # noqa: F401
        asr = True
    except ImportError:
        asr = False
    return {"llm_mode": s.llm_provider, "llm_model": s.llm_model, "anthropic_key": anthropic_available(),
            "research": s.research_provider, "asr_installed": asr, "asr_model": s.asr_model,
            "effective": "Claude (" + s.llm_model + ")" if anthropic_available() and s.llm_provider != "offline" else "Offline baseline"}


# ------------------------------------------------------------------------------ institutions
@router.get("/institutions", response_class=HTMLResponse)
def institutions(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    p.require("super_admin")
    rows = db.query(Institution).order_by(Institution.created_at.desc()).all()
    return page(request, "institutions.html", p, rows=rows, new_key=request.session.pop("new_key", None))


@router.post("/institutions")
async def create_institution(request: Request, name: str = Form(...), slug: str = Form(...), plan: str = Form("pilot"),
                             p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin")
    slug = re.sub(r"[^a-z0-9-]", "-", slug.lower()).strip("-")[:80]
    if not slug or db.query(Institution).filter_by(slug=slug).first():
        return back("/admin/institutions", "Slug is empty or already taken", request)
    inst = Institution(name=name.strip()[:200], slug=slug, plan=plan)
    db.add(inst)
    db.flush()
    audit(db, "institution.created", actor=p.user, institution_id=inst.id, target_type="institution", target_id=inst.id)
    db.commit()
    return back("/admin/institutions", f"Institution {inst.name} created", request)


@router.post("/institutions/{iid}/api-key")
async def rotate_api_key(iid: str, request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin")
    inst = db.get(Institution, iid)
    if not inst or not p.can_access(inst.id):
        raise HTTPException(404)
    key = new_api_key()
    inst.settings = {**(inst.settings or {}), "api_key_sha256": hash_api_key(key), "api_key_hint": key[-4:]}
    audit(db, "institution.api_key_rotated", actor=p.user, institution_id=inst.id, target_type="institution", target_id=inst.id)
    db.commit()
    request.session["new_key"] = {"institution": inst.name, "key": key}
    return back("/admin/institutions" if p.is_super else "/admin/settings")


@router.post("/institutions/{iid}/status")
async def set_institution_status(iid: str, request: Request, status: str = Form(...), p: Principal = Depends(current_admin),
                                 db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin")
    inst = db.get(Institution, iid)
    if not inst or status not in ("active", "suspended"):
        raise HTTPException(404)
    inst.status = status
    audit(db, f"institution.{status}", actor=p.user, institution_id=inst.id, target_type="institution", target_id=inst.id)
    db.commit()
    return back("/admin/institutions", f"{inst.name} is now {status}", request)


# ------------------------------------------------------------------------------ courses
@router.get("/courses", response_class=HTMLResponse)
def courses(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    rows = scoped(db.query(Course), Course, p).order_by(Course.created_at.desc()).all()
    insts = db.query(Institution).all() if p.is_super else [db.get(Institution, p.institution_id)]
    counts = dict(db.query(Lecture.course_id, func.count()).group_by(Lecture.course_id).all())
    return page(request, "courses.html", p, rows=rows, insts=[i for i in insts if i], counts=counts)


@router.post("/courses")
async def create_course(request: Request, institution_id: str = Form(...), code: str = Form(...), title: str = Form(...),
                        subject: str = Form(""), level: str = Form(""), description: str = Form(""),
                        favourite_channels: str = Form(""), p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin", "teacher")
    if not p.can_access(institution_id) or not db.get(Institution, institution_id):
        raise HTTPException(403)
    code = re.sub(r"[^A-Za-z0-9_-]", "-", code.strip())[:40]
    if db.query(Course).filter_by(institution_id=institution_id, code=code).first():
        return back("/admin/courses", "Course code already exists for this institution", request)
    c = Course(institution_id=institution_id, code=code, title=title.strip()[:200], subject=subject.strip()[:120],
               level=level.strip()[:80], description=description.strip(),
               favourite_channels=[x.strip() for x in favourite_channels.split(",") if x.strip()][:10])
    db.add(c)
    db.flush()
    audit(db, "course.created", actor=p.user, institution_id=institution_id, target_type="course", target_id=c.id)
    db.commit()
    return back("/admin/courses", f"Course {c.title} created", request)


# ------------------------------------------------------------------------------ users
@router.post("/courses/{course_id}/enroll", response_class=HTMLResponse)
async def enroll(course_id: str, request: Request, emails: str = Form(...), create_missing: str = Form(""),
                 p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    """Enrol students by e-mail (one per line). Optionally create missing student accounts with one-time passwords."""
    await check_csrf(request)
    p.require("super_admin", "institution_admin", "teacher")
    course = db.get(Course, course_id)
    if not course or not p.can_access(course.institution_id):
        raise HTTPException(404)
    added, created, skipped = 0, [], []
    for raw in re.split(r"[\s,;]+", emails)[:1000]:
        email = raw.strip().lower()
        if not email:
            continue
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            skipped.append(f"{email[:60]} (not an e-mail)")
            continue
        user = db.query(User).filter(func.lower(User.email) == email).one_or_none()
        if user is None and create_missing:
            pw = secrets.token_urlsafe(9)
            user = User(email=email, role="student", institution_id=course.institution_id, password_hash=hash_password(pw))
            db.add(user)
            db.flush()
            created.append({"email": email, "password": pw})
        if user is None or user.role != "student" or user.institution_id != course.institution_id:
            skipped.append(f"{email} (no student account in this institution)")
            continue
        if not db.query(Enrollment).filter_by(user_id=user.id, course_id=course.id).first():
            db.add(Enrollment(institution_id=course.institution_id, user_id=user.id, course_id=course.id))
            added += 1
    audit(db, "course.enrolled", actor=p.user, institution_id=course.institution_id, target_type="course",
          target_id=course.id, details={"added": added, "created": len(created), "skipped": len(skipped)})
    db.commit()
    return page(request, "enrolled.html", p, course=course, added=added, created=created, skipped=skipped)


@router.get("/billing", response_class=HTMLResponse)
def billing(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    p.require("super_admin", "institution_admin")
    pays = scoped(db.query(Payment), Payment, p).order_by(Payment.created_at.desc()).limit(200).all()
    users = {u.id: u for u in db.query(User).filter(User.id.in_([x.user_id for x in pays]))} if pays else {}
    plans = db.query(Plan).order_by(Plan.price_paise).all()
    paid = [x for x in pays if x.status == "paid"]
    return page(request, "billing.html", p, pays=pays, users=users, plans=plans, plan_by_id={x.id: x for x in plans},
                revenue=sum(x.amount_paise for x in paid), paid_count=len(paid), provider=get_settings().payment_provider)


@router.post("/billing/plans")
async def save_plan(request: Request, code: str = Form(...), name: str = Form(...), price_rupees: float = Form(...),
                    period_days: int = Form(...), active: str = Form(""), p: Principal = Depends(current_admin),
                    db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin")
    code = re.sub(r"[^A-Z0-9-]", "-", code.upper())[:40]
    if not code or price_rupees < 1 or not 1 <= period_days <= 3660:
        return back("/admin/billing", "Plan needs a code, a price of at least ₹1 and 1-3660 days", request)
    plan = db.query(Plan).filter_by(code=code).one_or_none() or Plan(code=code, features=["librarian"])
    plan.name, plan.price_paise, plan.period_days, plan.active = name[:120], round(price_rupees * 100), period_days, bool(active)
    db.add(plan)
    audit(db, "plan.saved", actor=p.user, details={"code": code, "price_paise": plan.price_paise, "active": plan.active})
    db.commit()
    return back("/admin/billing", f"Plan {code} saved", request)


@router.get("/training", response_class=HTMLResponse)
def training(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    p.require("super_admin", "institution_admin")
    insts = db.query(Institution).all() if p.is_super else [db.get(Institution, p.institution_id)]
    stats = dataset.collection_stats(db)
    return page(request, "training.html", p, insts=insts, stats=stats, exports=dataset.list_exports() if p.is_super else [],
                flash_export=request.session.pop("export", None))


@router.post("/training/consent/{iid}")
async def training_consent(iid: str, request: Request, consent: str = Form(""), p: Principal = Depends(current_admin),
                           db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin")
    inst = db.get(Institution, iid)
    if not inst or not p.can_access(inst.id):
        raise HTTPException(404)
    inst.settings = {**(inst.settings or {}), "training_consent": bool(consent)}
    audit(db, "training.consent_" + ("given" if consent else "withdrawn"), actor=p.user, institution_id=inst.id)
    db.commit()
    return back("/admin/training", f"Training consent {'given' if consent else 'withdrawn'} for {inst.name}", request)


@router.post("/training/export")
async def training_export(request: Request, include_baseline: str = Form(""), p: Principal = Depends(current_admin),
                          db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin")
    manifest = dataset.export_dataset(db, include_baseline=bool(include_baseline))
    audit(db, "training.dataset_exported", actor=p.user, details={"version": manifest["version"], "counts": manifest["counts"]})
    db.commit()
    request.session["export"] = manifest["version"]
    return back("/admin/training")


@router.get("/users", response_class=HTMLResponse)
def users(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    p.require("super_admin", "institution_admin")
    q = db.query(User) if p.is_super else db.query(User).filter(User.institution_id == p.institution_id)
    insts = db.query(Institution).all() if p.is_super else [db.get(Institution, p.institution_id)]
    return page(request, "users.html", p, rows=q.order_by(User.created_at.desc()).all(), insts=[i for i in insts if i])


@router.post("/users")
async def create_user(request: Request, email: str = Form(...), name: str = Form(""), role: str = Form(...),
                      password: str = Form(...), institution_id: str = Form(""), p: Principal = Depends(current_admin),
                      db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin")
    allowed = {"institution_admin", "teacher", "student"} | ({"super_admin"} if p.is_super else set())
    if role not in allowed:
        raise HTTPException(403, "You cannot assign that role")
    inst_id = institution_id or None
    if role != "super_admin":
        if not inst_id or not p.can_access(inst_id):
            raise HTTPException(403, "Pick an institution you manage")
    else:
        inst_id = None
    if len(password) < 10:
        return back("/admin/users", "Password must be at least 10 characters", request)
    if db.query(User).filter(func.lower(User.email) == email.strip().lower()).first():
        return back("/admin/users", "Email already registered", request)
    u = User(email=email.strip().lower(), name=name.strip(), role=role, institution_id=inst_id, password_hash=hash_password(password))
    db.add(u)
    db.flush()
    audit(db, "user.created", actor=p.user, institution_id=inst_id, target_type="user", target_id=u.id, details={"role": role})
    db.commit()
    return back("/admin/users", f"User {u.email} created", request)


@router.post("/users/{uid}/toggle")
async def toggle_user(uid: str, request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin")
    u = db.get(User, uid)
    if not u or (not p.is_super and u.institution_id != p.institution_id) or u.id == p.user.id:
        raise HTTPException(403)
    u.is_active = not u.is_active
    audit(db, "user.activated" if u.is_active else "user.deactivated", actor=p.user, institution_id=u.institution_id,
          target_type="user", target_id=u.id)
    db.commit()
    return back("/admin/users")


# ------------------------------------------------------------------------------ lectures & pipeline
@router.get("/lectures", response_class=HTMLResponse)
def lectures(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    rows = scoped(db.query(Lecture), Lecture, p).order_by(Lecture.created_at.desc()).limit(300).all()
    return page(request, "lectures.html", p, rows=rows)


@router.get("/lectures/new", response_class=HTMLResponse)
def new_lecture(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    cs = scoped(db.query(Course), Course, p).order_by(Course.title).all()
    return page(request, "lecture_new.html", p, courses=cs, provider=provider_status())


@router.post("/lectures")
async def submit_lecture(request: Request, course_id: str = Form(...), title: str = Form(""), input_kind: str = Form(...),
                         mode: str = Form("authentic"), language_hint: str = Form("auto"), text: str = Form(""),
                         file: UploadFile | None = File(None), p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin", "teacher")
    course = db.get(Course, course_id)
    if not course or not p.can_access(course.institution_id):
        raise HTTPException(404, "Course not found")
    lec, _ = await create_lecture(db, course=course, title=title, input_kind=input_kind, mode=mode,
                                  language_hint=language_hint, text=text, upload=file, actor=p.user)
    return back(f"/admin/lectures/{lec.id}", "Queued for processing — this page refreshes while it runs", request)


def _lecture_or_404(db: Session, lid: str, p: Principal) -> Lecture:
    lec = db.get(Lecture, lid)
    if not lec or not p.can_access(lec.institution_id):
        raise HTTPException(404)
    return lec


@router.get("/lectures/{lid}", response_class=HTMLResponse)
def lecture_detail(lid: str, request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    lec = _lecture_or_404(db, lid, p)
    lessons = db.query(Lesson).filter_by(lecture_id=lec.id).order_by(Lesson.version.desc()).all()
    run = lec.runs[-1] if lec.runs else None
    analytics = artifact_json(run, "analyze") if run else None
    return page(request, "lecture_detail.html", p, lec=lec, run=run, lessons=lessons, stages=STAGES,
                live=bool(run and run.status in ("queued", "running")), analytics=analytics)


@router.get("/import", response_class=HTMLResponse)
def import_form(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    p.require("super_admin", "institution_admin", "teacher")
    insts = db.query(Institution).all() if p.is_super else [db.get(Institution, p.institution_id)]
    return page(request, "import.html", p, insts=[i for i in insts if i], report=request.session.pop("import_report", None))


@router.post("/import")
async def import_upload(request: Request, institution_id: str = Form(...), course_code: str = Form(""),
                        mode: str = Form("authentic"), files: list[UploadFile] = File(...),
                        p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    """Upload a whole batch (many transcripts + optional _batch.json) in one go."""
    await check_csrf(request)
    p.require("super_admin", "institution_admin", "teacher")
    inst = db.get(Institution, institution_id)
    if not inst or not p.can_access(inst.id):
        raise HTTPException(403)
    import tempfile

    from ..importer import PREFERENCE, import_batch

    s = get_settings()
    with tempfile.TemporaryDirectory(dir=s.storage_dir) as tmp:
        folder = Path(tmp) / "batch"
        folder.mkdir()
        remaining = s.max_upload_mb * 1024 * 1024  # limit applies to the whole batch
        for up in files[:500]:
            name = Path(up.filename or "").name
            if not name or (name != "_batch.json" and Path(name).suffix.lower() not in PREFERENCE):
                continue
            tmp, _, size = await stream_to_disk(up, folder, remaining)
            remaining -= size
            tmp.replace(folder / name)
        rep = import_batch(db, folder, institution=inst, course_code=course_code or None,
                           mode=mode if mode in ("authentic", "topic") else "authentic", actor=p.user)
        db.commit()
    request.session["import_report"] = {"course": rep.course_code, "queued": len(rep.queued), "skipped": rep.skipped}
    return back("/admin/import")


def librarian_answer(db: Session, p: Principal, question: str, course_code: str | None) -> dict:
    """Shared by the API and the admin page. Scope: caller's institution (+ public web passages)."""
    course_id = None
    if course_code:
        course = db.query(Course).filter_by(institution_id=p.institution_id, code=course_code).one_or_none()
        if not course:
            raise HTTPException(404, f"Course {course_code!r} not found in your institution")
        course_id = course.id
    a = librarian.ask(db, question, institution_id=p.institution_id, course_id=course_id, llm=get_llm())
    audit(db, "librarian.ask", actor=p.user, institution_id=p.institution_id,  # metering for future billing
          details={"mode": a.mode, "sources": len(a.sources), "input_tokens": a.usage.input_tokens,
                   "output_tokens": a.usage.output_tokens})
    db.commit()
    return {"question": a.question, "answer": a.answer, "mode": a.mode, "confidence": a.confidence,
            "abstained": a.abstained, "sources": a.sources}


@router.get("/librarian", response_class=HTMLResponse)
def librarian_page(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    courses = scoped(db.query(Course), Course, p).order_by(Course.title).all()
    chunks = db.query(KnowledgeChunk).filter(
        (KnowledgeChunk.institution_id == p.institution_id) | KnowledgeChunk.institution_id.is_(None)).count()
    return page(request, "librarian.html", p, courses=courses, result=None, chunks=chunks)


@router.post("/librarian", response_class=HTMLResponse)
async def librarian_ask(request: Request, question: str = Form(...), course_code: str = Form(""),
                        p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    await check_csrf(request)
    courses = scoped(db.query(Course), Course, p).order_by(Course.title).all()
    result = librarian_answer(db, p, question.strip()[:1000], course_code or None)
    return page(request, "librarian.html", p, courses=courses, result=result, chunks=None)


@router.get("/knowledge", response_class=HTMLResponse)
def knowledge(request: Request, q: str = "", p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    query = db.query(WebDocument)
    if q:
        like = f"%{q}%"
        query = query.filter((WebDocument.title.ilike(like)) | (WebDocument.url.ilike(like)))
    rows = query.order_by(WebDocument.fetched_at.desc()).limit(300).all()
    counts = dict(db.query(WebDocument.status, func.count()).group_by(WebDocument.status).all())
    return page(request, "knowledge.html", p, rows=rows, q=q, counts=counts)


@router.post("/lectures/{lid}/reprocess")
async def reprocess(lid: str, request: Request, resume: str = Form("0"), p: Principal = Depends(current_admin),
                    db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin", "teacher")
    lec = _lecture_or_404(db, lid, p)
    if lec.runs and lec.runs[-1].status in ("queued", "running"):
        return back(f"/admin/lectures/{lid}", "A run is already in progress", request)
    requeue(db, lec, p.user, resume=resume == "1")
    return back(f"/admin/lectures/{lid}", "Re-queued", request)


@router.get("/runs/{rid}/artifact/{stage}", response_class=HTMLResponse)
def artifact(rid: str, stage: str, request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    run = db.get(ProcessingRun, rid)
    if not run or not p.can_access(run.institution_id):
        raise HTTPException(404)
    data = artifact_json(run, stage)
    if data is None:
        raise HTTPException(404, "No artifact for this stage yet")
    return page(request, "artifact.html", p, run=run, stage=stage, data=data)


# ------------------------------------------------------------------------------ lesson library
@router.get("/lessons", response_class=HTMLResponse)
def lessons(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    rows = scoped(db.query(Lesson), Lesson, p).order_by(Lesson.created_at.desc()).all()
    lec = {l.id: l for l in db.query(Lecture).filter(Lecture.id.in_([r.lecture_id for r in rows])).all()} if rows else {}
    return page(request, "lessons.html", p, rows=rows, lectures=lec)


@router.post("/lessons/{lid}/status")
async def lesson_status(lid: str, request: Request, status: str = Form(...), p: Principal = Depends(current_admin),
                        db: Session = Depends(get_db)):
    await check_csrf(request)
    p.require("super_admin", "institution_admin", "teacher")
    les = db.get(Lesson, lid)
    if not les or not p.can_access(les.institution_id) or status not in ("in_review", "published", "archived"):
        raise HTTPException(404)
    les.status = status
    les.published_at = datetime.now(timezone.utc) if status == "published" else les.published_at
    lec = db.get(Lecture, les.lecture_id)
    if status == "published":
        lec.status = "published"
    audit(db, f"lesson.{status}", actor=p.user, institution_id=les.institution_id, target_type="lesson", target_id=les.id)
    db.commit()
    return back(request.headers.get("referer") or "/admin/lessons", f"Lesson marked {status.replace('_', ' ')}", request)


# ------------------------------------------------------------------------------ audit & settings
@router.get("/audit", response_class=HTMLResponse)
def audit_log(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    p.require("super_admin", "institution_admin")
    q = db.query(AuditLog) if p.is_super else db.query(AuditLog).filter(AuditLog.institution_id == p.institution_id)
    return page(request, "audit.html", p, rows=q.order_by(AuditLog.created_at.desc()).limit(500).all())


@router.get("/settings", response_class=HTMLResponse)
def settings_page(request: Request, p: Principal = Depends(current_admin), db: Session = Depends(get_db)):
    s = get_settings()
    inst = db.get(Institution, p.institution_id) if p.institution_id else None
    sources = scoped(db.query(ResearchSource), ResearchSource, p).count()
    return page(request, "settings.html", p, provider=provider_status(), s=s, inst=inst, sources=sources,
                new_key=request.session.pop("new_key", None))
