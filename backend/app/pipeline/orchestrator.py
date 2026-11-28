"""Production line: runs a ProcessingRun stage by stage.

  ingest -> clean (refine) -> translate -> categorize -> understand -> analyze -> research (search + scrape)
         -> compose -> package -> render (optional HTML preview)

Every stage persists its artifact to disk and its status/usage to the DB, so a retried run resumes from the
first stage that did not succeed. The `package` stage writes the frontend-agnostic LessonPackage JSON that
frontends embed; `render` is only a preview using the built-in design.
"""
from __future__ import annotations

import hashlib
import json
import logging
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable

from pydantic import BaseModel

from ..config import get_settings
from ..db import session_scope
from ..librarian import index_package, index_web_document
from ..models import Lecture, Lesson, ProcessingRun, ResearchSource, StageRun, UsageEvent, WebDocument
from ..providers.llm import Usage, anthropic_available, get_llm
from ..providers.scraper import ScrapeError, Scraper, wikipedia_search
from ..providers.youtube import YouTube
from ..renderer.render import render_lesson
from .analyze import analyze
from .contracts import (
    CategorizedTranscript, CleanTranscript, EnglishSegment, EnglishTranscript, LectureAnalytics, LectureInfo,
    LessonPackage, LessonSpec, PackageTurn, RawTranscript, ResearchPack, ScrapedPage, TEACHING_CATEGORIES,
    TopicOutline,
)
from .speakers import assign_roles
from .stages import intelligence as intel
from .stages.ingest import ingest
from .validate import validate_lesson

log = logging.getLogger(__name__)
STAGES = ["ingest", "clean", "translate", "categorize", "understand", "analyze", "research", "compose", "package",
          "render"]
ARTIFACT: dict[str, tuple[str, type[BaseModel]]] = {
    "ingest": ("01_raw_transcript.json", RawTranscript),
    "clean": ("02_clean_transcript.json", CleanTranscript),
    "translate": ("03_english_transcript.json", EnglishTranscript),
    "categorize": ("04_categories.json", CategorizedTranscript),
    "understand": ("05_topic_outline.json", TopicOutline),
    "analyze": ("06_analytics.json", LectureAnalytics),
    "research": ("07_research_pack.json", ResearchPack),
    "compose": ("08_lesson_spec.json", LessonSpec),
    "package": ("09_lesson_package.json", LessonPackage),
}
SCRAPE_CACHE_DAYS = 30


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
            "llm_provider": s.llm_provider, "llm_model": s.llm_model, "llm_model_bulk": s.llm_model_bulk or s.llm_model,
            "llm_effort": s.llm_effort, "research_provider": s.research_provider, "scraper": s.scraper_enabled,
            "asr_provider": s.asr_provider, "asr_model": s.asr_model, "anthropic_key_present": anthropic_available(),
        },
    )
    db.add(run)
    db.flush()
    for i, st in enumerate(STAGES):
        db.add(StageRun(run_id=run.id, stage=st, position=i))
    lecture.status = "queued"
    return run


def teaching_view(et: EnglishTranscript, cats: CategorizedTranscript) -> EnglishTranscript:
    """Only teaching-type segments feed topic understanding (chit-chat and admin are excluded)."""
    cat = {lab.index: lab.category for lab in cats.labels}
    keep = [s for s in et.segments if cat.get(s.index, "teaching") in TEACHING_CATEGORIES]
    return EnglishTranscript(segments=keep or et.segments, provider=et.provider)


class Orchestrator:
    def __init__(self, run_id: str):
        self.run_id = run_id

    # -------------------------------------------------------------------------------- bookkeeping
    def _set_stage(self, stage: str, **fields) -> None:
        with session_scope() as db:
            sr = db.query(StageRun).filter_by(run_id=self.run_id, stage=stage).one()
            for k, v in fields.items():
                setattr(sr, k, v)
            if "status" in fields:
                run = db.get(ProcessingRun, self.run_id)
                run.current_stage = stage
                run.locked_at = _now()  # heartbeat: a live run is never mistaken for a crashed one

    def _record_usage(self, inst: str, stage: str, usage: Usage) -> None:
        with session_scope() as db:
            for meter, q in (("llm_input_tokens", usage.input_tokens), ("llm_output_tokens", usage.output_tokens),
                             ("web_searches", usage.web_searches), ("pages_scraped", usage.pages_scraped)):
                if not q:
                    continue
                ev = db.query(UsageEvent).filter_by(run_id=self.run_id, stage=stage, meter=meter).one_or_none()
                if ev:
                    ev.quantity = q  # idempotent on retry: overwrite, never double count
                else:
                    db.add(UsageEvent(institution_id=inst, run_id=self.run_id, stage=stage, meter=meter, quantity=q))

    # -------------------------------------------------------------------------------- scraper cache
    def _page_fetcher(self, scraper: Scraper) -> Callable[[str, str], tuple[ScrapedPage, str] | None]:
        def fetch(url: str, topic: str):
            with session_scope() as db:
                doc = db.query(WebDocument).filter_by(url=url).one_or_none()
                keep_days = SCRAPE_CACHE_DAYS if doc and doc.status == "ok" else 1  # retry failed pages daily
                fresh = doc and doc.fetched_at and doc.fetched_at.replace(tzinfo=doc.fetched_at.tzinfo or timezone.utc) \
                    > _now() - timedelta(days=keep_days)
                if doc and fresh:
                    if topic and topic not in (doc.topics or []):
                        doc.topics = [*(doc.topics or []), topic][-20:]
                    if doc.status != "ok":
                        return None
                    return (ScrapedPage(url=url, title=doc.title, sha256=doc.sha256, chars=len(doc.text),
                                        excerpt=doc.text[:300]), doc.text)
            try:
                page = scraper.fetch(url)
                status, err = "ok", ""
            except (ScrapeError, Exception) as e:  # noqa: BLE001 - a bad page never fails the run
                page, status, err = None, "robots" if "robots" in str(e) else "error", str(e)[:500]
            with session_scope() as db:
                doc = db.query(WebDocument).filter_by(url=url).one_or_none() or WebDocument(url=url)
                db.add(doc)
                doc.status, doc.error, doc.fetched_at = status, err, _now()
                doc.topics = [*(doc.topics or []), topic][-20:] if topic else (doc.topics or [])
                if page:
                    doc.final_url, doc.title, doc.text, doc.sha256 = page.final_url, page.title[:500], page.text, page.sha256
                    db.flush()
                    index_web_document(db, doc.id, doc.title, url, page.text)
            if not page:
                log.info("Scrape skipped %s: %s", url, err)
                return None
            return (ScrapedPage(url=url, title=page.title, sha256=page.sha256, chars=len(page.text),
                                excerpt=page.text[:300]), page.text)

        return fetch

    # -------------------------------------------------------------------------------- main loop
    def execute(self) -> None:
        with session_scope() as db:
            run = db.get(ProcessingRun, self.run_id)
            lecture = db.get(Lecture, run.lecture_id)
            course = lecture.course
            have = {s.stage for s in run.stages}
            for i, st in enumerate(STAGES):  # runs created by older versions: add missing stages
                if st not in have:
                    db.add(StageRun(run_id=run.id, stage=st, position=i))
            run.status, run.started_at, run.error = "running", run.started_at or _now(), None
            run.attempts += 1
            lecture.status = "processing"
            ctx = dict(
                inst=run.institution_id, lecture_id=lecture.id, kind=lecture.input_kind, mode=lecture.mode,
                text=lecture.source_text, path=Path(lecture.source_path) if lecture.source_path else None,
                lang=lecture.language_hint, title=lecture.title, course_title=course.title, subject=course.subject,
                level=course.level, course_code=course.code, recorded_on=lecture.recorded_on,
                faculty=(lecture.meta or {}).get("faculty", []), work=run_dir(run),
                favourites=list(course.favourite_channels or []),
            )
            db.flush()
            done = {s.stage for s in db.get(ProcessingRun, self.run_id).stages if s.status in ("succeeded", "skipped")}

        s = get_settings()
        llm, llm_bulk = get_llm(), get_llm(bulk=True)
        research_on = s.research_provider in ("auto", "claude_web", "wikipedia")
        discover = (lambda q: wikipedia_search(q)) if (llm is None and s.offline_discovery == "wikipedia") else None
        artifacts: dict[str, BaseModel] = {}
        work: Path = ctx["work"]

        def load(stage: str) -> BaseModel:
            if stage not in artifacts:
                fname, model = ARTIFACT[stage]
                artifacts[stage] = model.model_validate_json((work / fname).read_text("utf-8"))
            return artifacts[stage]

        def do_clean(u: Usage):
            raw = load("ingest")
            roles, speakers = assign_roles(raw, ctx["faculty"])
            return intel.clean(raw, llm_bulk, u, roles=roles, speakers=speakers)

        def do_research(u: Usage):
            scraper = Scraper() if s.scraper_enabled else None
            yt = YouTube(s.youtube_api_key) if s.feature_youtube_research and s.youtube_api_key else None
            favs = ctx["favourites"] if s.feature_favourite_youtuber else []
            try:
                return intel.research(load("understand"), llm, u, max_searches=s.research_max_searches,
                                      enabled=research_on, fetch_page=self._page_fetcher(scraper) if scraper else None,
                                      pages_per_topic=s.scraper_pages_per_topic, discover=discover,
                                      find_videos=(lambda q: yt.for_topic(q, favs, s.youtube_videos_per_topic)) if yt else None)
            finally:
                if scraper:
                    scraper.client.close()
                if yt:
                    yt.client.close()

        steps: dict[str, Callable[[Usage], BaseModel | None]] = {
            "ingest": lambda u: ingest(kind=ctx["kind"], text=ctx["text"], path=ctx["path"],
                                       language_hint=ctx["lang"], work_dir=work),
            "clean": do_clean,
            "translate": lambda u: (self._topics_passthrough(load("clean")) if ctx["kind"] == "topics"
                                    else intel.translate(load("clean"), llm_bulk, u)),
            "categorize": lambda u: intel.categorize(load("translate"), llm_bulk, u, subject=ctx["subject"]),
            "understand": lambda u: intel.understand(teaching_view(load("translate"), load("categorize")), llm, u,
                                                     mode=ctx["mode"], course_title=ctx["title"] or ctx["course_title"],
                                                     subject=ctx["subject"] or load("categorize").taxonomy.subject,
                                                     level=ctx["level"]),
            "analyze": lambda u: analyze(load("clean"), load("translate"), load("categorize"), load("understand")),
            "research": do_research,
            "compose": lambda u: intel.compose(load("understand"), load("research"), llm, u, mode=ctx["mode"],
                                               subject=ctx["subject"]),
            "package": lambda u: self._package(ctx, load),
        }

        current = None
        try:
            for stage in STAGES:
                current = stage
                if stage in done:
                    continue
                self._set_stage(stage, status="running", started_at=_now(), error=None)
                if stage == "render":
                    if not s.render_preview:
                        self._set_stage(stage, status="skipped", finished_at=_now(), provider="disabled")
                        continue
                    meta = self._render(ctx, load("compose"))
                    self._set_stage(stage, status="succeeded", finished_at=_now(), meta=meta,
                                    provider="renderer", artifact_path=meta["html_path"])
                    continue
                usage = Usage()
                out = steps[stage](usage)
                if stage == "compose":
                    found = {v.video_id for t in load("research").topics for v in t.videos}
                    out, rep = validate_lesson(out, allowed_videos=found)
                    meta = {"warnings": rep.warnings[:50], "dropped_blocks": rep.dropped,
                            "modules": len(out.modules), "blocks": sum(len(m.blocks) for m in out.modules)}
                else:
                    meta = self._meta(out)
                fname = ARTIFACT[stage][0]
                (work / fname).write_text(out.model_dump_json(indent=2), "utf-8")
                artifacts[stage] = out
                self._record_usage(ctx["inst"], stage, usage)
                meta.update({k: v for k, v in (("input_tokens", usage.input_tokens), ("output_tokens", usage.output_tokens),
                                               ("web_searches", usage.web_searches),
                                               ("pages_scraped", usage.pages_scraped)) if v})
                self._set_stage(stage, status="succeeded", finished_at=_now(), meta=meta,
                                provider=getattr(out, "provider", None) or ("deterministic" if stage in ("analyze", "package")
                                                                            else (llm.name if llm else "offline-baseline")),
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

    # -------------------------------------------------------------------------------- stage helpers
    @staticmethod
    def _topics_passthrough(ct: CleanTranscript) -> EnglishTranscript:
        return EnglishTranscript(provider="passthrough", segments=[
            EnglishSegment(index=sg.index, source_text=sg.cleaned_text, english_text=sg.cleaned_text) for sg in ct.segments
            if sg.keep])

    @staticmethod
    def _meta(out: BaseModel) -> dict:
        if isinstance(out, RawTranscript):
            return {"segments": len(out.segments), "chars": len(out.full_text), "source_kind": out.source_kind,
                    "speakers": len({x.speaker for x in out.segments if x.speaker})}
        if isinstance(out, CleanTranscript):
            return {"segments": len(out.segments), "filtered": sum(not x.keep for x in out.segments),
                    "edits": len(out.edits), "languages": out.detected_languages}
        if isinstance(out, EnglishTranscript):
            return {"segments": len(out.segments), "chars": len(out.text)}
        if isinstance(out, CategorizedTranscript):
            return {"subject": out.taxonomy.subject, "keywords": out.taxonomy.keywords[:6]}
        if isinstance(out, TopicOutline):
            return {"topics": [t.title for t in out.topics], "subject": out.subject}
        if isinstance(out, LectureAnalytics):
            return {"teaching_density_pct": out.teaching_density_pct, "duration_min": out.duration_min,
                    "flags": out.quality_flags}
        if isinstance(out, ResearchPack):
            return {"topics": len(out.topics), "sources": sum(len(t.sources) for t in out.topics),
                    "scraped": len(out.scraped)}
        if isinstance(out, LessonPackage):
            return {"package_id": out.package_id, "turns": len(out.transcript)}
        return {}

    def _ensure_lesson(self, ctx: dict, spec: LessonSpec) -> str:
        with session_scope() as db:
            existing = db.query(Lesson).filter_by(run_id=self.run_id).one_or_none()
            if existing:
                return existing.id
            version = (db.query(Lesson).filter_by(lecture_id=ctx["lecture_id"]).count() or 0) + 1
            lesson = Lesson(institution_id=ctx["inst"], lecture_id=ctx["lecture_id"], run_id=self.run_id,
                            version=version, title=spec.title, spec_path="", html_path="")
            db.add(lesson)
            db.flush()
            return lesson.id

    def _package(self, ctx: dict, load) -> LessonPackage:
        spec: LessonSpec = load("compose")
        lesson_id = self._ensure_lesson(ctx, spec)
        cats: CategorizedTranscript = load("categorize")
        cat = {lab.index: lab.category for lab in cats.labels}
        english: EnglishTranscript = load("translate")
        pkg = LessonPackage(
            package_id=lesson_id,
            lecture=LectureInfo(lecture_id=ctx["lecture_id"], title=ctx["title"], course_code=ctx["course_code"],
                                course_title=ctx["course_title"], recorded_on=ctx["recorded_on"], input_kind=ctx["kind"],
                                mode=ctx["mode"]),
            taxonomy=cats.taxonomy, analytics=load("analyze"), outline=load("understand"), research=load("research"),
            lesson=spec,
            transcript=[PackageTurn(index=x.index, start_ms=x.start_ms, end_ms=x.end_ms, speaker=x.speaker_label,
                                    role=x.speaker_role, category=cat.get(x.index, ""), text=x.english_text)
                        for x in english.segments],
            provenance={**spec.provenance, "categorize": cats.provider, "translate": english.provider},
        )
        spec_path = ctx["work"] / ARTIFACT["compose"][0]
        with session_scope() as db:
            lesson = db.get(Lesson, lesson_id)
            lesson.title, lesson.summary = spec.title, spec.overview[:2000]
            lesson.topics = [m.title for m in spec.modules]
            lesson.spec_path = str(spec_path)
            lesson.generated_by = spec.provenance.get("composer", "")
            lesson.status = "in_review"
            lecture = db.get(Lecture, ctx["lecture_id"])
            lecture.taxonomy = cats.taxonomy.model_dump()
            index_package(db, pkg, institution_id=ctx["inst"], course_id=lecture.course_id)
            db.query(ResearchSource).filter_by(run_id=self.run_id).delete()
            titles = {t.id: t.title for t in pkg.outline.topics}
            for tr in pkg.research.topics:  # one row per (topic, source) so sources are findable by topic
                for src in tr.sources:
                    db.add(ResearchSource(institution_id=ctx["inst"], run_id=self.run_id, url=src.url, title=src.title,
                                          topic=titles.get(tr.topic_id, tr.topic_id)[:300], provider=pkg.research.provider))
        return pkg

    def _render(self, ctx: dict, spec: LessonSpec) -> dict:
        lesson_id = self._ensure_lesson(ctx, spec)
        html = render_lesson(spec, lesson_id=lesson_id, asset_base="/static")
        html_path = ctx["work"] / "lesson.html"
        html_path.write_text(html, "utf-8")
        with session_scope() as db:
            db.get(Lesson, lesson_id).html_path = str(html_path)
        return {"lesson_id": lesson_id, "html_path": str(html_path),
                "sha256": hashlib.sha256(html.encode()).hexdigest(), "bytes": len(html)}


def artifact_json(run: ProcessingRun, stage: str) -> dict | None:
    fname = ARTIFACT.get(stage, (None,))[0]
    if not fname:
        return None
    p = run_dir(run) / fname
    return json.loads(p.read_text("utf-8")) if p.exists() else None


def package_path(run: ProcessingRun) -> Path:
    return run_dir(run) / ARTIFACT["package"][0]
