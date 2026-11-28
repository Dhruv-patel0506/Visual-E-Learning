import re
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.db import session_scope
from app.main import app
from app.models import Course, Institution, Lecture, User
from app.services import hash_password
from app.worker import scan_inbox

BATCH = Path(__file__).parent / "fixtures" / "teams_batch"


def _login(c: TestClient, email: str, pw: str):
    csrf = re.search(r'name="csrf" value="([^"]+)"', c.get("/admin/login").text).group(1)
    return c.post("/admin/login", data={"email": email, "password": pw, "csrf": csrf}, follow_redirects=False)


def test_bad_inbox_folder_is_parked_and_does_not_block_others():
    inbox = get_settings().inbox_dir / "inboxinst"
    with session_scope() as db:
        db.add(Institution(name="Inbox", slug="inboxinst"))
    bad = inbox / "broken-batch"
    bad.mkdir(parents=True)
    (bad / "_batch.json").write_text("{not json")
    (bad / "2026-01-01.vtt").write_text("WEBVTT")
    good = inbox / "MKT1"  # course folder: paired .vtt/.txt must become ONE lecture
    shutil.copytree(BATCH, good, ignore=shutil.ignore_patterns("_batch.json"))
    for p in [*bad.iterdir(), *good.iterdir()]:
        import os
        os.utime(p, (0, 0))  # look "finished copying"
    assert scan_inbox() == 1
    assert (inbox / ".failed").exists() and not bad.exists()
    with session_scope() as db:
        course = db.query(Course).filter_by(code="MKT1").one()
        assert db.query(Lecture).filter_by(course_id=course.id).count() == 1
    assert scan_inbox() == 0  # nothing re-imported


def test_production_refuses_default_secrets(monkeypatch):
    monkeypatch.setenv("VEL_ENV", "production")
    get_settings.cache_clear()
    try:
        monkeypatch.setenv("VEL_ADMIN_PASSWORD", Settings.model_fields["admin_password"].default)
        with pytest.raises(RuntimeError, match="VEL_ADMIN_PASSWORD, VEL_SESSION_SECRET"):
            get_settings()
        monkeypatch.setenv("VEL_ADMIN_PASSWORD", "a-real-password-123")
        monkeypatch.setenv("VEL_SESSION_SECRET", "short")
        with pytest.raises(RuntimeError, match="min 32"):
            get_settings()
        monkeypatch.setenv("VEL_SESSION_SECRET", "x" * 40)
        assert get_settings().env == "production"
    finally:
        get_settings.cache_clear()
        monkeypatch.delenv("VEL_ENV")
        assert Settings().env == "development"


def test_suspended_institution_blocks_login_and_existing_sessions():
    with session_scope() as db:
        inst = Institution(name="Susp", slug="susp")
        db.add(inst)
        db.flush()
        db.add(User(email="t@susp.test", role="teacher", institution_id=inst.id, password_hash=hash_password("teacher-pass-123")))
        inst_id = inst.id
    with TestClient(app) as c:
        assert _login(c, "t@susp.test", "teacher-pass-123").status_code == 303
        assert c.get("/admin", follow_redirects=False).status_code == 200
        with session_scope() as db:
            db.get(Institution, inst_id).status = "suspended"
        assert c.get("/admin", follow_redirects=False).status_code == 303  # session no longer valid
        assert c.get("/api/v1/catalog").status_code == 401
    with TestClient(app) as c2:
        assert "Invalid email or password" in _login(c2, "t@susp.test", "teacher-pass-123").text


def test_admin_batch_upload_streams_files_and_pairs_them():
    with session_scope() as db:
        inst = Institution(name="Up", slug="upinst")
        db.add(inst)
        db.flush()
        db.add(User(email="a@up.test", role="institution_admin", institution_id=inst.id,
                    password_hash=hash_password("admin-pass-123")))
        inst_id = inst.id
    with TestClient(app) as c:
        _login(c, "a@up.test", "admin-pass-123")
        csrf = re.search(r'name="csrf" value="([^"]+)"', c.get("/admin/import").text).group(1)
        files = [("files", (f.name, f.read_bytes(), "application/octet-stream")) for f in sorted(BATCH.iterdir())]
        r = c.post("/admin/import", data={"institution_id": inst_id, "csrf": csrf}, files=files)
        assert "1 lectures queued" in r.text and "too short" in r.text
