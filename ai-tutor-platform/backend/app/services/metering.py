"""Usage records and per-institute monthly budgets (paid calls stop at the budget; cache replays never do)."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Institute, UsageEvent
from .model_router import Usage


class BudgetExceeded(RuntimeError):
    pass


def record(db: AsyncSession, *, institute_id: uuid.UUID, user_id: uuid.UUID | None, usage: Usage | None,
           cache_hit: bool = False, task: str = "", model: str = "") -> None:
    if usage is None:
        db.add(UsageEvent(institute_id=institute_id, user_id=user_id, task=task or "answer", model=model or "cache",
                          cost_usd=0.0, cache_hit=cache_hit))
        return
    db.add(UsageEvent(institute_id=institute_id, user_id=user_id, task=usage.task, model=usage.model,
                      input_tokens=usage.input_tokens, cached_input_tokens=usage.cached_input_tokens,
                      output_tokens=usage.output_tokens, cost_usd=usage.cost_usd, cache_hit=cache_hit))


async def month_spend(db: AsyncSession, institute_id: uuid.UUID) -> float:
    start = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    total = (await db.execute(select(func.coalesce(func.sum(UsageEvent.cost_usd), 0.0))
                              .where(UsageEvent.institute_id == institute_id, UsageEvent.created_at >= start))).scalar()
    return float(total or 0.0)


async def ensure_budget(db: AsyncSession, institute_id: uuid.UUID) -> None:
    inst = await db.get(Institute, institute_id)
    if not inst or not inst.active:
        raise BudgetExceeded("This institute is not active")
    if await month_spend(db, institute_id) >= inst.monthly_budget_usd:
        raise BudgetExceeded("This month's AI budget is used up; cached lessons still work")
