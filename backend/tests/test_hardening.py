import re
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Column, Integer, MetaData, String, Table, create_engine, inspect

import app.db as dbmod
from app.db import session_scope
from app.main import app
from app.models import Course, Institution, Lecture, ProcessingRun, User
from app.pipeline.orchestrator import create_run
from app.providers import scraper as sc
from app.services import hash_password
from app.worker import STALE_AFTER, claim_next


# ----------------------------------------------------------------------------- 14: job claiming
def test_claim_is_exclusive_and_stale_runs_are_reclaimed():
    with session_scope() as db:
        db.query(ProcessingRun).filter(ProcessingRun.status == "queued").update({"status": "succeeded"})
        inst = Institution(name="Claim", slug="claim")
        db.add(inst)
        db.flush()
        c = Course(institution_id=inst.id, code="C", title="C")
        db.add(c)
        db.flush()
        lec = Lecture(institution_id=inst.id, course_id=c.id, title="x", input_kind="topics", source_text="a")
        db.add(lec)
        db.flush()
        rid = create_run(db, lec).id
    assert claim_next() == rid
    assert claim_next() is None  # a second worker cannot take the same run
    with session_scope() as db:
        db.get(ProcessingRun, rid).locked_at = datetime.now(timezone.utc) - STALE_AFTER - timedelta(minutes=1)
    assert claim_next() == rid  # crashed worker's run is picked up again
    with session_scope() as db:
        db.get(ProcessingRun, rid).status = "succeeded"


# ----------------------------------------------------------------------------- 15 + 9: scraper safety
def _scraper(handler, monkeypatch):
    monkeypatch.setattr(sc, "_host_is_public", lambda host: host != "127.0.0.1")
    s = sc.Scraper(min_interval_s=0)
    s.client = httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)
    return s


def test_redirect_to_internal_address_is_refused(monkeypatch):
    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(302, headers={"location": "http://127.0.0.1/admin"})

    with pytest.raises(sc.ScrapeError, match="private/internal"):
        _scraper(handler, monkeypatch).fetch("https://example.org/page")


def test_connected_peer_must_be_public(monkeypatch):
    class Stream:
        def get_extra_info(self, key):
            return ("10.0.0.7", 443) if key == "server_addr" else None

    monkeypatch.setattr(sc.urllib.request, "getproxies", lambda: {})
    r = httpx.Response(200, extensions={"network_stream": Stream()})
    with pytest.raises(sc.ScrapeError):
        sc.check_connected_peer(r)
    monkeypatch.setattr(sc.urllib.request, "getproxies", lambda: {"https": "http://proxy:8080"})
    sc.check_connected_peer(r)  # behind a proxy the peer is the proxy: documented shortcut


def test_scraper_fetches_and_extracts(monkeypatch):
    html = "<html><title>T</title><body><article><p>" + "Real content. " * 30 + "</p></article></body></html>"

    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /private")
        return httpx.Response(200, text=html, headers={"content-type": "text/html; charset=utf-8"})

    s = _scraper(handler, monkeypatch)
    page = s.fetch("https://example.org/ok")
    assert page.title == "T" and page.text.startswith("Real content.")
    with pytest.raises(sc.ScrapeError, match="robots"):
        s.fetch("https://example.org/private/x")


# ----------------------------------------------------------------------------- 12: additive schema upgrade
def test_add_missing_columns_upgrades_old_database(tmp_path, monkeypatch):
    eng = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    old = MetaData()
    Table("lectures", old, Column("id", String(36), primary_key=True), Column("title", String(300)),
          Column("n", Integer))
    old.create_all(eng)
    monkeypatch.setattr(dbmod, "engine", eng)
    dbmod.Base.metadata.create_all(eng)  # creates the other tables; leaves the old lectures table as is
    added = dbmod.add_missing_columns()
    assert {"lectures.recorded_on", "lectures.taxonomy", "lectures.meta"} <= set(added)
    assert "recorded_on" in {c["name"] for c in inspect(eng).get_columns("lectures")}
    assert dbmod.add_missing_columns() == []  # idempotent


# ----------------------------------------------------------------------------- 13: login throttling
def test_login_is_throttled_after_repeated_failures():
    with session_scope() as db:
        db.add(User(email="victim@test.local", role="teacher", password_hash=hash_password("right-password-1")))
    with TestClient(app) as c:
        def attempt(pw):
            csrf = re.search(r'name="csrf" value="([^"]+)"', c.get("/admin/login").text).group(1)
            return c.post("/admin/login", data={"email": "Victim@test.local", "password": pw, "csrf": csrf},
                          follow_redirects=False)

        for _ in range(10):
            assert "Invalid email or password" in attempt("wrong").text
        r = attempt("right-password-1")
        assert r.status_code == 200 and "Too many failed attempts" in r.text  # even the right password waits
