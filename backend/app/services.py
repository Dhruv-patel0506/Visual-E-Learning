"""Shared domain services: audit logging, password hashing, bootstrap."""
from __future__ import annotations

import bcrypt
from sqlalchemy.orm import Session

from .config import get_settings
from .models import AuditLog, User


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode()[:72], bcrypt.gensalt()).decode()


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode()[:72], hashed.encode())
    except ValueError:
        return False


def audit(db: Session, action: str, *, actor: User | None = None, institution_id: str | None = None,
          target_type: str = "", target_id: str = "", details: dict | None = None) -> None:
    db.add(AuditLog(actor_id=actor.id if actor else None, actor_email=actor.email if actor else "system",
                    institution_id=institution_id, action=action, target_type=target_type, target_id=target_id,
                    details=details or {}))


def ensure_bootstrap_admin(db: Session) -> None:
    if db.query(User).filter_by(role="super_admin").first():
        return
    s = get_settings()
    db.add(User(email=s.admin_email.lower(), name="Platform Owner", role="super_admin",
                password_hash=hash_password(s.admin_password)))
    audit(db, "user.bootstrap_admin_created", details={"email": s.admin_email})
