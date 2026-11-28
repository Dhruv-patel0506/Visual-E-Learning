import hashlib
import hmac
import json
import re
import shutil
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import app.payments as payments
from app import dataset
from app.config import get_settings
from app.db import session_scope
from app.importer import import_batch
from app.main import app
from app.models import Institution, Lesson, Payment, Plan, Subscription, User
from app.services import hash_password
from app.worker import run_once

BATCH = Path(__file__).parent / "fixtures" / "teams_batch"


def _csrf(c, url):
    return re.search(r'name="csrf" value="([^"]+)"', c.get(url).text).group(1)


def _login(c, url, email, pw):
    return c.post(url, data={"email": email, "password": pw, "csrf": _csrf(c, url)}, follow_redirects=False)


@pytest.fixture(scope="module")
def school(tmp_path_factory):
    folder = tmp_path_factory.mktemp("portal-batch")
    for f in BATCH.iterdir():
        shutil.copy(f, folder / f.name)
    with session_scope() as db:
        inst = Institution(name="Portal School", slug="portal-school")
        db.add(inst)
        db.flush()
        db.add(User(email="admin@portal.test", role="institution_admin", institution_id=inst.id,
                    password_hash=hash_password("portal-admin-123")))
        rep = import_batch(db, folder, institution=inst)
        payments.ensure_default_plans(db)
        inst_id, course_id = inst.id, rep.course_id
    while run_once():
        pass
    with session_scope() as db:
        les = db.query(Lesson).filter_by(institution_id=inst_id).one()
        lesson_id = les.id
    return {"inst": inst_id, "course": course_id, "lesson": lesson_id}


@pytest.fixture
def dev_payments(monkeypatch):
    s = get_settings().model_copy(update={"payment_provider": "dev"})
    monkeypatch.setattr(payments, "get_settings", lambda: s)


def test_student_journey_enrol_learn_pay_ask(school, dev_payments):
    with TestClient(app) as admin:
        _login(admin, "/admin/login", "admin@portal.test", "portal-admin-123")
        r = admin.post(f"/admin/courses/{school['course']}/enroll", data={
            "emails": "riya@student.test\nnot-an-email", "create_missing": "1", "csrf": _csrf(admin, "/admin/courses")})
        pw = re.search(r"riya@student.test\s+(\S+)", r.text).group(1)
        assert "1 student(s) enrolled" in r.text and "not an e-mail" in r.text

    with TestClient(app) as s:
        assert s.get("/learn", follow_redirects=False).headers["location"] == "/learn/login"
        assert _login(s, "/learn/login", "riya@student.test", pw).status_code == 303
        lib = s.get("/learn").text
        assert "No lessons published yet" in lib  # still in review
        assert s.get(f"/learn/lessons/{school['lesson']}").status_code == 404
        with session_scope() as db:
            db.get(Lesson, school["lesson"]).status = "published"
        assert f"/learn/lessons/{school['lesson']}" in s.get("/learn").text
        page = s.get(f"/learn/lessons/{school['lesson']}").text
        assert '"progress_url"' in page and '"ask_url"' in page
        assert s.post(f"/learn/progress/{school['lesson']}", json={"module_id": "m1"}).json() == {"ok": True}
        assert "%" in s.get("/learn").text

        ask_url = f"/learn/ask/{school['lesson']}"
        assert s.post(ask_url, json={"question": "what is SEO keyword research"}).status_code == 402  # not paid yet

        r = s.post("/learn/checkout", data={"plan_code": "LIB-MONTH", "csrf": _csrf(s, "/learn/plans")})
        form = dict(re.findall(r'name="(order_id|payment_id|signature)"(?: id="\w+")? value="([^"]*)"', r.text))
        assert "Simulate successful payment" in r.text and form["order_id"].startswith("dev_order_")
        bad = {**form, "signature": "0" * 64, "csrf": _csrf(s, "/learn/plans")}
        assert s.post("/learn/checkout/verify", data=bad).status_code == 400
        ok = s.post("/learn/checkout/verify", data={**form, "csrf": _csrf(s, "/learn/plans")}, follow_redirects=False)
        assert ok.status_code == 303 and "librarian is active" in s.get("/learn/plans").text
        s.post("/learn/checkout/verify", data={**form, "csrf": _csrf(s, "/learn/plans")})  # replay: no double grant
        with session_scope() as db:
            uid = db.query(User).filter_by(email="riya@student.test").one().id
            assert db.query(Subscription).filter_by(user_id=uid).count() == 1

        ans = s.post(ask_url, json={"question": "what is SEO keyword research"})
        assert ans.status_code == 200 and ans.json()["mode"] in ("extractive", "no_results")
        assert s.get("/admin", follow_redirects=False).headers["location"] == "/admin/login"  # students are not staff


def test_renewal_extends_from_current_end(school, dev_payments):
    with session_scope() as db:
        u = User(email="renew@student.test", role="student", institution_id=school["inst"], password_hash="x")
        db.add(u)
        db.flush()
        plan = db.query(Plan).filter_by(code="LIB-MONTH").one()
        prov = payments.get_provider()
        p1, o1 = payments.start_checkout(db, u, plan, prov)
        s1 = payments.complete_payment(db, o1.order_id, o1.checkout["payment_id"])
        p2, o2 = payments.start_checkout(db, u, plan, prov)
        s2 = payments.complete_payment(db, o2.order_id, o2.checkout["payment_id"])
        assert payments._aware(s2.starts_at) == payments._aware(s1.ends_at)  # paying early never loses days


def test_razorpay_signatures_and_webhook(school, monkeypatch):
    s = get_settings().model_copy(update={"payment_provider": "razorpay", "razorpay_key_id": "rzp_test_x",
                                          "razorpay_key_secret": "sec", "razorpay_webhook_secret": "whsec"})
    monkeypatch.setattr(payments, "get_settings", lambda: s)
    prov = payments.RazorpayProvider("rzp_test_x", "sec", "whsec", client=httpx.Client(
        transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"id": "order_ABC123"}))))
    good = hmac.new(b"sec", b"order_ABC123|pay_1", hashlib.sha256).hexdigest()
    assert prov.verify_checkout("order_ABC123", "pay_1", good) and not prov.verify_checkout("order_ABC123", "pay_2", good)
    with session_scope() as db:
        u = User(email="hook@student.test", role="student", institution_id=school["inst"], password_hash="x")
        db.add(u)
        db.flush()
        payments.start_checkout(db, u, db.query(Plan).filter_by(code="LIB-YEAR").one(), prov)
    body = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_9", "order_id": "order_ABC123"}}}}).encode()
    sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    with TestClient(app) as c:
        assert c.post("/api/v1/payments/razorpay/webhook", content=body, headers={"x-razorpay-signature": "bad"}).status_code == 400
        for _ in range(2):  # retried webhook is idempotent
            assert c.post("/api/v1/payments/razorpay/webhook", content=body, headers={"x-razorpay-signature": sig}).status_code == 200
    with session_scope() as db:
        pay = db.query(Payment).filter_by(provider_order_id="order_ABC123").one()
        assert pay.status == "paid" and db.query(Subscription).filter_by(payment_id=pay.id).count() == 1


def test_dev_payments_refused_in_production(monkeypatch):
    s = get_settings().model_copy(update={"payment_provider": "dev", "env": "production"})
    monkeypatch.setattr(payments, "get_settings", lambda: s)
    with pytest.raises(payments.PaymentError):
        payments.get_provider()


def test_dataset_export_respects_consent_and_privacy(school, tmp_path):
    with session_scope() as db:
        for inst in db.query(Institution).all():  # isolate from other test modules' institutions
            inst.settings = {**(inst.settings or {}), "training_consent": False}
        assert dataset.export_dataset(db, out_root=tmp_path / "a")["lectures"] == 0
        inst = db.get(Institution, school["inst"])
        inst.settings = {**(inst.settings or {}), "training_consent": True}
        db.flush()
        strict = dataset.export_dataset(db, out_root=tmp_path / "b")
        assert strict["lectures"] == 1 and sum(strict["counts"].values()) == 0  # baseline labels excluded
        m = dataset.export_dataset(db, include_baseline=True, out_root=tmp_path / "c")
    assert m["counts"]["refine"] > 0 and m["counts"]["categorize"] > 0
    out = tmp_path / "c" / m["version"]
    rows = [json.loads(x) for x in (out / "refine.jsonl").read_text().splitlines()]
    assert {r["split"] for r in rows} <= {"train", "validation", "test"} and len({r["split"] for r in rows}) == 1
    blob = "".join(p.read_text() for p in out.glob("*.jsonl"))
    for name in ("Riya", "Vikram", "Anil K"):
        assert name not in blob  # speaker names never exported
    assert json.loads((out / "manifest.json").read_text())["files"]["refine.jsonl"] == \
        hashlib.sha256((out / "refine.jsonl").read_bytes()).hexdigest()
