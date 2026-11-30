"""Async SQLAlchemy engine + pgvector. The schema is managed by Alembic (migrations/), applied at startup."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import NullPool

from .config import get_settings


class Base(DeclarativeBase):
    pass


_s = get_settings()
BACKEND_DIR = Path(__file__).resolve().parent.parent
# A pooled Neon/pgbouncer address ("-pooler.") can't keep prepared statements between transactions: turn the cache off.
_connect = {"statement_cache_size": 0} if "-pooler." in _s.database_url else {}
engine = (create_async_engine(_s.database_url, poolclass=NullPool, connect_args=_connect) if _s.db_null_pool else
          create_async_engine(_s.database_url, pool_pre_ping=True, pool_size=10, max_overflow=20, connect_args=_connect))
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def init_db() -> None:
    """alembic upgrade head (runs in a thread: Alembic's async env starts its own event loop)."""
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    await asyncio.to_thread(command.upgrade, cfg, "head")


async def get_db() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session
