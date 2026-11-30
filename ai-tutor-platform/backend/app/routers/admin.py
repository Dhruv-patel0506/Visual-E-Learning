"""Platform admin: institutes and quotas, users, usage analytics + cache hit rate, model toggles, cache backup/clone."""
from __future__ import annotations

import os
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from datetime import datetime, timedelta, timezone

import litellm
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import DEFAULT_MODELS, get_settings
from ..database import get_db
from ..models import Course, Institute, ModelSetting, UsageEvent, User, VisualCache
from ..security import Principal, current, hash_password
from ..services import cache_librarian as lib
from ..services.metering import month_spend
from ..services.model_router import is_priced, router as model_router

router = APIRouter(prefix="/admin", tags=["admin"])
PROVIDER_KEYS = {"openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY", "gemini": "GEMINI_API_KEY",
                 "deepseek": "DEEPSEEK_API_KEY", "openrouter": "OPENROUTER_API_KEY"}


def _admin(p: Principal = Depends(current)) -> Principal:
    p.require("admin")
    return p


def _tz(v: str | None) -> str | None:
    if v is not None:
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError(f"Unknown time zone {v!r}, e.g. Asia/Kolkata") from None
    return v


class InstituteIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    monthly_budget_usd: float = Field(50.0, ge=0, le=1_000_000)
    timezone: str = "Asia/Kolkata"

    @field_validator("timezone")
    @classmethod
    def _check_tz(cls, v: str | None) -> str | None:
        return _tz(v)


class InstitutePatch(BaseModel):
    monthly_budget_usd: float | None = Field(None, ge=0, le=1_000_000)
    active: bool | None = None
    timezone: str | None = None

    @field_validator("timezone")
    @classmethod
    def _check_tz(cls, v: str | None) -> str | None:
        return _tz(v)


@router.get("/institutes")
async def institutes(p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(Institute).order_by(Institute.created_at))).scalars().all()
    return [{"id": str(i.id), "name": i.name, "active": i.active, "monthly_budget_usd": i.monthly_budget_usd,
             "timezone": i.timezone, "month_spend_usd": round(await month_spend(db, i), 4)} for i in rows]


@router.post("/institutes", status_code=201)
async def create_institute(body: InstituteIn, p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    i = Institute(name=body.name, monthly_budget_usd=body.monthly_budget_usd, timezone=body.timezone)
    db.add(i)
    await db.commit()
    return {"id": str(i.id), "name": i.name}


@router.patch("/institutes/{institute_id}")
async def patch_institute(institute_id: uuid.UUID, body: InstitutePatch, p: Principal = Depends(_admin),
                          db: AsyncSession = Depends(get_db)) -> dict:
    i = await db.get(Institute, institute_id)
    if not i:
        raise HTTPException(404, "Institute not found")
    if body.monthly_budget_usd is not None:
        i.monthly_budget_usd = body.monthly_budget_usd
    if body.active is not None:
        i.active = body.active
    if body.timezone is not None:
        i.timezone = body.timezone
    await db.commit()
    return {"id": str(i.id), "active": i.active, "monthly_budget_usd": i.monthly_budget_usd, "timezone": i.timezone}


class UserIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=200)
    role: str = Field(pattern="^(admin|teacher|student)$")
    institute_id: uuid.UUID | None = None


@router.post("/users", status_code=201)
async def create_user(body: UserIn, p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    if body.role != "admin" and not body.institute_id:
        raise HTTPException(422, "Teachers and students need an institute")
    if body.institute_id and not await db.get(Institute, body.institute_id):
        raise HTTPException(404, "Institute not found")
    if (await db.execute(select(User).where(func.lower(User.email) == body.email.lower()))).first():
        raise HTTPException(409, "Email already registered")
    u = User(email=body.email.lower(), password_hash=hash_password(body.password), role=body.role,
             institute_id=body.institute_id if body.role != "admin" else None)
    db.add(u)
    await db.commit()
    return {"id": str(u.id), "email": u.email, "role": u.role}


@router.get("/usage")
async def usage(institute_id: uuid.UUID | None = None, days: int = Query(30, ge=1, le=366),
                p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    scope = [UsageEvent.created_at >= since] + ([UsageEvent.institute_id == institute_id] if institute_id else [])
    by_model = (await db.execute(
        select(UsageEvent.task, UsageEvent.model, func.count(), func.sum(UsageEvent.input_tokens),
               func.sum(UsageEvent.cached_input_tokens), func.sum(UsageEvent.output_tokens),
               func.sum(UsageEvent.cost_usd), func.sum(case((UsageEvent.cost_usd.is_(None), 1), else_=0)))
        .where(*scope, UsageEvent.task != "answer").group_by(UsageEvent.task, UsageEvent.model))).all()
    answers, hits = (await db.execute(
        select(func.count(), func.sum(case((UsageEvent.cache_hit, 1), else_=0)))
        .where(*scope, UsageEvent.task == "answer"))).one()
    return {
        "days": days,
        "answers": int(answers or 0), "cache_hits": int(hits or 0),
        "cache_hit_rate": round((hits or 0) / answers, 4) if answers else None,
        "total_cost_usd": round(sum(float(r[6] or 0) for r in by_model), 6),
        "unpriced_calls": int(sum(r[7] or 0 for r in by_model)),
        "by_model": [{"task": r[0], "model": r[1], "calls": r[2], "input_tokens": int(r[3] or 0),
                      "cached_input_tokens": int(r[4] or 0), "output_tokens": int(r[5] or 0),
                      "cost_usd": round(float(r[6] or 0), 6), "unpriced_calls": int(r[7] or 0)} for r in by_model],
        "cache": await lib.cache_stats(db, institute_id),
    }


async def _effective(db: AsyncSession) -> dict[str, tuple[str, bool]]:
    """Saved overrides from the database (source of truth across all API processes) over the defaults."""
    rows = {r.task: (r.model, r.enabled) for r in (await db.execute(select(ModelSetting))).scalars()}
    return {task: rows.get(task, (default, True)) for task, default in DEFAULT_MODELS.items()}


@router.get("/models")
async def models(p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    return [{"task": t, "model": m, "default": DEFAULT_MODELS[t], "enabled": e} for t, (m, e) in (await _effective(db)).items()]


class ModelIn(BaseModel):
    model: str = Field(min_length=3, max_length=120, pattern=r"^[A-Za-z0-9._:/@-]+$")
    enabled: bool = True


@router.put("/models/{task}")
async def set_model(task: str, body: ModelIn, p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    if task not in DEFAULT_MODELS:
        raise HTTPException(404, f"Unknown task; one of {sorted(DEFAULT_MODELS)}")
    s = get_settings()
    if s.env == "production" and not is_priced(body.model):
        raise HTTPException(422, f"No price known for {body.model}; add it to TUTOR_PRICE_OVERRIDES so the budget can count it")
    row = await db.get(ModelSetting, task) or ModelSetting(task=task, model=body.model)
    row.model, row.enabled = body.model, body.enabled
    db.add(row)
    await db.commit()
    model_router._loaded_at = 0  # pick up immediately in this process
    return {"task": task, "model": row.model, "enabled": row.enabled}


@router.post("/models/verify")
async def verify_models(live: bool = False, p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    """Checks every configured model: known to LiteLLM's registry? provider key present? With live=true, makes the
    smallest possible real call (costs a fraction of a cent) to prove the model id and key work."""
    out = []
    for task, (model, _enabled) in (await _effective(db)).items():
        provider = model.split("/", 1)[0]
        try:
            litellm.get_model_info(model)
            known = True
        except Exception:  # noqa: BLE001
            known = False
        entry = {"task": task, "model": model, "known_to_litellm": known,
                 "key_present": bool(os.environ.get(PROVIDER_KEYS.get(provider, ""), "")), "live": None, "error": ""}
        if live and entry["key_present"]:
            try:
                if task == "embed":
                    await litellm.aembedding(model=model, input=["ping"])
                elif task in ("tts", "stt"):
                    entry["error"] = "audio models are checked on first real use"
                elif provider == "anthropic":
                    import anthropic
                    await anthropic.AsyncAnthropic().models.retrieve(model.removeprefix("anthropic/"))
                else:
                    await litellm.acompletion(model=model, messages=[{"role": "user", "content": "ping"}], max_tokens=1)
                entry["live"] = entry["error"] == ""
            except Exception as e:  # noqa: BLE001
                entry["live"], entry["error"] = False, f"{type(e).__name__}: {str(e)[:200]}"
        out.append(entry)
    return out


@router.get("/cache/export")
async def export_cache(institute_id: uuid.UUID, p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(VisualCache).where(VisualCache.institute_id == institute_id))).scalars().all()
    return JSONResponse({"format": "visual-cache-v1", "count": len(rows), "entries": lib.export_rows(list(rows))},
                        headers={"Content-Disposition": f'attachment; filename="visual-cache-{institute_id}.json"'})


@router.post("/cache/import")
async def import_cache(institute_id: uuid.UUID, payload: dict = Body(...), course_id: uuid.UUID | None = None,
                       p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    """course_id: attach the imported visuals to that course so its students' questions can replay them."""
    if payload.get("format") != "visual-cache-v1":
        raise HTTPException(422, "Unsupported export format")
    if not await db.get(Institute, institute_id):
        raise HTTPException(404, "Institute not found")
    if course_id:
        c = await db.get(Course, course_id)
        if not c or c.institute_id != institute_id:
            raise HTTPException(404, "Course not found in that institute")
    added = await lib.import_rows(db, institute_id, payload.get("entries", []), course_id=course_id)
    await db.commit()
    return {"imported": added}
