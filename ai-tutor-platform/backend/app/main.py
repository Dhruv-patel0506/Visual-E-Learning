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
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .database import SessionLocal, get_db, init_db
from .models import User
from .routers import admin, workbench, ws_tutor
from .security import Principal, client_key, current, hash_password, issue_token, limiter, verify_password

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
settings = get_settings()


async def bootstrap_admin() -> None:
    async with SessionLocal() as db:
        if not (await db.execute(select(User).where(User.role == "admin"))).first():
            db.add(User(email=settings.bootstrap_admin_email.lower(), role="admin",
                        password_hash=hash_password(settings.bootstrap_admin_password)))
            await db.commit()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_db()
    await bootstrap_admin()
    yield


app = FastAPI(title="AI Tutor Platform", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_origin_regex=r"^app://[^/]*$", allow_credentials=False,
                   allow_methods=["*"], allow_headers=["Authorization", "Content-Type"])


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    if request.url.path not in ("/health",) and not await limiter.allow(client_key(request)):
        return JSONResponse({"detail": "Too many requests"}, status_code=429)
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    return resp


Path(settings.media_dir).mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=settings.media_dir), name="media")
app.include_router(ws_tutor.router)
app.include_router(workbench.router)
app.include_router(admin.router)


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


@app.post("/auth/login")
async def login(body: LoginIn, db: AsyncSession = Depends(get_db)) -> dict:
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
