import re

from fastapi.testclient import TestClient

from app import librarian
from app.db import session_scope
from app.main import app
from app.models import Institution, KnowledgeChunk, User
from app.providers.llm import LLMResult, Usage
from app.services import hash_password


def _setup():
    with session_scope() as db:
        a, b = Institution(name="LibA", slug="liba"), Institution(name="LibB", slug="libb")
        db.add_all([a, b])
        db.flush()
        db.add_all([
            KnowledgeChunk(institution_id=a.id, source_type="lesson", source_id="la", title="SEO basics",
                           url="/lessons/la", text="Off-page SEO means backlinks and guest posting on other websites."),
            KnowledgeChunk(institution_id=b.id, source_type="lesson", source_id="lb", title="Secret B lesson",
                           url="/lessons/lb", text="Guest posting strategy of institution B, private notes on backlinks."),
            KnowledgeChunk(institution_id=None, source_type="web", source_id="w1", title="Photosynthesis",
                           url="https://example.org/p", text="Plants convert light energy into chemical energy."),
        ])
        db.add(User(email="t@liba.test", role="teacher", institution_id=a.id, password_hash=hash_password("teacher-pass-123")))
        return a.id, b.id


A_ID, B_ID = _setup()


def test_search_is_tenant_scoped_and_ranked():
    with session_scope() as db:
        hits = librarian.search(db, "what is guest posting and backlinks", institution_id=A_ID)
        assert [h.chunk.source_id for h in hits] == ["la"]  # B's private lesson never appears
        web = librarian.search(db, "how do plants use light energy", institution_id=A_ID)
        assert web and web[0].chunk.source_type == "web"  # public web passages are shared


class FakeLLM:
    name = "fake"

    def structured(self, *, system, prompt, schema, max_tokens=0):
        assert "[1]" in prompt and "Secret B" not in prompt
        return LLMResult(schema(answer="Guest posting earns backlinks [1].", cited_passages=[1], confidence="high",
                                abstained=False), "fake", "f", Usage(5, 3))


def test_answer_cites_only_retrieved_passages():
    with session_scope() as db:
        a = librarian.ask(db, "guest posting backlinks", institution_id=A_ID, course_id=None, llm=FakeLLM())
        assert a.mode == "llm" and [s["n"] for s in a.sources] == [1] and a.sources[0]["url"] == "/lessons/la"
        none = librarian.ask(db, "zzzz qqqq", institution_id=A_ID, course_id=None, llm=FakeLLM())
        assert none.mode == "no_results" and none.abstained


def test_split_passages_bounds_size():
    parts = librarian.split_passages("\n".join(["word " * 50] * 10) + "\n" + "x" * 2000, size=300)
    assert all(len(p) <= 300 for p in parts) and len(parts) > 5


def test_librarian_api_and_admin_page():
    with TestClient(app) as c:
        csrf = re.search(r'name="csrf" value="([^"]+)"', c.get("/admin/login").text).group(1)
        c.post("/admin/login", data={"email": "t@liba.test", "password": "teacher-pass-123", "csrf": csrf})
        r = c.post("/api/v1/librarian/ask", json={"question": "guest posting backlinks"})
        body = r.json()
        assert r.status_code == 200 and body["mode"] == "extractive"  # no API key in tests
        assert {s["title"] for s in body["sources"]} == {"SEO basics"}
        assert c.post("/api/v1/librarian/ask", json={"question": "x"}).status_code == 422
        assert "passages indexed" in c.get("/admin/librarian").text
    with TestClient(app) as anon:
        assert anon.post("/api/v1/librarian/ask", json={"question": "guest posting"}).status_code == 401
