import re

import pytest
from fastapi.testclient import TestClient

from app.db import session_scope
from app.main import app
from app.models import Course, Institution, User
from app.services import hash_password
from app.worker import run_once


def login(client: TestClient, email: str, password: str):
    page = client.get("/admin/login")
    csrf = re.search(r'name="csrf" value="([^"]+)"', page.text).group(1)
    return client.post("/admin/login", data={"email": email, "password": password, "csrf": csrf}, follow_redirects=False)


def csrf_of(client: TestClient, url: str) -> str:
    return re.search(r'name="csrf" value="([^"]+)"', client.get(url).text).group(1)


@pytest.fixture(scope="module")
def tenants():
    with session_scope() as db:
        ids = {}
        for slug in ("alpha", "beta"):
            inst = Institution(name=slug.title(), slug=slug)
            db.add(inst)
            db.flush()
            db.add(Course(institution_id=inst.id, code="C1", title=f"{slug} course"))
            db.add(User(email=f"teacher@{slug}.test", role="teacher", institution_id=inst.id,
                        password_hash=hash_password("teacher-pass-123")))
            ids[slug] = inst.id
        return ids


def test_login_required_and_bad_password():
    with TestClient(app) as c:
        assert c.get("/admin", follow_redirects=False).status_code == 303
        r = login(c, "owner@test.local", "wrong-password")
        assert "Invalid email or password" in r.text


def test_owner_can_see_dashboard_and_create_institution(tenants):
    with TestClient(app) as c:
        assert login(c, "owner@test.local", "owner-password-123").status_code == 303
        assert "Dashboard" in c.get("/admin").text
        tok = csrf_of(c, "/admin/institutions")
        r = c.post("/admin/institutions", data={"name": "Gamma", "slug": "gamma", "plan": "pilot", "csrf": tok})
        assert r.status_code == 200 and "Gamma" in r.text
        # missing CSRF is rejected
        assert c.post("/admin/institutions", data={"name": "X", "slug": "x"}).status_code == 400


def test_teacher_submits_transcript_and_tenant_isolation(tenants):
    with TestClient(app) as c:
        login(c, "teacher@alpha.test", "teacher-pass-123")
        assert c.get("/admin/institutions").status_code == 403  # teachers cannot manage tenants
        with session_scope() as db:
            alpha_course = db.query(Course).filter_by(institution_id=tenants["alpha"]).one().id
            beta_course = db.query(Course).filter_by(institution_id=tenants["beta"]).one().id
        tok = csrf_of(c, "/admin/lectures/new")
        r = c.post("/admin/lectures", data={"course_id": beta_course, "input_kind": "transcript", "mode": "authentic",
                                            "text": "hello", "csrf": tok})
        assert r.status_code == 404  # cannot write into another institution
        r = c.post("/admin/lectures", data={"course_id": alpha_course, "input_kind": "transcript", "mode": "authentic",
                                            "text": "Energy is conserved. Energy changes form. " * 5, "csrf": tok},
                   follow_redirects=False)
        assert r.status_code == 303
        lecture_url = r.headers["location"]
        while run_once():
            pass
        page = c.get(lecture_url).text
        assert "ready for review" in page
        lesson_id = re.search(r'/lessons/([0-9a-f-]{36})"', page).group(1)
        assert c.get(f"/lessons/{lesson_id}").status_code == 200
    with TestClient(app) as other:
        login(other, "teacher@beta.test", "teacher-pass-123")
        assert other.get(lecture_url).status_code == 404
        assert other.get(f"/lessons/{lesson_id}").status_code == 404  # unpublished + other tenant
    with TestClient(app) as anon:
        assert anon.get(f"/lessons/{lesson_id}").status_code == 404


def test_api_key_ingestion(tenants):
    with TestClient(app) as c:
        login(c, "owner@test.local", "owner-password-123")
        tok = csrf_of(c, "/admin/institutions")
        r = c.post(f"/admin/institutions/{tenants['beta']}/api-key", data={"csrf": tok})
        key = re.search(r"(vel_[A-Za-z0-9_-]{20,})", r.text).group(1)
    with TestClient(app) as api:
        assert api.post("/api/v1/lectures", data={"course_code": "C1", "input_kind": "topics", "text": "x"},
                        headers={"X-API-Key": "vel_wrong"}).status_code == 401
        r = api.post("/api/v1/lectures", headers={"X-API-Key": key},
                     data={"course_code": "C1", "input_kind": "topics", "text": "Photosynthesis\nCalvin cycle"})
        assert r.status_code == 202, r.text
        lid = r.json()["lecture_id"]
        bad = api.post("/api/v1/lectures", headers={"X-API-Key": key},
                       data={"course_code": "C1", "input_kind": "transcript", "text": "a"},
                       files={"file": ("x.txt", b"b", "text/plain")})
        assert bad.status_code == 422  # exactly one input
        while run_once():
            pass
        st = api.get(f"/api/v1/lectures/{lid}", headers={"X-API-Key": key}).json()
        assert st["run"]["status"] == "succeeded" and st["lessons"]
