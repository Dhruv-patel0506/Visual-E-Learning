"""Startup work, run once per process: on a normal server from the lifespan, on serverless hosting (where a fresh
instance may be woken by any request, including a WebSocket) by whichever request arrives first."""
from __future__ import annotations

import asyncio

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from .config import get_settings
from .database import SessionLocal, init_db
from .models import User
from .security import hash_password
from .services.model_router import router as model_router, unpriced_models

_done = False
_lock = asyncio.Lock()


async def bootstrap_admin() -> None:
    """The first platform admin. Concurrent instances can't create two (unique email, insert-or-skip)."""
    s = get_settings()
    async with SessionLocal() as db:
        if not (await db.execute(select(User.id).where(User.role == "admin"))).first():
            await db.execute(insert(User).values(
                email=s.bootstrap_admin_email.lower(), role="admin", active=True,
                password_hash=hash_password(s.bootstrap_admin_password)).on_conflict_do_nothing(index_elements=["email"]))
            await db.commit()


async def check_pricing() -> None:
    """Production refuses to run a model whose cost it can't compute: it would bypass institute budgets."""
    async with SessionLocal() as db:
        await model_router.refresh(db, max_age_s=0)
    if get_settings().env == "production" and (missing := unpriced_models(model_router)):
        raise RuntimeError("No price known for " + ", ".join(missing) + ": enter it in Admin -> Model routing "
                           "(or TUTOR_PRICE_OVERRIDES), or switch the task to a priced model.")


async def ensure_started() -> None:
    global _done
    if _done:
        return
    async with _lock:
        if not _done:
            await init_db()
            await check_pricing()
            await bootstrap_admin()
            _done = True
