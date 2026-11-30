"""Alembic migrations (async). Runs at API startup (database.init_db) and from the CLI: `alembic upgrade head`.
A Postgres advisory lock makes concurrent starts (several API processes) migrate one at a time."""
import asyncio

from alembic import context
from sqlalchemy import pool, text
from sqlalchemy.ext.asyncio import create_async_engine

from app import models  # noqa: F401  (register tables)
from app.config import get_settings
from app.database import Base

target_metadata = Base.metadata


def _run(conn) -> None:
    context.configure(connection=conn, target_metadata=target_metadata, compare_type=True)
    with context.begin_transaction():
        conn.execute(text("SELECT pg_advisory_xact_lock(7240317)"))
        context.run_migrations()


async def _main() -> None:
    engine = create_async_engine(get_settings().database_url, poolclass=pool.NullPool)
    async with engine.connect() as conn:
        await conn.run_sync(_run)
    await engine.dispose()


if context.is_offline_mode():
    raise SystemExit("Offline SQL generation is not supported; run against a database.")
asyncio.run(_main())
