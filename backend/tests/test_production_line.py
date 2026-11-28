import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import session_scope
from app.importer import import_batch
from app.main import app
from app.models import Institution, Lecture, Lesson, ProcessingRun, User
from app.pipeline import baseline
from app.pipeline.contracts import RawTranscript, Topic, TopicOutline
from app.pipeline.orchestrator import STAGES, package_path
from app.pipeline.speakers import assign_roles
from app.pipeline.stages import intelligence as intel
from app.pipeline.stages.ingest import parse_transcript_text
from app.providers.llm import Usage
from app.providers.scraper import ScrapeError, check_url, extract_main_text
from app.services import hash_password
from app.worker import run_once

BATCH = Path(__file__).parent / "fixtures" / "teams_batch"


# ----------------------------------------------------------------------------- ingest: Teams formats
def test_teams_vtt_keeps_speakers_and_merges_turns():
    segs = parse_transcript_text((BATCH / "2026-10-06.vtt").read_text(), ".vtt")
    assert segs[0].speaker == "Riya S. Shah" and segs[0].start_ms == 5000
    # consecutive teacher cues (20s-44s) merged into one turn
    merged = next(s for s in segs if "एसईओ यानी" in s.text)
    assert "कीवर्ड रिसर्च सबसे पहला" in merged.text and merged.end_ms == 44000


def test_teams_txt_speaker_lines_and_truncation():
    segs = parse_transcript_text((BATCH / "2026-10-06.txt").read_text(), ".txt")
    assert [s.speaker for s in segs] == ["Riya S. Shah", "Anil K"]
    assert "�" not in segs[-1].text


def test_roles_from_faculty_and_anonymisation():
    raw = RawTranscript(source_kind="transcript", segments=parse_transcript_text((BATCH / "2026-10-06.vtt").read_text(), ".vtt"))
    roles, info = assign_roles(raw, ["anil.k@school.test"])
    assert roles["Anil K"] == ("Teacher", "teacher")
    assert roles["Riya S. Shah"] == ("Student 1", "student") and roles["Vikram P. Joshi"] == ("Student 2", "student")
    # without faculty metadata, the most talkative speaker is the teacher
    assert assign_roles(raw, [])[0]["Anil K"][1] == "teacher"


# ----------------------------------------------------------------------------- scraper
def test_extract_main_text_drops_boilerplate():
    html = """<html><head><title>SEO basics</title><script>var x=1</script></head><body>
    <nav>Home | About</nav><div class="cookie-banner">Accept cookies</div>
    <article><h1>Search engine optimisation</h1><p>SEO improves visibility in search results.</p>
    <ul><li>Keyword research</li><li>On-page SEO</li></ul></article><footer>© 2026</footer></body></html>"""
    title, text = extract_main_text(html)
    assert title == "SEO basics"
    assert "## Search engine optimisation" in text and "- Keyword research" in text
    for junk in ("var x", "Home | About", "Accept cookies", "© 2026"):
        assert junk not in text


@pytest.mark.parametrize("url", ["file:///etc/passwd", "http://127.0.0.1/admin", "http://localhost:8000/",
                                 "http://10.0.0.5/", "http://user:pw@example.com/", "ftp://example.com/x"])
def test_scraper_refuses_unsafe_urls(url):
    with pytest.raises(ScrapeError):
        check_url(url)


def test_offline_research_uses_discovery_and_scraped_text():
    outline = TopicOutline(course_title="c", subject="Marketing", summary="s",
                           topics=[Topic(id="t1", title="SEO", summary="s", research_queries=["SEO"])])
    fetched = []

    def discover(q):
        return [{"title": "SEO - Wikipedia", "url": "https://en.wikipedia.org/wiki/Search_engine_optimization"}]

    def fetch(url, topic):
        from app.pipeline.contracts import ScrapedPage
        fetched.append((url, topic))
        return ScrapedPage(url=url, title="SEO", chars=40), "Search engine optimization is the process of improving..."

    u = Usage()
    pack = intel.research(outline, None, u, max_searches=2, enabled=True, fetch_page=fetch, discover=discover)
    assert fetched == [("https://en.wikipedia.org/wiki/Search_engine_optimization", "t1")]
    assert pack.topics[0].deep_notes.startswith("Search engine optimization")
    assert pack.topics[0].sources[0].url.endswith("Search_engine_optimization") and u.pages_scraped == 1


# ----------------------------------------------------------------------------- batch import -> package
@pytest.fixture(scope="module")
def imported(tmp_path_factory):
    folder = tmp_path_factory.mktemp("batch")
    for f in BATCH.iterdir():
        shutil.copy(f, folder / f.name)
    with session_scope() as db:
        inst = Institution(name="School", slug="school-pl")
        db.add(inst)
        db.flush()
        db.add(User(email="admin@school-pl.test", role="institution_admin", institution_id=inst.id,
                    password_hash=hash_password("school-admin-123")))
        rep = import_batch(db, folder, institution=inst)
        inst_id = inst.id
    while run_once():
        pass
    return rep, inst_id


def test_batch_import_pairs_files_and_skips_stub(imported):
    rep, _ = imported
    assert rep.course_code == "TEST-BATCH-1"
    assert [q["file"] for q in rep.queued] == ["2026-10-06.vtt"]
    assert rep.skipped and rep.skipped[0]["file"] == "2026-10-07.vtt"
    with session_scope() as db:
        lec = db.get(Lecture, rep.queued[0]["lecture_id"])
        assert lec.recorded_on == "2026-10-06" and lec.course.title == "Digital Marketing Basics"
        assert lec.meta["faculty"] == ["anil.k@school.test"] and lec.taxonomy  # catalogue filled


def test_all_stages_succeed_and_package_is_anonymous(imported):
    rep, _ = imported
    with session_scope() as db:
        run = db.get(ProcessingRun, rep.queued[0]["run_id"])
        assert [s.stage for s in run.stages] == STAGES
        assert all(s.status == "succeeded" for s in run.stages), [(s.stage, s.error) for s in run.stages]
        pkg = json.loads(package_path(run).read_text())
    raw = json.dumps(pkg, ensure_ascii=False)
    for name in ("Riya", "Vikram", "Shah", "Joshi"):
        assert name not in raw  # student names never leave the raw transcript
    assert {t["speaker"] for t in pkg["transcript"]} <= {"Teacher", "Student 1", "Student 2"}
    a = pkg["analytics"]
    assert a["teacher_talk_pct"] > a["student_talk_pct"] > 0 and a["student_questions"] >= 1
    assert "assignment" in a["category_pct"] and a["duration_min"] == 2.2
    assert pkg["lecture"]["recorded_on"] == "2026-10-06" and pkg["lesson"]["modules"]
    from app.models import KnowledgeChunk
    with session_scope() as db:  # lesson was indexed for the librarian
        assert db.query(KnowledgeChunk).filter_by(source_id=pkg["package_id"], source_type="lesson").count() > 0


def test_package_and_catalog_api(imported):
    rep, inst_id = imported
    with TestClient(app) as c:
        page = c.get("/admin/login")
        import re
        csrf = re.search(r'name="csrf" value="([^"]+)"', page.text).group(1)
        c.post("/admin/login", data={"email": "admin@school-pl.test", "password": "school-admin-123", "csrf": csrf})
        cat = c.get("/api/v1/catalog", params={"course_code": "TEST-BATCH-1"}).json()
        assert cat["count"] == 1 and cat["items"][0]["recorded_on"] == "2026-10-06"
        pkg_url = cat["items"][0]["lesson"]["package_url"]
        pkg = c.get(pkg_url).json()
        assert pkg["schema_version"] == "1.0" and pkg["lecture"]["course_code"] == "TEST-BATCH-1"
        assert c.get("/api/v1/catalog", params={"q": "zzz-no-match"}).json()["count"] == 0
        assert "Knowledge library" in c.get("/admin/knowledge").text
        assert "Catalogue" in c.get(f"/admin/lectures/{rep.queued[0]['lecture_id']}").text
    with TestClient(app) as anon:
        assert anon.get(pkg_url).status_code == 401
