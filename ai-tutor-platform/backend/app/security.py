"""JWT auth (desktop app holds only a user token; all provider keys stay on the server) and rate limiting."""
from __future__ import annotations

import time
import uuid
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .database import get_db
from .models import Institute, User

bearer = HTTPBearer(auto_error=False)


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode()[:72], bcrypt.gensalt()).decode()


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode()[:72], hashed.encode())
    except ValueError:
        return False


def issue_token(user: User) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    return jwt.encode({"sub": str(user.id), "role": user.role, "iat": now,
                       "exp": now + timedelta(minutes=s.jwt_ttl_minutes)}, s.jwt_secret, algorithm="HS256")


@dataclass
class Principal:
    user: User

    @property
    def institute_id(self) -> uuid.UUID | None:
        return self.user.institute_id

    def require(self, *roles: str) -> None:
        if self.user.role not in roles:
            raise HTTPException(403, "Not allowed for your role")


async def principal_from_token(db: AsyncSession, token: str | None) -> Principal:
    if not token:
        raise HTTPException(401, "Sign in required")
    try:
        claims = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
        user = await db.get(User, uuid.UUID(claims["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(401, "Invalid or expired token") from None
    if not user or not user.active:
        raise HTTPException(401, "Account disabled")
    if user.institute_id:
        inst = await db.get(Institute, user.institute_id)
        if not inst or not inst.active:
            raise HTTPException(403, "Institute suspended")
    return Principal(user)


async def current(creds: HTTPAuthorizationCredentials | None = Depends(bearer),
                  db: AsyncSession = Depends(get_db)) -> Principal:
    return await principal_from_token(db, creds.credentials if creds else None)


class RateLimiter:
    """Sliding window per key. Redis when TUTOR_REDIS_URL is set (shared by all API processes); otherwise in-process.
    shortcut: the in-process limiter only protects a single API process — set TUTOR_REDIS_URL for more."""

    def __init__(self) -> None:
        s = get_settings()
        self.limit, self.window = s.rate_limit_per_minute, 60
        self._redis = None
        if s.redis_url:
            import redis.asyncio as aioredis

            self._redis = aioredis.from_url(s.redis_url)
        self._hits: dict[str, deque] = defaultdict(deque)

    async def allow(self, key: str) -> bool:
        if self._redis:
            bucket = f"rl:{key}:{int(time.time() // self.window)}"
            n = await self._redis.incr(bucket)
            if n == 1:
                await self._redis.expire(bucket, self.window)
            return n <= self.limit
        q, now = self._hits[key], time.monotonic()
        while q and now - q[0] > self.window:
            q.popleft()
        if len(q) >= self.limit:
            return False
        q.append(now)
        return True


limiter = RateLimiter()


def client_key(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    return auth[-24:] if auth else (request.client.host if request.client else "anon")
