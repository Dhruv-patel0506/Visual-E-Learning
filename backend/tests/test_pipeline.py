import json

import pytest

from app.db import session_scope
from app.models import Course, Institution, Lecture, Lesson, ProcessingRun
from app.pipeline import baseline
from app.pipeline.contracts import LessonSpec, Module, RawTranscript, TopicOutline, TranscriptSegment
from app.pipeline.orchestrator import Orchestrator, create_run
from app.pipeline.stages import intelligence as intel
from app.pipeline.stages.ingest import parse_subtitles, parse_topics, split_plain_text
from app.pipeline.validate import expression_ok, validate_lesson
from app.providers.llm import LLMResult, SearchResult, Usage
from app.renderer.render import render_lesson
from conftest import GALLERY


# ----------------------------------------------------------------------------- ingest
def test_srt_parsing_keeps_timestamps():
    srt = "1\n00:00:01,500 --> 00:00:04,000\nHello <i>class</i>\n\n2\n00:00:04,100 --> 00:00:06,000\nToday: SHM\n"
    segs = parse_subtitles(srt)
    # consecutive cues without speaker changes are merged into one turn, keeping the outer timestamps
    assert [s.text for s in segs] == ["Hello class Today: SHM"]
    assert segs[0].start_ms == 1500 and segs[0].end_ms == 6000


def test_plain_text_split_and_topics():
    segs = split_plain_text("One. Two. Three. Four.\n\nFive.")
    assert len(segs) == 3 and segs[0].text == "One. Two. Three."
    assert [t.text for t in parse_topics("1. Photosynthesis\n- Calvin cycle; Light reactions")] == [
        "Photosynthesis", "Calvin cycle", "Light reactions"]


# ----------------------------------------------------------------------------- baseline stages
def test_baseline_clean_is_reversible_and_filters_admin(fixtures):
    raw = RawTranscript(source_kind="transcript",
                        segments=split_plain_text((fixtures / "sample_lecture_hinglish.txt").read_text()))
    ct = baseline.clean(raw)
    dropped = [s for s in ct.segments if not s.keep]
    assert dropped and all("attendance" in s.original_text.lower() or "hear me" in s.original_text.lower() for s in dropped)
    assert all(s.original_text for s in ct.segments)  # raw text always preserved
    assert any(e.kind == "filler" for e in ct.edits)
    assert "the the" not in " ".join(s.cleaned_text for s in ct.segments).lower()
    assert {"hi", "en"} <= set(ct.detected_languages)


# ----------------------------------------------------------------------------- validation & rendering
def test_gallery_spec_validates_and_covers_every_block_type():
    spec = LessonSpec.model_validate_json(GALLERY.read_text())
    spec, rep = validate_lesson(spec)
    types = {b.type for m in spec.modules for b in m.blocks}
    from app.pipeline.contracts import BLOCK_TYPES
    assert types == set(BLOCK_TYPES)
    assert rep.dropped == 0


def test_validator_drops_unsafe_expressions_and_bad_quiz():
    mod = Module.model_validate({"id": "m1", "title": "x", "blocks": [
        {"type": "lab", "title": "evil", "instructions": "", "expression": "import('fs')", "sliders": []},
        {"type": "plot3d", "title": "ok", "expression": "sin(x)*cos(y)"},
        {"type": "quiz", "questions": [{"question": "q", "options": ["a", "b"], "answer_index": 5, "explanation": ""}]},
        {"type": "flow", "title": "f", "nodes": [{"id": "a", "label": "A"}], "edges": [{"source": "a", "target": "zz"}]},
    ]})
    spec, rep = validate_lesson(LessonSpec(title="t", modules=[mod]))
    assert [b.type for b in spec.modules[0].blocks] == ["plot3d", "flow"]
    assert spec.modules[0].blocks[1].edges == []
    assert rep.dropped == 2
    assert expression_ok("A*sin(w*x+p)", {"A", "w", "p", "x"})
    assert not expression_ok("constructor.constructor", {"x"})


def test_renderer_escapes_script_breakout():
    spec = LessonSpec(title="</script><script>alert(1)</script>", modules=[Module.model_validate(
        {"id": "m1", "title": "<img src=x onerror=alert(1)>", "blocks": [{"type": "text", "markdown": "</script>"}]})])
    html = render_lesson(spec)
    island = html.split('id="lesson-data">', 1)[1].split("</script>", 1)[0]
    assert "<" not in island and json.loads(island)["title"].startswith("</script>")
    assert "<title>&lt;/script&gt;" in html


def test_standalone_render_inlines_assets():
    spec = LessonSpec.model_validate_json(GALLERY.read_text())
    html = render_lesson(spec, inline=True, design="chalkboard")
    assert "/static/" not in html and "url(fonts/" not in html and "Plotly" in html
    assert 'data-design="chalkboard"' in html and "VEL Hand" in html


def test_designs_are_selectable_and_unknown_falls_back():
    from app.renderer.render import DESIGNS
    spec = LessonSpec.model_validate_json(GALLERY.read_text())
    assert len(DESIGNS) == 10
    assert 'data-design="studio"' in render_lesson(spec, design="<script>")
    html = render_lesson(spec, design="reels")
    assert 'data-design="reels"' in html and all(f'value="{d}"' in html for d in DESIGNS)


# ----------------------------------------------------------------------------- LLM wiring (fake provider)
class FakeLLM:
    """Deterministic stand-in that exercises the LLM code paths without network or cost."""

    name = "fake"

    def structured(self, *, system, prompt, schema, max_tokens=32000):
        if schema is TopicOutline:
            v = TopicOutline(course_title="Waves", subject="Physics", summary="s", topics=[
                {"id": "t1", "title": "SHM", "summary": "s", "concepts": [{"name": "Amplitude", "definition": "max displacement"}]}])
        elif schema is Module:
            v = Module.model_validate({"id": "x", "title": "SHM", "blocks": [
                {"type": "lab", "title": "L", "instructions": "", "expression": "a*sin(x)",
                 "sliders": [{"name": "a", "label": "A", "min": 0, "max": 2, "step": 0.1, "value": 1}]},
                {"type": "quiz", "questions": [{"question": "q", "options": ["a", "b"], "answer_index": 0, "explanation": "e"}]}]})
        elif schema.__name__ == "ResearchPack":
            v = schema.model_validate({"topics": [{"topic_id": "t1", "deep_notes": "n",
                                                   "sources": [{"title": "made up", "url": "https://not-searched.example"}]}]})
        elif schema.__name__ == "_CleanChunk":
            idx = json.loads(prompt.split("\n", 1)[1])
            v = schema.model_validate({"segments": [{"index": i["index"], "cleaned_text": i["text"].strip(), "keep": True,
                                                     "filter_reason": ""} for i in idx], "edits": []})
        elif schema.__name__ == "_TransChunk":
            idx = json.loads(prompt.split("\n", 1)[1])
            v = schema.model_validate({"segments": [{"index": i["index"], "english_text": "EN:" + i["text"],
                                                     "source_language": "hi"} for i in idx]})
        else:
            raise AssertionError(schema)
        return LLMResult(v, self.name, "fake-1", Usage(10, 5))

    def research(self, *, system, prompt, max_searches):
        return SearchResult("notes", [{"url": "https://real.example/shm", "title": "Real"}], "fake:web", "fake-1", Usage(1, 1, 2))


def test_llm_path_translates_and_only_keeps_searched_sources():
    llm, u = FakeLLM(), Usage()
    raw = RawTranscript(source_kind="transcript", segments=[TranscriptSegment(index=0, text="यह important है")])
    et = intel.translate(intel.clean(raw, llm, u), llm, u)
    assert et.segments[0].english_text.startswith("EN:")
    outline = intel.understand(et, llm, u, mode="authentic", course_title="", subject="", level="")
    pack = intel.research(outline, llm, u, max_searches=2, enabled=True)
    assert [s.url for s in pack.topics[0].sources] == ["https://real.example/shm"]  # hallucinated URL removed
    spec = intel.compose(outline, pack, llm, u, mode="authentic", subject="Physics")
    assert spec.provenance["composer"] == "fake" and spec.modules[1].id == "m1"
    assert u.web_searches == 2 and u.input_tokens > 0


# ----------------------------------------------------------------------------- orchestrator end to end (offline)
@pytest.fixture
def course():
    with session_scope() as db:
        inst = Institution(name="Test Inst", slug="test-inst")
        db.add(inst)
        db.flush()
        c = Course(institution_id=inst.id, code="PHY", title="Physics", subject="Physics")
        db.add(c)
        db.flush()
        return c.id, inst.id


def test_orchestrator_offline_end_to_end_and_resume(course, fixtures):
    course_id, inst_id = course
    with session_scope() as db:
        lec = Lecture(institution_id=inst_id, course_id=course_id, title="SHM", input_kind="transcript",
                      source_text=(fixtures / "sample_lecture_hinglish.txt").read_text())
        db.add(lec)
        db.flush()
        run_id, lec_id = create_run(db, lec).id, lec.id
    Orchestrator(run_id).execute()
    with session_scope() as db:
        run = db.get(ProcessingRun, run_id)
        assert run.status == "succeeded"
        assert all(s.status == "succeeded" for s in run.stages) and len(run.stages) == 10
        les = db.query(Lesson).filter_by(lecture_id=lec_id).one()
        assert les.status == "in_review" and les.generated_by == "offline-baseline"
        html = open(les.html_path).read()
        assert 'id="lesson-data"' in html
        # simulate a failure in compose and resume: earlier stages must not rerun
        run.status = "failed"
        for s in run.stages:
            if s.stage in ("compose", "render"):
                s.status = "pending"
        before = {s.stage: s.finished_at for s in run.stages}
    Orchestrator(run_id).execute()
    with session_scope() as db:
        run = db.get(ProcessingRun, run_id)
        after = {s.stage: s.finished_at for s in run.stages}
        assert after["ingest"] == before["ingest"] and after["compose"] != before["compose"]
        assert db.query(Lesson).filter_by(lecture_id=lec_id).count() == 1  # same run => same lesson row
