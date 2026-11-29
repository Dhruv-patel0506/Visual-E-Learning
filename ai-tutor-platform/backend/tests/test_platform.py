import asyncio
import base64
import json
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import func, select

from app.database import SessionLocal
from app.main import app
from app.models import Institute, RagChunk, StudentMemory, UsageEvent, User, VisualCache
from app.schemas import DrawArrow, VisualTimeline
from app.security import hash_password
from app.services.cache_librarian import chunk_text
from app.services.model_router import price_of
from app.services.vision_locator import map_box


def run(coro):
    return asyncio.run(coro)


async def _seed() -> dict:
    async with SessionLocal() as db:
        a, b = Institute(name="Alpha School", monthly_budget_usd=100), Institute(name="Beta School", monthly_budget_usd=100)
        db.add_all([a, b])
        await db.flush()
        users = {}
        for key, email, role, inst in [("teacher", "t@alpha.dev", "teacher", a), ("student", "s@alpha.dev", "student", a),
                                        ("other", "s@beta.dev", "student", b)]:
            u = User(email=email, role=role, institute_id=inst.id, password_hash=hash_password("password-123"))
            db.add(u)
            users[key] = u
        await db.commit()
        return {"alpha": a.id, "beta": b.id, **{k: u.id for k, u in users.items()}}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        c.ids = run(_seed())
        yield c


def token(c, email, pw="password-123"):
    r = c.post("/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def ask(c, tok, text, **extra):
    """Runs one question over the WebSocket and returns all events until done/error."""
    with c.websocket_connect("/ws/tutor") as ws:
        ws.send_text(json.dumps({"type": "auth", "token": tok}))
        assert json.loads(ws.receive_text())["type"] == "ready"
        ws.send_text(json.dumps({"type": "ask", "request_id": "r1", "text": text, **extra}))
        events = []
        while True:
            ev = json.loads(ws.receive_text())
            events.append(ev)
            if ev["type"] in ("done", "error"):
                return events


# ----------------------------------------------------------------------------- auth
def test_login_and_me(client):
    assert client.post("/auth/login", json={"email": "t@alpha.dev", "password": "nope-nope"}).status_code == 401
    tok = token(client, "t@alpha.dev")
    me = client.get("/me", headers={"Authorization": f"Bearer {tok}"}).json()
    assert me["role"] == "teacher" and me["institute_id"] == str(client.ids["alpha"])
    assert client.get("/me", headers={"Authorization": "Bearer junk"}).status_code == 401


def test_ws_requires_auth(client, fake_router):
    with client.websocket_connect("/ws/tutor") as ws:
        ws.send_text(json.dumps({"type": "auth", "token": "bad"}))
        ev = json.loads(ws.receive_text())
        assert ev["type"] == "error" and ev["code"] == "auth"


# ----------------------------------------------------------------------------- live tutor + cache
def test_miss_generates_streams_and_caches_then_hit_replays_free(client, fake_router):
    tok = token(client, "s@alpha.dev")
    q = "how does a nested loop print a star pyramid in python"
    ev = ask(client, tok, q)
    types = [e["type"] for e in ev]
    assert types[-1] == "done" and ev[-1]["cache_hit"] is False and ev[-1]["cost_usd"] > 0
    assert "plan" in types and types.count("step") == 2 and types.count("audio") == 2 and "saved" in types
    steps = [e["step"] for e in ev if e["type"] == "step"]
    assert steps[1]["scene3d"]["primitives"][0]["shape"] == "box"
    assert all(e["url"].startswith("http") for e in ev if e["type"] == "audio")
    paid_calls = list(fake_router.calls)

    fake_router.calls.clear()
    again = ask(client, tok, "How does a nested loop print a star pyramid in Python?")  # paraphrase, same words
    assert again[0]["type"] == "cache_hit" and again[0]["similarity"] >= 0.92
    assert [e["type"] for e in again].count("step") == 2 and [e["type"] for e in again].count("audio") == 2
    assert again[-1]["cache_hit"] is True and again[-1]["cost_usd"] < 0.0001
    assert fake_router.calls == ["embed"]  # only the cheap embedding; no tutor/visual/tts calls
    assert {"tutor", "visual", "tts"} <= set(paid_calls)

    async def check():
        async with SessionLocal() as db:
            v = (await db.execute(select(VisualCache).where(VisualCache.prompt_text == q))).scalar_one()
            assert v.hit_count == 1 and v.visual_type == "HYBRID" and len(v.audio_urls) == 2
            assert (await db.execute(select(func.count()).select_from(RagChunk)
                                     .where(RagChunk.visual_cache_id == v.id))).scalar() == 1
            mem = (await db.execute(select(StudentMemory).where(StudentMemory.visual_cache_id == v.id))).scalar_one()
            assert mem.times_seen == 2
            answers = (await db.execute(select(UsageEvent.cache_hit).where(UsageEvent.task == "answer"))).scalars().all()
            assert sorted(answers) == [False, True]
    run(check())


def test_cache_is_not_shared_between_institutes(client, fake_router):
    ev = ask(client, token(client, "s@beta.dev"), "how does a nested loop print a star pyramid in python")
    assert ev[0]["type"] != "cache_hit" and ev[-1]["cache_hit"] is False


def test_unrelated_question_misses(client, fake_router):
    ev = ask(client, token(client, "s@alpha.dev"), "explain photosynthesis light reactions chlorophyll")
    assert ev[-1]["cache_hit"] is False


def test_memory_recall_reuses_saved_visual(client, fake_router):
    tok = token(client, "s@alpha.dev")
    fake_router.calls.clear()
    ev = ask(client, tok, "RECALL the nested loop star pyramid python")
    types = [e["type"] for e in ev]
    assert "recall" in types and ev[-1]["cache_hit"] is True
    assert "visual" not in fake_router.calls and "tts" not in fake_router.calls


def test_screen_help_maps_boxes_to_display(client, fake_router):
    shot = base64.b64encode(b"RIFF0000WEBPVP8 fake").decode()
    ev = ask(client, token(client, "s@alpha.dev"), "why does line 3 fail sorting arrays",
             screenshot_webp_b64=shot, screen={"width": 1920, "height": 1080, "scaleFactor": 1.5})
    loc = next(e for e in ev if e["type"] == "locate")
    t = loc["targets"][0]
    assert t["dip"] == {"x": 384.0, "y": 108.0, "width": 768.0, "height": 216.0}
    assert t["physical"]["x"] == 576.0 and ev[-1]["type"] == "done"


def test_budget_stops_paid_calls_but_not_cache(client, fake_router):
    async def set_budget(v):
        async with SessionLocal() as db:
            (await db.get(Institute, client.ids["alpha"])).monthly_budget_usd = v
            await db.commit()
    run(set_budget(0))
    tok = token(client, "s@alpha.dev")
    ev = ask(client, tok, "brand new topic about blockchain consensus finality")
    assert ev[-1]["type"] == "error" and ev[-1]["code"] == "BudgetExceeded"
    assert ask(client, tok, "how does a nested loop print a star pyramid in python")[-1]["cache_hit"] is True
    run(set_budget(100))


def test_visual_model_switched_off_gives_narrated_captions(client, fake_router):
    fake_router.disabled.add("visual")
    ev = ask(client, token(client, "s@alpha.dev"), "what is recursion with factorial example")
    steps = [e["step"] for e in ev if e["type"] == "step"]
    assert steps and all(not s["canvas_actions"] and s["scene3d"] is None for s in steps) and ev[-1]["type"] == "done"


def test_cancel(client, fake_router):
    with client.websocket_connect("/ws/tutor") as ws:
        ws.send_text(json.dumps({"type": "auth", "token": token(client, "s@alpha.dev")}))
        ws.receive_text()
        ws.send_text(json.dumps({"type": "cancel", "request_id": "x"}))
        assert json.loads(ws.receive_text())["type"] == "cancelled"
        ws.send_text(json.dumps({"type": "ping"}))
        assert json.loads(ws.receive_text())["type"] == "pong"
        ws.send_text("{not json")
        assert json.loads(ws.receive_text())["code"] == "invalid"


# ----------------------------------------------------------------------------- workbench
def test_course_builder_from_transcript(client, fake_router):
    h = {"Authorization": f"Bearer {token(client, 't@alpha.dev')}"}
    c = client.post("/workbench/courses", headers=h, json={
        "title": "Digital marketing batch", "ingredients": {"goals": ["get a job"], "tools": ["Google Search Console"]}}).json()
    transcript = "सर: आज हम SEO पढ़ेंगे। keyword research सबसे पहला step है।\n" * 40
    r = client.post(f"/workbench/courses/{c['id']}/transcripts", headers=h, data={"text": transcript},
                    files=[("files", ("lecture2.vtt", b"WEBVTT\n\n00:00.000 --> 00:02.000\nbacklinks and guest posting", "text/vtt"))])
    assert r.status_code == 202
    for _ in range(100):
        course = client.get(f"/workbench/courses/{c['id']}", headers=h).json()
        if course["status"] in ("ready", "failed"):
            break
        time.sleep(0.1)
    assert course["status"] == "ready", course["error"]
    assert [m["learning_phase"] for m in course["modules"]] == ["FOUNDATION", "MARKET_CAPSTONE"]
    assert all(m["visual_cache_id"] for m in course["modules"]) and course["learning_phase"] == "FOUNDATION"
    hits = client.get("/workbench/search", headers=h, params={"q": "keyword research SEO", "course_id": c["id"]}).json()
    assert any(x["source_type"] == "transcript" for x in hits)
    vault = client.get("/workbench/vault", headers=h).json()
    assert vault and client.get(f"/workbench/vault/{vault[0]['id']}", headers=h).json()["timeline"]["steps"]
    mod = course["modules"][0]["id"]
    assert client.post(f"/workbench/modules/{mod}/pins", headers=h, json={"visual_id": vault[0]["id"]}).json()["pinned_visual_ids"]
    student = {"Authorization": f"Bearer {token(client, 's@alpha.dev')}"}
    assert client.post("/workbench/courses", headers=student, json={"title": "nope"}).status_code == 403
    other = {"Authorization": f"Bearer {token(client, 's@beta.dev')}"}
    assert client.get(f"/workbench/courses/{c['id']}", headers=other).status_code == 404


# ----------------------------------------------------------------------------- admin
def test_admin_usage_models_and_cache_clone(client, fake_router):
    h = {"Authorization": f"Bearer {token(client, 'owner@test.dev', 'owner-password-123')}"}
    teacher = {"Authorization": f"Bearer {token(client, 't@alpha.dev')}"}
    assert client.get("/admin/usage", headers=teacher).status_code == 403
    u = client.get("/admin/usage", headers=h, params={"institute_id": str(client.ids["alpha"])}).json()
    assert u["answers"] >= 4 and 0 < u["cache_hit_rate"] < 1 and u["total_cost_usd"] > 0 and u["unpriced_calls"] == 0
    verify = client.post("/admin/models/verify", headers=h).json()
    assert {v["task"] for v in verify} >= {"tutor", "visual", "embed"} and not any(v["key_present"] for v in verify)
    assert client.put("/admin/models/visual", headers=h, json={"model": "openai/gpt-x", "enabled": False}).status_code == 200
    assert next(m for m in client.get("/admin/models", headers=h).json() if m["task"] == "visual")["enabled"] is False
    assert client.put("/admin/models/visual", headers=h, json={"model": "openai/gpt-6.1-sol", "enabled": True}).status_code == 200
    exported = client.get("/admin/cache/export", headers=h, params={"institute_id": str(client.ids["alpha"])}).json()
    assert exported["count"] >= 3
    r = client.post("/admin/cache/import", headers=h, params={"institute_id": str(client.ids["beta"])}, json=exported).json()
    assert r["imported"] >= 2
    again = client.post("/admin/cache/import", headers=h, params={"institute_id": str(client.ids["beta"])}, json=exported).json()
    assert again["imported"] == 0  # idempotent
    ev = ask(client, token(client, "s@beta.dev"), "what is recursion with factorial example")
    assert ev[0]["type"] == "cache_hit"  # cloned library serves the other institute for free


# ----------------------------------------------------------------------------- pure helpers
def test_map_box_handles_dpi_and_swapped_edges():
    dip, phys = map_box([500, 900, 100, 100], width=1280, height=720, scale_factor=1.25)
    assert (dip.x, dip.y, dip.width, dip.height) == (128.0, 72.0, 1024.0, 288.0)
    assert phys.width == 1280.0


def test_chunking_bounds_and_overlap():
    chunks = chunk_text(("word " * 600 + "\n") * 3)
    assert all(len(c) <= 1200 for c in chunks) and len(chunks) >= 7


def test_schema_rejects_out_of_range_and_unknown_fields():
    with pytest.raises(ValidationError):
        DrawArrow(type="draw_arrow", id="a", start=[0, 1001], end=[1, 1])
    with pytest.raises(ValidationError):
        VisualTimeline.model_validate({"concept_title": "x", "visual_type": "2D_CANVAS", "steps": [
            {"index": 0, "narration": "hi", "canvas_actions": [{"type": "run_js", "id": "x"}]}]})


def test_price_override_and_unknown_model(monkeypatch):
    from app.config import get_settings
    monkeypatch.setitem(get_settings().price_overrides, "openai/gpt-6.1-sol", {"input": 2.0, "output": 8.0, "cached_input": 0.2})
    assert price_of("openai/gpt-6.1-sol", 1_000_000, 0, 1_000_000) == pytest.approx(10.0)
    assert price_of("vendor/definitely-not-a-model", 10, 0, 10) is None
    _ = uuid
