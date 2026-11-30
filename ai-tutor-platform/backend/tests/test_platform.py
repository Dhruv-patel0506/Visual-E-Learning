import asyncio
import base64
import json
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import func, select, update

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
                                        ("other", "s@beta.dev", "student", b), ("tbeta", "t@beta.dev", "teacher", b)]:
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
    tok = token(client, "t@alpha.dev")
    q = "how does a nested loop print a star pyramid in python"
    ev = ask(client, tok, q)
    types = [e["type"] for e in ev]
    assert types[-1] == "done" and ev[-1]["cache_hit"] is False and ev[-1]["cost_usd"] > 0
    assert "plan" in types and types.count("step") == 2 and types.count("audio") == 2 and "saved" in types
    steps = [e["step"] for e in ev if e["type"] == "step"]
    assert steps[1]["scene3d"]["primitives"][0]["shape"] == "box"
    # server-relative, so links survive a changing server address (tunnel, new domain); the app resolves them
    assert all(e["url"].startswith("/media/tts/") and e["url"].endswith(".wav") for e in ev if e["type"] == "audio")
    assert "tts:wav:Kore" in fake_router.calls  # Gemini voices: WAV (it can't make MP3) and a Gemini voice name
    paid_calls = list(fake_router.calls)

    fake_router.calls.clear()
    again = ask(client, tok, "How does a nested loop print a star pyramid in Python?")  # paraphrase, same words
    assert again[0]["type"] == "cache_hit" and again[0]["similarity"] >= 0.92
    assert [e["type"] for e in again].count("step") == 2 and [e["type"] for e in again].count("audio") == 2
    assert again[-1]["cache_hit"] is True and again[-1]["cost_usd"] < 0.0001
    assert fake_router.calls == ["embed"]  # only the cheap embedding; no tutor/visual/tts calls
    assert {"tutor", "visual", "tts:wav:Kore"} <= set(paid_calls)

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
    ev = ask(client, token(client, "t@beta.dev"), "how does a nested loop print a star pyramid in python")
    assert ev[0]["type"] != "cache_hit" and ev[-1]["cache_hit"] is False


def test_unrelated_question_misses(client, fake_router):
    ev = ask(client, token(client, "t@alpha.dev"), "explain photosynthesis light reactions chlorophyll")
    assert ev[-1]["cache_hit"] is False


def test_memory_recall_reuses_saved_visual(client, fake_router):
    tok = token(client, "t@alpha.dev")
    fake_router.calls.clear()
    ev = ask(client, tok, "RECALL the nested loop star pyramid python")
    types = [e["type"] for e in ev]
    assert "recall" in types and ev[-1]["cache_hit"] is True
    assert "visual" not in fake_router.calls and not any(c.startswith("tts") for c in fake_router.calls)


def test_screen_help_maps_boxes_to_display(client, fake_router):
    shot = base64.b64encode(b"RIFF0000WEBPVP8 fake").decode()
    ev = ask(client, token(client, "t@alpha.dev"), "why does line 3 fail sorting arrays",
             screenshot_webp_b64=shot, screen={"width": 1920, "height": 1080, "scaleFactor": 1.5})
    loc = next(e for e in ev if e["type"] == "locate")
    t = loc["targets"][0]
    assert t["dip"] == {"x": 384.0, "y": 108.0, "width": 768.0, "height": 216.0}
    assert t["physical"]["x"] == 576.0 and ev[-1]["type"] == "done"
    assert "saved" not in [e["type"] for e in ev] and ev[-1]["visual_id"] is None  # about this screen only
    again = ask(client, token(client, "t@alpha.dev"), "why does line 3 fail sorting arrays")
    assert again[0]["type"] != "cache_hit"  # another learner (or screen) never gets that answer replayed


def test_budget_stops_paid_calls_but_not_cache(client, fake_router):
    async def set_budget(v):
        async with SessionLocal() as db:
            (await db.get(Institute, client.ids["alpha"])).monthly_budget_usd = v
            await db.commit()
    run(set_budget(0))
    tok = token(client, "t@alpha.dev")
    ev = ask(client, tok, "brand new topic about blockchain consensus finality")
    assert ev[-1]["type"] == "error" and ev[-1]["code"] == "BudgetExceeded"
    assert ask(client, tok, "how does a nested loop print a star pyramid in python")[-1]["cache_hit"] is True
    run(set_budget(100))


def test_visual_model_switched_off_gives_narrated_captions(client, fake_router):
    fake_router.disabled.add("visual")
    ev = ask(client, token(client, "t@alpha.dev"), "what is recursion with factorial example")
    steps = [e["step"] for e in ev if e["type"] == "step"]
    assert steps and all(not s["canvas_actions"] and s["scene3d"] is None for s in steps) and ev[-1]["type"] == "done"


def test_cancel(client, fake_router):
    with client.websocket_connect("/ws/tutor") as ws:
        ws.send_text(json.dumps({"type": "auth", "token": token(client, "t@alpha.dev")}))
        ws.receive_text()
        ws.send_text(json.dumps({"type": "cancel", "request_id": "x"}))
        assert json.loads(ws.receive_text())["type"] == "cancelled"
        ws.send_text(json.dumps({"type": "ping"}))
        assert json.loads(ws.receive_text())["type"] == "pong"
        ws.send_text("{not json")
        assert json.loads(ws.receive_text())["code"] == "invalid"


# ----------------------------------------------------------------------------- workbench
def wait_built(client, h, cid):
    for _ in range(150):
        course = client.get(f"/workbench/courses/{cid}", headers=h).json()
        if course["status"] in ("ready", "failed"):
            return course
        time.sleep(0.1)
    raise AssertionError("build did not finish")


def test_course_builder_from_transcript(client, fake_router):
    h = {"Authorization": f"Bearer {token(client, 't@alpha.dev')}"}
    c = client.post("/workbench/courses", headers=h, json={
        "title": "Digital marketing batch", "ingredients": {"goals": ["get a job"], "tools": ["Google Search Console"]}}).json()
    client.ids["course"] = c["id"]
    transcript = ("Ramesh Kumar: आज हम SEO पढ़ेंगे। keyword research सबसे पहला step है। Priya, are you following?\n"
                  "Priya Nair: Yes sir, search volume matters.\n") * 40
    r = client.post(f"/workbench/courses/{c['id']}/transcripts", headers=h, data={"text": transcript},
                    files=[("files", ("lecture2.vtt", b"WEBVTT\n\n00:00.000 --> 00:02.000\nbacklinks and guest posting", "text/vtt"))])
    assert r.status_code == 202
    course = wait_built(client, h, c["id"])
    assert course["status"] == "ready", course["error"]
    assert [m["learning_phase"] for m in course["modules"]] == ["FOUNDATION", "MARKET_CAPSTONE"]
    assert all(m["visual_cache_id"] for m in course["modules"]) and course["learning_phase"] == "FOUNDATION"

    topics = {t["title"]: t for m in course["modules"] for t in m["topics"]}
    assert topics["Long tail keywords"]["included"] and not topics["Blockchain marketing"]["included"]  # overview only
    assert not any(t["unlocked"] for t in topics.values())  # students see nothing until the teacher opens topics
    assert topics["Search volume and keyword difficulty"]["lesson"]["sections"]  # in-depth lesson per taught topic
    assert topics["Blockchain marketing"]["lesson"] is None

    hits = client.get("/workbench/search", headers=h, params={"q": "keyword research SEO Priya", "course_id": c["id"]}).json()
    assert any(x["source_type"] == "transcript" for x in hits)
    assert not any("Priya" in x["text"] or "Ramesh" in x["text"] for x in hits)  # names never stored
    assert any("Student 1" in x["text"] for x in hits)

    vault = client.get("/workbench/vault", headers=h).json()
    assert vault and client.get(f"/workbench/vault/{vault[0]['id']}", headers=h).json()["timeline"]["steps"]
    mod = course["modules"][0]["id"]
    assert client.post(f"/workbench/modules/{mod}/pins", headers=h, json={"visual_id": vault[0]["id"]}).json()["pinned_visual_ids"]
    long_tail = topics["Long tail keywords"]["id"]
    assert client.patch(f"/workbench/topics/{long_tail}", headers=h, json={"unlocked": True}).json()["unlocked"]

    # Lecture 2 a week later: rebuild from all lectures; pins, topic choices and lessons survive; old lecture not re-read.
    fake_router.calls.clear()
    assert client.post(f"/workbench/courses/{c['id']}/transcripts", headers=h,
                       data={"text": "Teacher: today crawl errors and sitemaps"}).status_code == 202
    again = wait_built(client, h, c["id"])
    assert again["status"] == "ready", again["error"]
    assert again["modules"][0]["id"] == mod and again["modules"][0]["pinned_visual_ids"] == [vault[0]["id"]]
    assert {t["title"]: t for m in again["modules"] for t in m["topics"]}["Long tail keywords"]["unlocked"]
    assert fake_router.calls.count("course") == 2  # notes for the new lecture + the outline; no lessons redone

    student = {"Authorization": f"Bearer {token(client, 's@alpha.dev')}"}
    assert client.post("/workbench/courses", headers=student, json={"title": "nope"}).status_code == 403
    for path in ("/workbench/courses", f"/workbench/courses/{c['id']}", "/workbench/vault"):
        assert client.get(path, headers=student).status_code == 403  # students never see the full course
    other = {"Authorization": f"Bearer {token(client, 't@beta.dev')}"}
    assert client.get(f"/workbench/courses/{c['id']}", headers=other).status_code == 404


def test_serverless_build_runs_in_resumable_steps_and_stores_audio_in_postgres(client, fake_router, monkeypatch):
    """Vercel mode: nothing runs after a response, so the Workbench's polls drive the build one short step at a
    time; narration lives in Postgres (no persistent disk)."""
    import app.routers.workbench as wb
    import app.services.voice_tts as vt
    from app.config import get_settings
    from app.models import Course, MediaBlob
    monkeypatch.setattr(get_settings(), "serverless", True)
    monkeypatch.setattr(wb, "STEP_SECONDS", 0)  # out of time immediately: each step does exactly one unit of work
    monkeypatch.setattr(vt, "_store", None)
    h = {"Authorization": f"Bearer {token(client, 't@alpha.dev')}"}
    c = client.post("/workbench/courses", headers=h, json={"title": "Serverless course"}).json()
    assert client.post(f"/workbench/courses/{c['id']}/transcripts", headers=h,
                       data={"text": "Teacher: keyword research and search volume basics"}).status_code == 202
    assert client.get(f"/workbench/courses/{c['id']}", headers=h).json()["status"] == "generating"  # nothing ran yet
    steps, course = 0, None
    while steps < 40:
        course = client.post(f"/workbench/courses/{c['id']}/build-step", headers=h).json()
        steps += 1
        if course["status"] != "generating":
            break
    assert course["status"] == "ready", course["error"]
    assert steps > 5  # index, notes, outline, each lesson and each module visual were separate steps
    assert all(m["visual_cache_id"] for m in course["modules"])
    assert all(t["lesson"] for m in course["modules"] for t in m["topics"] if t["included"])

    async def lease_and_audio():
        async with SessionLocal() as db:
            row = await db.get(Course, uuid.UUID(c["id"]))
            blob = (await db.execute(select(MediaBlob))).scalars().first()
            return row.build_lease_until, blob.key if blob else None
    lease, key = run(lease_and_audio())
    assert lease is None and key  # lease released; narration stored in Postgres
    audio = client.get(f"/media/{key}")
    assert audio.status_code == 200 and audio.headers["content-type"] == "audio/wav"
    assert "immutable" in audio.headers["cache-control"]
    assert client.get("/media/../app/config.py").status_code == 404
    assert client.get("/media/tts/zz/nothere.wav").status_code == 404


def test_build_lease_lets_only_one_builder_work(client):
    from app.models import Course
    from app.services.course_generator import claim

    async def go():
        async with SessionLocal() as db:
            course = Course(institute_id=client.ids["alpha"], title="Lease", status="generating", today_topic_ids=[])
            db.add(course)
            await db.commit()
            first, second = await claim(db, course.id), await claim(db, course.id)
            await db.execute(update(Course).where(Course.id == course.id).values(build_lease_until=None))
            await db.commit()
            return first, second, await claim(db, course.id)
    assert run(go()) == (True, False, True)  # a held lease blocks; a released (or expired) one can be taken


def test_neon_style_database_urls_work_with_asyncpg():
    from app.config import asyncpg_url
    assert asyncpg_url("postgres://u:p@ep-1.neon.tech/neondb?sslmode=require&channel_binding=require") == \
        "postgresql+asyncpg://u:p@ep-1.neon.tech/neondb?ssl=require"
    assert asyncpg_url("postgresql://u:p@db:5432/tutor") == "postgresql+asyncpg://u:p@db:5432/tutor"


def test_topic_gating_and_student_panel(client, fake_router):
    h = {"Authorization": f"Bearer {token(client, 't@alpha.dev')}"}
    cid = client.ids["course"]
    course = client.get(f"/workbench/courses/{cid}", headers=h).json()
    topics = {t["title"]: t for m in course["modules"] for t in m["topics"]}
    student_tok = token(client, "s@alpha.dev")
    sh = {"Authorization": f"Bearer {student_tok}"}

    # not enrolled yet: no course, no questions
    assert client.get("/learn/courses", headers=sh).json() == []
    assert ask(client, student_tok, "what is search volume", course_id=cid)[-1]["code"] == "http_404"
    assert client.post(f"/workbench/courses/{cid}/students", headers=h, json={"email": "s@alpha.dev"}).status_code == 201
    new = client.post(f"/workbench/courses/{cid}/students", headers=h, json={"email": "new.kid@alpha.dev"})
    assert new.status_code == 422  # new account needs a first password
    assert client.post(f"/workbench/courses/{cid}/students", headers=h,
                       json={"email": "s@beta.dev"}).status_code == 409  # another institute's student
    assert len(client.get(f"/workbench/courses/{cid}/students", headers=h).json()) == 1

    # today's class: only these (plus earlier opened) topics are visible and askable
    today = [topics["Search volume and keyword difficulty"]["id"]]
    assert client.put(f"/workbench/courses/{cid}/today", headers=h,
                      json={"topic_ids": [topics["Blockchain marketing"]["id"]]}).status_code == 422  # not taught
    assert client.put(f"/workbench/courses/{cid}/today", headers=h, json={"topic_ids": today}).status_code == 200
    mine = client.get(f"/learn/courses/{cid}", headers=sh).json()
    seen = [t["title"] for m in mine["modules"] for t in m["topics"]]
    assert sorted(seen) == ["Long tail keywords", "Search volume and keyword difficulty"]
    assert [m["title"] for m in mine["modules"]] == ["Keyword research"]  # the audit module isn't even listed
    assert next(t for m in mine["modules"] for t in m["topics"] if t["today"])["lesson"]["practice"]

    fake_router.calls.clear()
    ok = ask(client, student_tok, "what is search volume and keyword difficulty", course_id=cid)
    assert ok[-1]["type"] == "done" and not ok[-1].get("off_topic")
    assert "tutor" in fake_router.calls

    for q, expect in [("how do I fix crawl errors broken links in a technical audit", "comes later"),
                      ("blockchain marketing trends", "isn't part of this course"),
                      ("photosynthesis chlorophyll light reactions", "outside the topics")]:
        fake_router.calls.clear()
        ev = ask(client, student_tok, q, course_id=cid)
        off = next(e for e in ev if e["type"] == "off_topic")
        assert expect in off["message"] and ev[-1]["off_topic"] is True
        assert fake_router.calls == ["embed"]  # refused before any paid model call
    assert ask(client, student_tok, "what is search volume")[-1]["code"] == "http_422"  # students must pick a course
    fake_router.calls.clear()
    shot = base64.b64encode(b"RIFF0000WEBPVP8 fake").decode()
    ev = ask(client, student_tok, "blockchain marketing trends", course_id=cid, screenshot_webp_b64=shot,
             screen={"width": 1920, "height": 1080, "scaleFactor": 1})
    assert ev[-1]["off_topic"] is True and fake_router.calls == ["embed"]  # no paid vision call for off-topic

    # topic visual: teacher prepares it; students get it only while the topic is open
    vis = client.post(f"/workbench/topics/{today[0]}/visual", headers=h).json()
    assert client.get(f"/learn/topics/{today[0]}/visual", headers=sh).json()["timeline"]["steps"]
    client.patch(f"/workbench/topics/{today[0]}", headers=h, json={"unlocked": False})
    assert client.get(f"/learn/topics/{today[0]}/visual", headers=sh).status_code == 404
    assert vis["visual_cache_id"]
    assert client.get(f"/workbench/courses/{cid}", headers=h).json()["today_topic_ids"] == []


def test_answers_hold_no_db_connection_while_models_run(client, fake_router):
    """30 students asking at once must not exhaust the connection pool: nothing is held during model calls."""
    shot = base64.b64encode(b"RIFF0000WEBPVP8 fake").decode()
    ask(client, token(client, "t@alpha.dev"), "explain binary search halving the range",
        screenshot_webp_b64=shot, screen={"width": 1280, "height": 720, "scaleFactor": 1})
    assert len(fake_router.held_during_calls) == 3 and set(fake_router.held_during_calls) == {0}  # vision, tutor, visual


def test_failed_answer_still_bills_paid_calls(client, fake_router):
    """A request that fails (or is cancelled) after paid calls must still count against the budget."""
    async def tutor_rows():
        async with SessionLocal() as db:
            return (await db.execute(select(func.count()).select_from(UsageEvent)
                                     .where(UsageEvent.task.in_(["tutor", "visual"])))).scalar()
    before = run(tutor_rows())
    fake_router.fail_visual = True
    ev = ask(client, token(client, "t@alpha.dev"), "explain dijkstra shortest path priority queue")
    assert ev[-1]["type"] == "error"
    assert run(tutor_rows()) == before + 2  # the plan and the half-finished visual stream are both recorded


def test_login_is_rate_limited_per_account_even_with_fake_tokens(client, monkeypatch):
    import app.main as main
    from app.security import limiter
    monkeypatch.setattr(main.settings, "login_limit_per_minute", 3)
    limiter._hits.pop("login:t@alpha.dev", None)
    codes = [client.post("/auth/login", headers={"Authorization": f"Bearer fake{i}"},
                         json={"email": "T@alpha.dev ", "password": "wrong-guess"}).status_code for i in range(5)]
    assert codes == [401, 401, 401, 429, 429]  # fake tokens and case/space tricks don't buy fresh attempts
    assert client.post("/auth/login", json={"email": "s@alpha.dev", "password": "password-123"}).status_code == 200
    limiter._hits.pop("login:t@alpha.dev", None)  # classmates behind the same school IP still sign in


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
    ev = ask(client, token(client, "t@beta.dev"), "what is recursion with factorial example")
    assert ev[0]["type"] == "cache_hit"  # cloned library serves the other institute for free


def test_admin_manages_people(client):
    h = {"Authorization": f"Bearer {token(client, 'owner@test.dev', 'owner-password-123')}"}
    alpha = str(client.ids["alpha"])
    r = client.post("/admin/users", headers=h, json={"email": "New.Teacher@alpha.dev", "password": "first-pass-123",
                                                     "role": "teacher", "institute_id": alpha})
    assert r.status_code == 201
    people = client.get("/admin/users", headers=h, params={"institute_id": alpha}).json()
    new = next(u for u in people if u["email"] == "new.teacher@alpha.dev")
    assert new["role"] == "teacher" and new["active"] and "password_hash" not in json.dumps(people)
    assert {u["email"] for u in client.get("/admin/users", headers=h).json()} == {"owner@test.dev"}  # platform admins
    tok = token(client, "new.teacher@alpha.dev", "first-pass-123")
    client.patch(f"/admin/users/{new['id']}", headers=h, json={"password": "second-pass-456"})
    assert client.post("/auth/login", json={"email": "new.teacher@alpha.dev", "password": "first-pass-123"}).status_code == 401
    assert client.patch(f"/admin/users/{new['id']}", headers=h, json={"active": False}).json()["active"] is False
    assert client.get("/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401  # locked out at once
    me = client.get("/admin/users", headers=h).json()[0]["id"]
    assert client.patch(f"/admin/users/{me}", headers=h, json={"active": False}).status_code == 422
    teacher = {"Authorization": f"Bearer {token(client, 't@alpha.dev')}"}
    assert client.get("/admin/users", headers=teacher).status_code == 403


def test_admin_saves_provider_keys_encrypted_and_routes_models(client):
    from app.models import ModelSetting, ProviderKey
    from app.services.model_router import router as real_router, unpriced_models
    h = {"Authorization": f"Bearer {token(client, 'owner@test.dev', 'owner-password-123')}"}
    teacher = {"Authorization": f"Bearer {token(client, 't@alpha.dev')}"}
    body = {"kind": "openai", "api_key": "sk-3d-secret-9876", "api_base": "https://3d.example.com/v1"}
    assert client.put("/admin/providers/studio3d", headers=teacher, json=body).status_code == 403
    assert client.put("/admin/providers/studio3d", headers=h, json={**body, "api_base": "http://x"}).status_code == 422
    assert client.put("/admin/providers/Bad Name", headers=h, json=body).status_code == 422
    saved = client.put("/admin/providers/studio3d", headers=h, json=body).json()
    assert saved["key_hint"] == "9876" and "api_key" not in saved and "sk-3d" not in json.dumps(saved)
    listed = client.get("/admin/providers", headers=h).json()
    assert "sk-3d-secret" not in json.dumps(listed) and "openai" in listed["kinds"]

    async def stored():
        async with SessionLocal() as db:
            return (await db.get(ProviderKey, "studio3d")).api_key_enc
    assert "sk-3d-secret" not in run(stored())  # encrypted at rest

    # route the 3D/visual task to the new provider; LiteLLM can't price it, so the admin enters the price
    half = client.put("/admin/models/visual", headers=h, json={"model": "studio3d/scene-pro", "price_input": 1.5})
    assert half.status_code == 422  # output tokens would be free
    r = client.put("/admin/models/visual", headers=h, json={"model": "studio3d/scene-pro", "enabled": True,
                                                            "price_input": 1.5, "price_output": 6.0}).json()
    assert r["price_output"] == 6.0
    row = next(m for m in client.get("/admin/models", headers=h).json() if m["task"] == "visual")
    assert row["model"] == "studio3d/scene-pro" and row["priced"] and row["key_present"]
    assert real_router.target("studio3d/scene-pro") == (
        "openai/scene-pro", {"api_key": "sk-3d-secret-9876", "api_base": "https://3d.example.com/v1"})
    assert not any(m.startswith("visual=") for m in unpriced_models(real_router))
    # keep the key when the admin edits only the base URL
    client.put("/admin/providers/studio3d", headers=h, json={"kind": "openai", "api_base": "https://3d2.example.com/v1"})
    assert run(stored()) and client.get("/admin/providers", headers=h).json()["providers"][0]["key_hint"] == "9876"

    # changing the embedding model while vectors exist would silently break search and the cache
    clash = client.put("/admin/models/embed", headers=h, json={"model": "openai/text-embedding-3-small"})
    assert clash.status_code == 409 and "stop matching" in clash.json()["detail"]
    assert client.put("/admin/models/embed", headers=h, params={"reembed": "true"},
                      json={"model": "openai/text-embedding-3-small"}).status_code == 200

    async def reset():
        async with SessionLocal() as db:
            await db.delete(await db.get(ModelSetting, "visual"))
            await db.delete(await db.get(ModelSetting, "embed"))
            await db.commit()
    run(reset())
    assert client.delete("/admin/providers/studio3d", headers=h).json()["deleted"] is True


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


def test_anonymise_replaces_speakers_mentions_and_roster():
    from app.services.anonymise import anonymise
    text = ("WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n<v Ramesh Kumar>Today loops. Riya, see the board?</v>\n"
            "<v Riya Sharma>Yes sir.</v>\nRamesh Kumar: Example: for i in range(3). Ask Arjun Mehta. Mark, any doubt?\n"
            "Riya Sharma: Three times, Ramesh sir. Mark this line, Ms Iyer said.\n")
    out = anonymise(text, remove=["ms iyer"], roster=["arjun.mehta@x.in", "mark.jones@x.in"])
    assert not any(n in out for n in ("Ramesh", "Riya", "Sharma", "Kumar", "Arjun", "Iyer", "-->", "WEBVTT"))
    assert "Teacher: Today loops. Student 1, see the board?" in out and "Example: for i" in out
    assert "a student, any doubt?" in out and "Mark this line" in out  # addressed name goes; the verb stays


def test_anonymise_leaves_lecture_labels_alone():
    from app.services.anonymise import anonymise
    lecture = "\n".join(["Pandas: a library for tables.", "We load a CSV first.", "Then we group rows.",
                          "Pandas: groupby sums each group.", "That is today.", "Questions next time."])
    assert anonymise(lecture) == lecture  # not a speaker transcript: "Pandas" is not a person


def test_partial_model_override_keeps_other_tasks(monkeypatch):
    from app.config import Settings
    monkeypatch.setenv("TUTOR_MODELS", '{"tutor": "anthropic/other"}')
    m = Settings().models
    assert m["tutor"] == "anthropic/other" and m["embed"] == "gemini/gemini-embedding-2"
    monkeypatch.setenv("TUTOR_MODELS", '{"tutr": "x/y"}')
    with pytest.raises(ValidationError):
        Settings()


def test_bad_secrets_key_is_refused_at_startup(monkeypatch):
    from app.config import Settings, get_settings
    monkeypatch.setenv("TUTOR_SECRETS_KEY", "mysecret")
    get_settings.cache_clear()
    try:
        with pytest.raises(RuntimeError, match="TUTOR_SECRETS_KEY"):
            get_settings()
    finally:
        monkeypatch.delenv("TUTOR_SECRETS_KEY")
        get_settings.cache_clear()
    assert Settings().secrets_key == ""


def test_migrations_match_models():
    from alembic import command
    from alembic.config import Config
    from app.database import BACKEND_DIR
    command.check(Config(str(BACKEND_DIR / "alembic.ini")))  # raises if models changed without a migration


def test_unpriced_models_are_reported(monkeypatch):
    from app.config import get_settings
    from app.services.model_router import unpriced_models
    monkeypatch.setitem(get_settings().models, "course", "deepseek/deepseek-v4.1-flash")
    assert "course=deepseek/deepseek-v4.1-flash" in unpriced_models()  # not in LiteLLM's price table
    assert unpriced_models() == ["course=deepseek/deepseek-v4.1-flash"]  # every Gemini default is priced
    monkeypatch.setitem(get_settings().price_overrides, "deepseek/deepseek-v4.1-flash", {"input": 0.1, "output": 0.4})
    assert not any(m.startswith("course=") for m in unpriced_models())


def test_price_override_and_unknown_model(monkeypatch):
    from app.config import get_settings
    monkeypatch.setitem(get_settings().price_overrides, "openai/gpt-6.1-sol", {"input": 2.0, "output": 8.0, "cached_input": 0.2})
    assert price_of("openai/gpt-6.1-sol", 1_000_000, 0, 1_000_000) == pytest.approx(10.0)
    assert price_of("vendor/definitely-not-a-model", 10, 0, 10) is None
    _ = uuid
