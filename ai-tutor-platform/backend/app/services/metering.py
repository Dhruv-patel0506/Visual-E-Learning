"""Usage records and per-institute monthly budgets (paid calls stop at the budget; cache replays never do).

Paid calls are recorded the moment they return, each in its own transaction (record_now), so a cancelled or
failed answer can't drop costs the provider already billed.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import SessionLocal
from ..models import Institute, UsageEvent
from .model_router import Usage


class BudgetExceeded(RuntimeError):
    pass


def _row(institute_id: uuid.UUID, user_id: uuid.UUID | None, usage: Usage) -> UsageEvent:
    return UsageEvent(institute_id=institute_id, user_id=user_id, task=usage.task, model=usage.model,
                      input_tokens=usage.input_tokens, cached_input_tokens=usage.cached_input_tokens,
                      output_tokens=usage.output_tokens, cost_usd=usage.cost_usd)


def record(db: AsyncSession, *, institute_id: uuid.UUID, user_id: uuid.UUID | None, usage: Usage) -> None:
    """Adds a usage row to the caller's transaction (for requests that commit right after the call)."""
    db.add(_row(institute_id, user_id, usage))


async def record_now(institute_id: uuid.UUID, user_id: uuid.UUID | None, *usages: Usage) -> None:
    """Commits usage rows immediately, independent of the caller's transaction."""
    if not usages:
        return
    async with SessionLocal() as db:
        db.add_all([_row(institute_id, user_id, u) for u in usages])
        await db.commit()


def record_answer(db: AsyncSession, *, institute_id: uuid.UUID, user_id: uuid.UUID | None, cache_hit: bool) -> None:
    """One row per explanation: the admin cache hit rate = cache_hit answers / all answers."""
    db.add(UsageEvent(institute_id=institute_id, user_id=user_id, task="answer",
                      model="cache" if cache_hit else "generated", cost_usd=0.0, cache_hit=cache_hit))


def month_start(tz: str) -> datetime:
    return datetime.now(ZoneInfo(tz)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


async def month_spend(db: AsyncSession, institute: Institute) -> float:
    total = (await db.execute(select(func.coalesce(func.sum(UsageEvent.cost_usd), 0.0))
                              .where(UsageEvent.institute_id == institute.id,
                                     UsageEvent.created_at >= month_start(institute.timezone)))).scalar()
    return float(total or 0.0)


async def ensure_budget(db: AsyncSession, institute_id: uuid.UUID) -> None:
    inst = await db.get(Institute, institute_id)
    if not inst or not inst.active:
        raise BudgetExceeded("This institute is not active")
    if await month_spend(db, inst) >= inst.monthly_budget_usd:
        raise BudgetExceeded("This month's AI budget is used up; cached lessons still work")
