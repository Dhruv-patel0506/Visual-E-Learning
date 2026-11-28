"""Runs a ProcessingRun stage by stage. Each stage persists its artifact to disk and its status to the DB,
so a retried run resumes from the first stage that did not succeed."""
from __future__ import annotations

import hashlib
import json
import logging
import traceback
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from pydantic import BaseModel

from ..config import get_settings
from ..db import session_scope
from ..models import Lecture, Lesson, ProcessingRun, ResearchSource, StageRun, UsageEvent
from ..providers.llm import Usage, anthropic_available, get_llm
from ..renderer.render import render_lesson
from .contracts import (
    CleanTranscript, EnglishSegment, EnglishTranscript, LessonSpec, RawTranscript, ResearchPack, TopicOutline,
)
from .stages import intelligence as intel
from .stages.ingest import ingest
from .validate import validate_lesson

log = logging.getLogger(__name__)
STAGES = ["ingest", "clean", "translate", "understand", "research", "compose", "render"]
ARTIFACT = {
    "ingest": ("01_raw_transcript.json", RawTranscript),
    "clean": ("02_clean_transcript.json", CleanTranscript),
    "translate": ("03_english_transcript.json", EnglishTranscript),
    "understand": ("04_topic_outline.json", TopicOutline),
    "research": ("05_research_pack.json", ResearchPack),
    "compose": ("06_lesson_spec.json", LessonSpec),
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def run_dir(run: ProcessingRun) -> Path:
    d = get_settings().storage_dir / "runs" / run.institution_id / run.lecture_id / run.id
    d.mkdir(parents=True, exist_ok=True)
    return d


def create_run(db, lecture: Lecture) -> ProcessingRun:
    s = get_settings()
    run = ProcessingRun(
        institution_id=lecture.institution_id, lecture_id=lecture.id, status="queued",
        config_snapshot={
            "llm_provider": s.llm_provider, "llm_model": s.llm_model, "llm_effort": s.llm_effort,
            "research_provider": s.research_provider, "asr_provider": s.asr_provider, "asr_model": s.asr_model,
            "anthropic_key_present": anthropic_available(),
        },
    )
    db.add(run)
    db.flush()
    for i, st in enumerate(STAGES):
        db.add(StageRun(run_id=run.id, stage=st, position=i))
    lecture.status = "queued"
    return run


class Orchestrator:
    def __init__(self, run_id: str):
        self.run_id = run_id

    def _set_stage(self, stage: str, **fields) -> None:
        with session_scope() as db:
            sr = db.query(StageRun).filter_by(run_id=self.run_id, stage=stage).one()
            for k, v in fields.items():
                setattr(sr, k, v)
            if "status" in fields:
                db.get(ProcessingRun, self.run_id).current_stage = stage

    def _record_usage(self, inst: str, stage: str, usage: Usage) -> None:
        with session_scope() as db:
            for meter, q in (("llm_input_tokens", usage.input_tokens), ("llm_output_tokens", usage.output_tokens),
                             ("web_searches", usage.web_searches)):
                if not q:
                    continue
                ev = db.query(UsageEvent).filter_by(run_id=self.run_id, stage=stage, meter=meter).one_or_none()
                if ev:
                    ev.quantity = q  # idempotent on retry: overwrite, never double count
                else:
                    db.add(UsageEvent(institution_id=inst, run_id=self.run_id, stage=stage, meter=meter, quantity=q))

    def execute(self) -> None:
        with session_scope() as db:
            run = db.get(ProcessingRun, self.run_id)
            lecture = db.get(Lecture, run.lecture_id)
            course = lecture.course
            run.status, run.started_at, run.error = "running", run.started_at or _now(), None
            run.attempts += 1
            lecture.status = "processing"
            ctx = dict(
                inst=run.institution_id, lecture_id=lecture.id, kind=lecture.input_kind, mode=lecture.mode,
                text=lecture.source_text, path=Path(lecture.source_path) if lecture.source_path else None,
                lang=lecture.language_hint, title=lecture.title, course_title=course.title, subject=course.subject,
                level=course.level, work=run_dir(run),
            )
            done = {s.stage for s in run.stages if s.status in ("succeeded", "skipped")}

        llm = get_llm()
        s = get_settings()
        research_on = s.research_provider in ("auto", "claude_web") and llm is not None
        artifacts: dict[str, BaseModel] = {}
        work: Path = ctx["work"]

        def load(stage: str) -> BaseModel:
            if stage not in artifacts:
                fname, model = ARTIFACT[stage]
                artifacts[stage] = model.model_validate_json((work / fname).read_text("utf-8"))
            return artifacts[stage]

        steps: dict[str, Callable[[Usage], BaseModel | None]] = {
            "ingest": lambda u: ingest(kind=ctx["kind"], text=ctx["text"], path=ctx["path"],
                                       language_hint=ctx["lang"], work_dir=work),
            "clean": lambda u: intel.clean(load("ingest"), llm, u),
            "translate": lambda u: (self._topics_passthrough(load("clean")) if ctx["kind"] == "topics"
                                    else intel.translate(load("clean"), llm, u)),
            "understand": lambda u: intel.understand(load("translate"), llm, u, mode=ctx["mode"],
                                                     course_title=ctx["title"] or ctx["course_title"],
                                                     subject=ctx["subject"], level=ctx["level"]),
            "research": lambda u: intel.research(load("understand"), llm, u, max_searches=s.research_max_searches,
                                                 enabled=research_on),
            "compose": lambda u: intel.compose(load("understand"), load("research"), llm, u, mode=ctx["mode"],
                                               subject=ctx["subject"]),
            "render": lambda u: None,
        }

        current = None
        try:
            for stage in STAGES:
                current = stage
                if stage in done:
                    continue
                self._set_stage(stage, status="running", started_at=_now(), error=None)
                usage = Usage()
                if stage == "render":
                    meta = self._render(ctx, load("compose"))
                    self._set_stage(stage, status="succeeded", finished_at=_now(), meta=meta,
                                    provider="renderer", artifact_path=meta["html_path"])
                    continue
                out = steps[stage](usage)
                fname = ARTIFACT[stage][0]
                if stage == "compose":
                    out, rep = validate_lesson(out)
                    meta = {"warnings": rep.warnings[:50], "dropped_blocks": rep.dropped,
                            "modules": len(out.modules), "blocks": sum(len(m.blocks) for m in out.modules)}
                else:
                    meta = self._meta(stage, out)
                (work / fname).write_text(out.model_dump_json(indent=2), "utf-8")
                artifacts[stage] = out
                self._record_usage(ctx["inst"], stage, usage)
                meta.update({"input_tokens": usage.input_tokens, "output_tokens": usage.output_tokens,
                             "web_searches": usage.web_searches})
                self._set_stage(stage, status="succeeded", finished_at=_now(), meta=meta,
                                provider=getattr(out, "provider", None) or (llm.name if llm else "offline-baseline"),
                                artifact_path=str(work / fname))
            with session_scope() as db:
                run = db.get(ProcessingRun, self.run_id)
                run.status, run.finished_at, run.current_stage = "succeeded", _now(), None
                db.get(Lecture, ctx["lecture_id"]).status = "ready_for_review"
        except Exception as e:  # noqa: BLE001 - every failure is recorded on the run
            log.exception("Run %s failed at %s", self.run_id, current)
            msg = f"{type(e).__name__}: {e}"
            if current:
                self._set_stage(current, status="failed", finished_at=_now(), error=msg + "\n" + traceback.format_exc()[-3000:])
            with session_scope() as db:
                run = db.get(ProcessingRun, self.run_id)
                run.status, run.error, run.finished_at = "failed", msg, _now()
                db.get(Lecture, ctx["lecture_id"]).status = "failed"
            raise

    @staticmethod
    def _topics_passthrough(ct: CleanTranscript) -> EnglishTranscript:
        return EnglishTranscript(provider="passthrough", segments=[
            EnglishSegment(index=sg.index, source_text=sg.cleaned_text, english_text=sg.cleaned_text) for sg in ct.segments
            if sg.keep])

    @staticmethod
    def _meta(stage: str, out: BaseModel) -> dict:
        if isinstance(out, RawTranscript):
            return {"segments": len(out.segments), "chars": len(out.full_text), "source_kind": out.source_kind}
        if isinstance(out, CleanTranscript):
            return {"segments": len(out.segments), "filtered": sum(not x.keep for x in out.segments),
                    "edits": len(out.edits), "languages": out.detected_languages}
        if isinstance(out, EnglishTranscript):
            return {"segments": len(out.segments), "chars": len(out.text)}
        if isinstance(out, TopicOutline):
            return {"topics": [t.title for t in out.topics], "subject": out.subject}
        if isinstance(out, ResearchPack):
            return {"topics": len(out.topics), "sources": sum(len(t.sources) for t in out.topics)}
        return {}

    def _render(self, ctx: dict, spec: LessonSpec) -> dict:
        work: Path = ctx["work"]
        with session_scope() as db:
            run = db.get(ProcessingRun, self.run_id)
            version = (db.query(Lesson).filter_by(lecture_id=ctx["lecture_id"]).count() or 0) + 1
            existing = db.query(Lesson).filter_by(run_id=self.run_id).one_or_none()
            lesson = existing or Lesson(institution_id=ctx["inst"], lecture_id=ctx["lecture_id"], run_id=run.id,
                                        version=version, title=spec.title, spec_path="", html_path="")
            db.add(lesson)
            db.flush()
            lesson_id = lesson.id
        html = render_lesson(spec, lesson_id=lesson_id, asset_base="/static")
        html_path = work / "lesson.html"
        html_path.write_text(html, "utf-8")
        spec_path = work / ARTIFACT["compose"][0]
        with session_scope() as db:
            lesson = db.get(Lesson, lesson_id)
            lesson.title, lesson.summary = spec.title, spec.overview[:2000]
            lesson.topics = [m.title for m in spec.modules]
            lesson.spec_path, lesson.html_path = str(spec_path), str(html_path)
            lesson.generated_by = spec.provenance.get("composer", "")
            lesson.status = "in_review"
            db.query(ResearchSource).filter_by(run_id=self.run_id).delete()
            for src in spec.sources:
                db.add(ResearchSource(institution_id=ctx["inst"], run_id=self.run_id, topic="", url=src.url,
                                      title=src.title, provider=spec.provenance.get("research", "")))
        return {"lesson_id": lesson_id, "html_path": str(html_path),
                "sha256": hashlib.sha256(html.encode()).hexdigest(), "bytes": len(html)}


def artifact_json(run: ProcessingRun, stage: str) -> dict | None:
    fname = ARTIFACT.get(stage, (None,))[0]
    if not fname:
        return None
    p = run_dir(run) / fname
    return json.loads(p.read_text("utf-8")) if p.exists() else None
