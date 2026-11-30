"""FastAPI app: auth, rate limiting, live tutor WebSocket, Teacher's Workbench and admin APIs."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .database import SessionLocal, get_db, init_db
from .models import Course, User
from .routers import admin, learn, workbench, ws_tutor
from .services.model_router import router as model_router, unpriced_models
from .security import Principal, client_key, current, hash_password, issue_token, limiter, verify_password

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
settings = get_settings()


async def bootstrap_admin() -> None:
    async with SessionLocal() as db:
        if not (await db.execute(select(User).where(User.role == "admin"))).first():
            db.add(User(email=settings.bootstrap_admin_email.lower(), role="admin",
                        password_hash=hash_password(settings.bootstrap_admin_password)))
            await db.commit()


async def fail_interrupted_builds() -> None:
    """Course builds run inside the API process; after a restart any build still marked "generating" is dead.
    shortcut: correct for one API process (the Docker image runs one). With several, a stale build is still
    replaced after an hour by the upload endpoint's STALE_BUILD check."""
    async with SessionLocal() as db:
        await db.execute(update(Course).where(Course.status == "generating").values(
            status="failed", error="Interrupted by a server restart; upload again to rebuild", build_started_at=None))
        await db.commit()


async def check_pricing() -> None:
    """Production refuses to run a model whose cost it can't compute: it would bypass institute budgets."""
    async with SessionLocal() as db:
        await model_router.refresh(db, max_age_s=0)
    if settings.env == "production" and (missing := unpriced_models(model_router)):
        raise RuntimeError("No price known for " + ", ".join(missing) + ": enter it in Admin -> Model routing "
                           "(or TUTOR_PRICE_OVERRIDES), or switch the task to a priced model.")


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_db()
    await check_pricing()
    await fail_interrupted_builds()
    await bootstrap_admin()
    yield


app = FastAPI(title="AI Tutor Platform", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_origin_regex=r"^app://[^/]*$", allow_credentials=False,
                   allow_methods=["*"], allow_headers=["Authorization", "Content-Type"])


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    if request.url.path != "/health" and not await limiter.allow(*client_key(request)):
        return JSONResponse({"detail": "Too many requests"}, status_code=429)
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    return resp


Path(settings.media_dir).mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=settings.media_dir), name="media")
app.include_router(ws_tutor.router)
app.include_router(workbench.router)
app.include_router(admin.router)
app.include_router(learn.router)


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


@app.post("/auth/login")
async def login(body: LoginIn, db: AsyncSession = Depends(get_db)) -> dict:
    if not await limiter.allow(f"login:{body.email.strip().lower()}", settings.login_limit_per_minute):
        raise HTTPException(429, "Too many sign-in attempts for this account; wait a minute")
    user = (await db.execute(select(User).where(func.lower(User.email) == body.email.strip().lower()))).scalar_one_or_none()
    if not user or not user.active or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, "Invalid email or password")
    return {"token": issue_token(user), "role": user.role, "email": user.email,
            "institute_id": str(user.institute_id) if user.institute_id else None}


@app.get("/me")
async def me(p: Principal = Depends(current)) -> dict:
    return {"email": p.user.email, "role": p.user.role,
            "institute_id": str(p.institute_id) if p.institute_id else None}


@app.get("/health")
async def health() -> dict:
    return {"ok": True}
