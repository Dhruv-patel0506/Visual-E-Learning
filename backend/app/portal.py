"""Student portal (/learn): sign-in, my library, lessons with server-side progress, the paid librarian, payments."""
from __future__ import annotations

import json
import logging
from pathlib import Path

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .auth import LoginRequired, Principal, check_csrf, csrf_token, sign_in, user_allowed
from .db import get_db
from .models import Course, Enrollment, Lecture, Lesson, LessonProgress, Plan, User
from .payments import PaymentError, active_subscription, complete_payment, get_provider, has_feature, start_checkout
from .pipeline.contracts import LessonSpec
from .renderer.render import render_lesson
from .services import audit

log = logging.getLogger(__name__)
router = APIRouter(prefix="/learn")
hooks = APIRouter(prefix="/api/v1/payments")
templates = Jinja2Templates(directory=str(Path(__file__).parent / "portal_templates"))
templates.env.filters["inr"] = lambda paise: f"₹{paise / 100:,.0f}" if paise % 100 == 0 else f"₹{paise / 100:,.2f}"


class StudentLogin(LoginRequired):
    pass


def current_student(request: Request, db: Session = Depends(get_db)) -> User:
    uid = request.session.get("uid")
    user = db.get(User, uid) if uid else None
    if not user_allowed(db, user) or user.role != "student":
        raise StudentLogin()
    return user


def can_view_lesson(db: Session, user: User | None, les: Lesson) -> bool:
    """Drafts: staff of the institution. Published: staff, or students enrolled in the lesson's course."""
    if not user_allowed(db, user):
        return False
    if user.role == "super_admin":
        return True
    if user.institution_id != les.institution_id:
        return False
    if user.role != "student":
        return True
    course_id = db.get(Lecture, les.lecture_id).course_id
    return les.status == "published" and db.query(Enrollment).filter_by(user_id=user.id, course_id=course_id).first() is not None


def page(request: Request, name: str, user: User | None, **ctx) -> HTMLResponse:
    return templates.TemplateResponse(request, name, {"me": user, "csrf": csrf_token(request), **ctx})


# ------------------------------------------------------------------------------ sign-in
@router.get("/login", response_class=HTMLResponse)
def login_form(request: Request):
    return page(request, "login.html", None, error=None)


@router.post("/login")
async def login(request: Request, email: str = Form(...), password: str = Form(...), db: Session = Depends(get_db)):
    await check_csrf(request)
    user, error = sign_in(request, db, email, password, roles={"student"})
    return RedirectResponse("/learn", status_code=303) if user else page(request, "login.html", None, error=error)


@router.post("/logout")
async def logout(request: Request):
    await check_csrf(request)
    request.session.clear()
    return RedirectResponse("/learn/login", status_code=303)


# ------------------------------------------------------------------------------ library
@router.get("", response_class=HTMLResponse)
def library(request: Request, q: str = "", me: User = Depends(current_student), db: Session = Depends(get_db)):
    course_ids = [e.course_id for e in db.query(Enrollment).filter_by(user_id=me.id)]
    courses = db.query(Course).filter(Course.id.in_(course_ids)).order_by(Course.title).all() if course_ids else []
    lectures = db.query(Lecture).filter(Lecture.course_id.in_(course_ids)).all() if course_ids else []
    lec_by_id = {lec.id: lec for lec in lectures}
    latest: dict[str, Lesson] = {}
    for les in (db.query(Lesson).filter(Lesson.lecture_id.in_(list(lec_by_id)), Lesson.status == "published")
                .order_by(Lesson.version)):
        latest[les.lecture_id] = les  # newest published version wins
    done: dict[str, int] = {}
    for p in db.query(LessonProgress).filter_by(user_id=me.id):
        done[p.lesson_id] = done.get(p.lesson_id, 0) + 1
    shelves = []
    for c in courses:
        items = []
        for lec in sorted((x for x in lectures if x.course_id == c.id), key=lambda x: (x.recorded_on or "", x.title)):
            les = latest.get(lec.id)
            tax = lec.taxonomy or {}
            hay = " ".join([lec.title, les.title if les else "", *(tax.get("topics") or []), *(tax.get("keywords") or [])])
            if not les or (q and q.lower() not in hay.lower()):
                continue
            total = max(1, len(les.topics or []))
            items.append({"lesson": les, "lecture": lec, "topics": (tax.get("topics") or les.topics or [])[:4],
                          "pct": min(100, round(100 * done.get(les.id, 0) / total))})
        shelves.append({"course": c, "lessons": items})
    sub = active_subscription(db, me, "librarian")
    return page(request, "library.html", me, shelves=shelves, q=q, sub=sub)


@router.get("/lessons/{lesson_id}", response_class=HTMLResponse)
def lesson(lesson_id: str, me: User = Depends(current_student), db: Session = Depends(get_db)):
    les = db.get(Lesson, lesson_id)
    if not les or not can_view_lesson(db, me, les) or not Path(les.spec_path).exists():
        raise HTTPException(404)
    spec = LessonSpec.model_validate_json(Path(les.spec_path).read_text("utf-8"))
    return HTMLResponse(render_lesson(spec, lesson_id=les.id, portal={
        "home_url": "/learn", "progress_url": f"/learn/progress/{les.id}", "ask_url": f"/learn/ask/{les.id}",
        "plans_url": "/learn/plans"}))


class ProgressIn(BaseModel):
    module_id: str = Field(min_length=1, max_length=60)


@router.post("/progress/{lesson_id}")
def progress(lesson_id: str, body: ProgressIn, me: User = Depends(current_student), db: Session = Depends(get_db)):
    les = db.get(Lesson, lesson_id)
    if not les or not can_view_lesson(db, me, les):
        raise HTTPException(404)
    if not db.query(LessonProgress).filter_by(user_id=me.id, lesson_id=les.id, module_id=body.module_id).first():
        db.add(LessonProgress(institution_id=les.institution_id, user_id=me.id, lesson_id=les.id, module_id=body.module_id))
        db.commit()
    return {"ok": True}


class AskIn(BaseModel):
    question: str = Field(min_length=3, max_length=1000)


@router.post("/ask/{lesson_id}")
def ask(lesson_id: str, body: AskIn, me: User = Depends(current_student), db: Session = Depends(get_db)):
    from .admin.routes import librarian_answer  # shared with the admin page and the API

    les = db.get(Lesson, lesson_id)
    if not les or not can_view_lesson(db, me, les):
        raise HTTPException(404)
    if not has_feature(db, me, "librarian"):
        return JSONResponse({"error": {"status": 402, "message": "The librarian needs an active library plan"}}, 402)
    course = db.get(Course, db.get(Lecture, les.lecture_id).course_id)
    return librarian_answer(db, Principal(user=me, institution_id=me.institution_id, via="session"), body.question,
                            course.code)


# ------------------------------------------------------------------------------ plans & payments
@router.get("/plans", response_class=HTMLResponse)
def plans(request: Request, me: User = Depends(current_student), db: Session = Depends(get_db)):
    rows = db.query(Plan).filter_by(active=True).order_by(Plan.price_paise).all()
    return page(request, "plans.html", me, plans=rows, sub=active_subscription(db, me, "librarian"),
                flash=request.session.pop("flash", None))


@router.post("/checkout", response_class=HTMLResponse)
async def checkout(request: Request, plan_code: str = Form(...), me: User = Depends(current_student),
                   db: Session = Depends(get_db)):
    await check_csrf(request)
    plan = db.query(Plan).filter_by(code=plan_code, active=True).one_or_none()
    if not plan:
        raise HTTPException(404, "Plan not found")
    try:
        pay, order = start_checkout(db, me, plan, get_provider())
    except PaymentError as e:
        log.warning("Checkout failed: %s", e)
        raise HTTPException(503, "Payments are not available right now. Please try again later.") from e
    audit(db, "payment.checkout_started", actor=me, institution_id=me.institution_id, target_type="payment",
          target_id=pay.id, details={"plan": plan.code, "amount_paise": plan.price_paise})
    db.commit()
    return page(request, "checkout.html", me, plan=plan, order=order.checkout,
                prefill={"email": me.email, "name": me.name})


@router.post("/checkout/verify")
async def verify(request: Request, order_id: str = Form(...), payment_id: str = Form(...), signature: str = Form(...),
                 me: User = Depends(current_student), db: Session = Depends(get_db)):
    await check_csrf(request)
    from .models import Payment

    pay = db.query(Payment).filter_by(provider_order_id=order_id, user_id=me.id).one_or_none()
    try:
        ok = pay is not None and get_provider().verify_checkout(order_id, payment_id, signature)
    except PaymentError:
        ok = False
    if not ok:
        audit(db, "payment.verification_failed", actor=me, institution_id=me.institution_id, details={"order": order_id[:100]})
        db.commit()
        raise HTTPException(400, "Payment could not be verified. If money was taken, it will be confirmed automatically.")
    sub = complete_payment(db, order_id, payment_id)
    audit(db, "payment.paid", actor=me, institution_id=me.institution_id, target_type="subscription", target_id=sub.id)
    db.commit()
    request.session["flash"] = "Payment received — the librarian is unlocked. 🎉"
    return RedirectResponse("/learn/plans", status_code=303)


@hooks.post("/razorpay/webhook")
async def razorpay_webhook(request: Request, db: Session = Depends(get_db)):
    """Backup path: activates the plan even if the student closed the tab before the redirect."""
    body = await request.body()
    try:
        provider = get_provider()
    except PaymentError:
        raise HTTPException(503) from None
    if provider.name != "razorpay" or not provider.verify_webhook(body, request.headers.get("x-razorpay-signature", "")):
        raise HTTPException(400, "Invalid signature")
    event = json.loads(body)
    if event.get("event") in ("payment.captured", "order.paid"):
        entity = event["payload"]["payment"]["entity"]
        try:
            sub = complete_payment(db, entity["order_id"], entity["id"])
            audit(db, "payment.paid_webhook", institution_id=sub.institution_id, target_type="subscription", target_id=sub.id)
            db.commit()
        except PaymentError:
            log.warning("Webhook for unknown order %s", entity.get("order_id"))
    return {"ok": True}
