"""FastAPI app: auth, rate limiting, live tutor WebSocket, Teacher's Workbench and admin APIs."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .database import get_db
from .models import User
from .routers import admin, learn, workbench, ws_tutor
from .services import voice_tts
from .security import Principal, client_key, current, issue_token, limiter, verify_password
from .startup import ensure_started

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    if not settings.serverless:  # a server refuses to start broken; serverless starts lazily (see rate_limit)
        await ensure_started()
    yield


app = FastAPI(title="AI Tutor Platform", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_origin_regex=r"^app://[^/]*$", allow_credentials=False,
                   allow_methods=["*"], allow_headers=["Authorization", "Content-Type"])


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    if request.url.path != "/health":
        try:
            await ensure_started()  # serverless: the lifespan may not have run in this instance
        except Exception as e:  # noqa: BLE001 - e.g. no database configured yet; /health keeps answering
            logging.getLogger(__name__).exception("Startup failed")
            return JSONResponse({"detail": f"Server isn't ready: {type(e).__name__}: {str(e)[:200]}"}, status_code=503)
    if request.url.path != "/health" and not await limiter.allow(*client_key(request)):
        return JSONResponse({"detail": "Too many requests"}, status_code=429)
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    return resp


@app.get("/media/{key:path}")
async def media(key: str) -> Response:
    """Narration audio (content-addressed, so it never changes: cached forever by browsers and CDNs)."""
    found = await voice_tts.store().get(key)
    if not found:
        raise HTTPException(404, "Not found")
    data, content_type = found
    return Response(data, media_type=content_type, headers={"Cache-Control": "public, max-age=31536000, immutable"})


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


@app.get("/")
async def root() -> dict:
    """The bare address: say what this is (it is an API, not a website)."""
    return {"service": "AI Tutor server", "status": "running",
            "how_to_use": "Enter this address as 'Server' on the AI Tutor desktop app's sign-in screen."}


@app.get("/health")
async def health() -> dict:
    return {"ok": True}
