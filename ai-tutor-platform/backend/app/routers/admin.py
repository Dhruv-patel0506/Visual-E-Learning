"""Platform admin: institutes and quotas, users, usage analytics + cache hit rate, model toggles, cache backup/clone."""
from __future__ import annotations

import re
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from datetime import datetime, timedelta, timezone

import litellm
from fastapi import APIRouter, Body, Depends, HTTPException, Path, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import DEFAULT_MODELS, get_settings
from ..database import get_db
from ..models import Course, Institute, ModelSetting, ProviderKey, RagChunk, UsageEvent, User, VisualCache
from ..security import Principal, current, hash_password
from ..services import cache_librarian as lib
from ..services.metering import month_spend
from ..services.model_router import PROVIDER_ENV, is_priced, router as model_router
from ..services.secret_box import seal

router = APIRouter(prefix="/admin", tags=["admin"])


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


def _user_out(u: User) -> dict:
    return {"id": str(u.id), "email": u.email, "role": u.role, "active": u.active,
            "institute_id": str(u.institute_id) if u.institute_id else None}


@router.get("/users")
async def list_users(institute_id: uuid.UUID | None = None, p: Principal = Depends(_admin),
                     db: AsyncSession = Depends(get_db)) -> list[dict]:
    """Everyone in one institute, or the platform admins when no institute is given."""
    q = select(User).where(User.institute_id == institute_id if institute_id else User.institute_id.is_(None))
    return [_user_out(u) for u in (await db.execute(q.order_by(User.role, User.email))).scalars()]


class UserPatch(BaseModel):
    active: bool | None = None
    role: str | None = Field(None, pattern="^(teacher|student)$")
    password: str | None = Field(None, min_length=10, max_length=200)


@router.patch("/users/{user_id}")
async def patch_user(user_id: uuid.UUID, body: UserPatch, p: Principal = Depends(_admin),
                     db: AsyncSession = Depends(get_db)) -> dict:
    u = await db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found")
    if u.id == p.user.id and body.active is False:
        raise HTTPException(422, "You can't deactivate your own account")
    if body.role is not None:
        if u.role == "admin":
            raise HTTPException(422, "Platform admins have no institute; create a teacher account instead")
        u.role = body.role
    if body.active is not None:
        u.active = body.active  # takes effect on the next request: every token is checked against this flag
    if body.password is not None:
        u.password_hash = hash_password(body.password)
    await db.commit()
    return _user_out(u)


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


async def _effective(db: AsyncSession) -> dict[str, ModelSetting]:
    """Saved choices from the database (source of truth across all API processes) over the defaults."""
    rows = {r.task: r for r in (await db.execute(select(ModelSetting))).scalars()}
    models = get_settings().models
    return {task: rows.get(task) or ModelSetting(task=task, model=models[task], enabled=True) for task in DEFAULT_MODELS}


def _price(r: ModelSetting) -> dict:
    return {"price_input": r.price_input, "price_output": r.price_output, "price_cached_input": r.price_cached_input,
            "price_per_call": r.price_per_call}


@router.get("/models")
async def models(p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    await model_router.refresh(db, max_age_s=0)
    return [{"task": t, "model": r.model, "default": DEFAULT_MODELS[t], "enabled": r.enabled, **_price(r),
             "priced": is_priced(r.model), "key_present": model_router.has_key(r.model)}
            for t, r in (await _effective(db)).items()]


Price = Field(None, ge=0, le=10_000)


class ModelIn(BaseModel):
    model: str = Field(min_length=3, max_length=120, pattern=r"^[A-Za-z0-9._:/@-]+$")
    enabled: bool = True
    price_input: float | None = Price          # USD per 1M input tokens
    price_output: float | None = Price         # USD per 1M output tokens
    price_cached_input: float | None = Price   # USD per 1M cached input tokens
    price_per_call: float | None = Price       # USD per request (audio models)

    @model_validator(mode="after")
    def _complete_price(self) -> "ModelIn":
        if (self.price_input is None) != (self.price_output is None) and self.price_per_call is None:
            raise ValueError("Enter both the input and the output price (or a per-call price)")
        return self


@router.put("/models/{task}")
async def set_model(task: str, body: ModelIn, reembed: bool = False, p: Principal = Depends(_admin),
                    db: AsyncSession = Depends(get_db)) -> dict:
    if task not in DEFAULT_MODELS:
        raise HTTPException(404, f"Unknown task; one of {sorted(DEFAULT_MODELS)}")
    saved = await db.get(ModelSetting, task)
    in_use = saved.model if saved else get_settings().models[task]
    row = saved or ModelSetting(task=task, model=body.model)
    if task == "embed" and body.model != in_use and not reembed:
        stored = (await db.execute(select(func.count()).select_from(VisualCache))).scalar() + \
            (await db.execute(select(func.count()).select_from(RagChunk))).scalar()
        if stored:
            raise HTTPException(409, f"{stored} saved visuals/passages were embedded with the current model and would "
                                     "stop matching. Keep it, or confirm the change (then re-upload lectures).")
    row.model, row.enabled = body.model, body.enabled
    row.price_input, row.price_output = body.price_input, body.price_output
    row.price_cached_input, row.price_per_call = body.price_cached_input, body.price_per_call
    has_price = body.price_per_call is not None or body.price_input is not None
    await model_router.refresh(db, max_age_s=0)
    if get_settings().env == "production" and body.enabled and not has_price and not is_priced(body.model):
        raise HTTPException(422, f"No price known for {body.model}: enter its price so institute budgets count it")
    db.add(row)
    await db.commit()
    model_router._loaded_at = 0  # pick up immediately in this process
    return {"task": task, "model": row.model, "enabled": row.enabled, **_price(row)}


# ------------------------------------------------------------------------------ AI providers & keys
PROVIDER_KINDS = sorted(PROVIDER_ENV)


class ProviderIn(BaseModel):
    kind: str = Field(description="LiteLLM provider the models are called through; 'openai' for any OpenAI-compatible API")
    api_key: str | None = Field(None, max_length=500, description="Omit to keep the saved key")
    api_base: str = Field("", max_length=300)

    @field_validator("kind")
    @classmethod
    def _kind(cls, v: str) -> str:
        if v not in PROVIDER_KINDS:
            raise ValueError(f"kind must be one of {PROVIDER_KINDS}")
        return v

    @field_validator("api_key")
    @classmethod
    def _key(cls, v: str | None) -> str | None:
        if v is not None and (not v.strip() or any(c.isspace() for c in v.strip())):
            raise ValueError("Paste the key without spaces or line breaks")
        return v.strip() if v else v

    @field_validator("api_base")
    @classmethod
    def _base(cls, v: str) -> str:
        if v and not re.fullmatch(r"https://[^\s/$.?#][^\s]*", v):
            raise ValueError("api_base must be an https:// URL")
        return v.rstrip("/")


def _provider_out(k: ProviderKey) -> dict:
    return {"name": k.name, "kind": k.kind, "api_base": k.api_base, "has_key": bool(k.api_key_enc),
            "key_hint": k.key_hint, "updated_at": k.updated_at.isoformat() if k.updated_at else None}


@router.get("/providers")
async def providers(p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    rows = (await db.execute(select(ProviderKey).order_by(ProviderKey.name))).scalars()
    return {"kinds": PROVIDER_KINDS, "providers": [_provider_out(k) for k in rows]}


@router.put("/providers/{name}")
async def save_provider(body: ProviderIn, name: str = Path(pattern=r"^[a-z0-9][a-z0-9_-]{1,39}$"),
                        p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    """Model ids "name/model" are then called with this key. Keys are encrypted at rest and never returned."""
    k = await db.get(ProviderKey, name) or ProviderKey(name=name, kind=body.kind)
    k.kind, k.api_base = body.kind, body.api_base
    if body.api_key:
        k.api_key_enc, k.key_hint = seal(body.api_key), body.api_key[-4:]
    db.add(k)
    await db.commit()
    model_router._loaded_at = 0
    return _provider_out(k)


@router.delete("/providers/{name}")
async def delete_provider(name: str, p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> dict:
    k = await db.get(ProviderKey, name)
    if k:
        await db.delete(k)
        await db.commit()
        model_router._loaded_at = 0
    return {"deleted": bool(k)}


@router.post("/models/verify")
async def verify_models(live: bool = False, p: Principal = Depends(_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    """Checks every configured model: priced? provider key present (admin panel or environment)? With live=true,
    makes the smallest possible real call (a fraction of a cent) to prove the model id and key work."""
    await model_router.refresh(db, max_age_s=0)
    out = []
    for task, r in (await _effective(db)).items():
        call_model, kw = model_router.target(r.model)
        entry = {"task": task, "model": r.model, "priced": is_priced(r.model), "key_present": model_router.has_key(r.model),
                 "live": None, "error": ""}
        if live and entry["key_present"]:
            try:
                if task == "embed":
                    await litellm.aembedding(model=call_model, input=["ping"], **kw)
                elif task in ("tts", "stt"):
                    entry["error"] = "audio models are checked on first real use"
                elif call_model.startswith("anthropic/"):
                    import anthropic
                    await anthropic.AsyncAnthropic(api_key=kw.get("api_key"), base_url=kw.get("api_base")).models.retrieve(
                        call_model.removeprefix("anthropic/"))
                else:
                    await litellm.acompletion(model=call_model, messages=[{"role": "user", "content": "ping"}],
                                              max_tokens=1, **kw)
                entry["live"] = entry["error"] == ""
            except Exception as e:  # noqa: BLE001 - shown to the admin, with the key scrubbed out
                msg = str(e).replace(kw["api_key"], "***") if kw.get("api_key") else str(e)
                entry["live"], entry["error"] = False, f"{type(e).__name__}: {msg[:200]}"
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
