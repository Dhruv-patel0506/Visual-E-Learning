"""Session auth for the admin panel, API-key auth for pipeline ingestion, and tenant scoping."""
from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request
from sqlalchemy import func
from sqlalchemy.orm import Session

from .db import get_db
from .models import AuditLog, Institution, User
from .services import audit, verify_password

ROLES_ADMIN = {"super_admin", "institution_admin", "teacher"}


class LoginRequired(Exception):
    pass


@dataclass
class Principal:
    user: User | None
    institution_id: str | None  # None => platform-wide (super_admin)
    via: str

    @property
    def is_super(self) -> bool:
        return bool(self.user and self.user.role == "super_admin")

    def can_access(self, institution_id: str) -> bool:
        return self.is_super or self.institution_id == institution_id

    def require(self, *roles: str) -> None:
        if self.via == "api_key" and "api" in roles:
            return
        if not self.user or self.user.role not in roles:
            raise HTTPException(403, "You do not have permission for this action")


def hash_api_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def new_api_key() -> str:
    return "vel_" + secrets.token_urlsafe(32)


def csrf_token(request: Request) -> str:
    tok = request.session.get("csrf")
    if not tok:
        tok = secrets.token_urlsafe(24)
        request.session["csrf"] = tok
    return tok


async def check_csrf(request: Request) -> None:
    form = await request.form()
    sent = str(form.get("csrf", ""))
    if not sent or not hmac.compare_digest(sent, request.session.get("csrf", "")):
        raise HTTPException(400, "Invalid or expired form token; reload the page and try again")


def user_allowed(db: Session, user: User | None) -> bool:
    """Active user whose institution (if any) is not suspended."""
    if not user or not user.is_active:
        return False
    inst = db.get(Institution, user.institution_id) if user.institution_id else None
    return inst is None or inst.status == "active"


LOGIN_WINDOW, LOGIN_MAX_FAILURES = timedelta(minutes=15), 10


def sign_in(request: Request, db: Session, email: str, password: str, *, roles: set[str]) -> tuple[User | None, str]:
    """Shared by admin and student logins: throttling, suspension, role check, session rotation, audit."""
    email = email.strip().lower()[:254]
    failures = db.query(AuditLog).filter(AuditLog.action == "auth.login_failed", AuditLog.actor_email == email,
                                         AuditLog.created_at > datetime.now(timezone.utc) - LOGIN_WINDOW).count()
    if failures >= LOGIN_MAX_FAILURES:
        return None, "Too many failed attempts. Try again in 15 minutes."
    user = db.query(User).filter(func.lower(User.email) == email).one_or_none()
    if not user_allowed(db, user) or not verify_password(password, user.password_hash) or user.role not in roles:
        db.add(AuditLog(action="auth.login_failed", actor_email=email))
        db.commit()
        return None, "Invalid email or password"
    request.session.clear()
    request.session["uid"] = user.id
    user.last_login_at = datetime.now(timezone.utc)
    audit(db, "auth.login", actor=user, institution_id=user.institution_id)
    db.commit()
    return user, ""


def current_admin(request: Request, db: Session = Depends(get_db)) -> Principal:
    uid = request.session.get("uid")
    user = db.get(User, uid) if uid else None
    if not user_allowed(db, user) or user.role not in ROLES_ADMIN:
        raise LoginRequired()
    return Principal(user=user, institution_id=user.institution_id, via="session")


def api_principal(request: Request, db: Session = Depends(get_db)) -> Principal:
    key = request.headers.get("x-api-key")
    if key:
        digest = hash_api_key(key)
        for inst in db.query(Institution).filter_by(status="active").all():
            if hmac.compare_digest((inst.settings or {}).get("api_key_sha256", ""), digest):
                return Principal(user=None, institution_id=inst.id, via="api_key")
        raise HTTPException(401, "Invalid API key")
    uid = request.session.get("uid")
    user = db.get(User, uid) if uid else None
    if not user_allowed(db, user):
        raise HTTPException(401, "Authentication required (session or X-API-Key)")
    return Principal(user=user, institution_id=user.institution_id, via="session")
