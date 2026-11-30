"""Live tutor WebSocket: the desktop overlay sends questions (+ optional screenshot); the server streams events.

Protocol (JSON text frames):
  client -> {"type":"auth","token":"<jwt>"}                       first frame, within 10 s
  client -> ask | cancel | ping                                  (schemas.WsIn)
  server -> ready | status | locate | cache_hit | recall | plan | step | audio | saved | done | error | pong
Exactly one request runs per connection; a new "ask" cancels the previous one.
"""
from __future__ import annotations

import asyncio
import json
import logging

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..database import SessionLocal, get_db
from ..models import Course
from ..schemas import ScreenInfo, WsAsk, WsCancel, WsIn, WsPing
from ..security import Principal, current, limiter, principal_from_token
from ..startup import ensure_started
from ..services import metering, topics
from ..services.explainer import Context, check_question, explain
from ..services.model_router import ModelError, router as model_router
from ..services.vision_locator import map_box

log = logging.getLogger(__name__)
router = APIRouter(tags=["tutor"])
_ws_in = TypeAdapter(WsIn)


class Connection:
    def __init__(self, ws: WebSocket, principal: Principal):
        self.ws, self.p = ws, principal
        self.lock = asyncio.Lock()
        self.task: asyncio.Task | None = None

    async def send(self, msg: dict) -> None:
        async with self.lock:
            await self.ws.send_text(json.dumps(msg, default=str))


async def _run_ask(conn: Connection, ask: WsAsk) -> None:
    rid = ask.request_id

    async def emit(msg: dict) -> None:
        await conn.send({**msg, "request_id": rid})

    p = conn.p
    async with SessionLocal() as db:
        try:
            course = None
            is_student = p.user.role == "student"
            if is_student and not ask.course_id:
                raise HTTPException(422, "Choose one of your courses first")
            if ask.course_id:
                course = await db.get(Course, ask.course_id)
                if (not course or course.institute_id != p.institute_id
                        or (is_student and not await topics.enrolled(db, p.user.id, course.id))):
                    raise HTTPException(404, "Course not found")
            ctx = Context(institute_id=p.institute_id, user_id=p.user.id, course=course, gated=is_student)
            if ask.screenshot_webp_b64:
                if is_student:  # topic gate before the paid vision call
                    refused = await check_question(db, model_router, ctx, ask.text, emit)
                    if refused:
                        await emit({"type": "done", **refused})
                        return
                await model_router.refresh(db)
                await metering.ensure_budget(db, p.institute_id)
                await db.commit()  # release the pooled connection during the vision call
                await emit({"type": "status", "stage": "looking_at_screen"})
                found, usage = await model_router.locate(ask.text, ask.screenshot_webp_b64)
                await ctx.charge(usage)
                screen = ask.screen or ScreenInfo(width=1000, height=1000)
                targets = []
                for t in found.targets:
                    dip, phys = map_box(t.box, width=screen.width, height=screen.height, scale_factor=screen.scaleFactor)
                    targets.append({**t.model_dump(), "dip": dip.__dict__, "physical": phys.__dict__})
                await emit({"type": "locate", "summary": found.summary, "targets": targets})
                ctx.screen_summary = found.summary
            result = await explain(db, model_router, ctx, ask.text, emit)
            await emit({"type": "done", **result})
        except asyncio.CancelledError:
            await db.rollback()
            raise
        except (metering.BudgetExceeded, ModelError) as e:
            await db.rollback()
            await emit({"type": "error", "code": type(e).__name__, "message": str(e)})
        except HTTPException as e:
            await db.rollback()
            await emit({"type": "error", "code": "http_" + str(e.status_code), "message": e.detail})
        except Exception as e:  # noqa: BLE001 - reported to the client, logged with trace
            log.exception("Tutor request failed")
            await db.rollback()
            await emit({"type": "error", "code": "internal", "message": f"Something went wrong ({type(e).__name__})"})


@router.websocket("/ws/tutor")
async def tutor_socket(ws: WebSocket) -> None:
    await ensure_started()
    await ws.accept()
    s = get_settings()
    try:
        first = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=10))
        async with SessionLocal() as db:
            principal = await principal_from_token(db, first.get("token") if first.get("type") == "auth" else None)
        if not principal.institute_id:
            raise HTTPException(403, "Platform admins have no institute; sign in as a teacher or student")
    except (asyncio.TimeoutError, json.JSONDecodeError, HTTPException, WebSocketDisconnect) as e:
        detail = getattr(e, "detail", "Authentication required")
        try:
            await ws.send_text(json.dumps({"type": "error", "code": "auth", "message": detail}))
            await ws.close(code=4401)
        except Exception:  # noqa: BLE001
            pass
        return
    conn = Connection(ws, principal)
    await conn.send({"type": "ready", "user": principal.user.email, "role": principal.user.role})
    try:
        while True:
            raw = await ws.receive_text()
            if len(raw) > s.ws_max_message_bytes:
                await conn.send({"type": "error", "code": "too_large", "message": "Message too large"})
                continue
            try:
                msg = _ws_in.validate_json(raw)
            except ValidationError as e:
                await conn.send({"type": "error", "code": "invalid", "message": str(e.errors()[:2])})
                continue
            if isinstance(msg, WsPing):
                await conn.send({"type": "pong"})
            elif isinstance(msg, WsCancel):
                if conn.task and not conn.task.done():
                    conn.task.cancel()
                await conn.send({"type": "cancelled", "request_id": msg.request_id})
            elif isinstance(msg, WsAsk):
                if not await limiter.allow(f"ask:{principal.user.id}"):
                    await conn.send({"type": "error", "request_id": msg.request_id, "code": "rate_limited",
                                     "message": "Too many questions — wait a moment"})
                    continue
                if conn.task and not conn.task.done():
                    conn.task.cancel()
                conn.task = asyncio.create_task(_run_ask(conn, msg))
    except WebSocketDisconnect:
        pass
    finally:
        if conn.task and not conn.task.done():
            conn.task.cancel()


@router.post("/tutor/transcribe")
async def transcribe(audio: UploadFile = File(...), p: Principal = Depends(current),
                     db: AsyncSession = Depends(get_db)) -> dict:
    """Push-to-talk: the desktop records the question and sends it here (keys stay on the server)."""
    data = await audio.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, "Recording too long")
    await model_router.refresh(db)
    await metering.ensure_budget(db, p.institute_id)
    text, usage = await model_router.transcribe(data, audio.filename or "question.webm")
    metering.record(db, institute_id=p.institute_id, user_id=p.user.id, usage=usage)
    await db.commit()
    return {"text": text}
