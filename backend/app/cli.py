"""Command-line entry points.

  python -m app.cli seed --institution weltec --course PHY101 --title "Physics"     # create tenant + course
  python -m app.cli process FILE --institution weltec --course PHY101 [--kind transcript|audio|video|topics] [--mode authentic|topic]
  python -m app.cli import-batch DIR --institution weltec [--course CODE] [--process] # whole course folder (pairs .vtt/.txt)
  python -m app.cli render SPEC.json OUT.html [--inline]                            # re-render a stored lesson spec
"""
from __future__ import annotations

import argparse
import asyncio
import io
import json
import logging
import sys
from pathlib import Path

from fastapi import UploadFile

from .db import init_db, session_scope
from .lectures import create_lecture
from .models import Course, Institution, Lecture, Lesson
from .pipeline.contracts import LessonSpec
from .pipeline.stages.ingest import kind_for_path
from .renderer.render import render_lesson
from .services import ensure_bootstrap_admin
from .worker import run_once


def _course(db, inst_slug: str, code: str) -> Course:
    inst = db.query(Institution).filter_by(slug=inst_slug).one_or_none()
    course = inst and db.query(Course).filter_by(institution_id=inst.id, code=code).one_or_none()
    if not course:
        sys.exit(f"Course {inst_slug}/{code} not found — run `seed` first")
    return course


def seed(a) -> None:
    with session_scope() as db:
        ensure_bootstrap_admin(db)
        inst = db.query(Institution).filter_by(slug=a.institution).one_or_none()
        if not inst:
            inst = Institution(name=a.institution_name or a.institution.title(), slug=a.institution)
            db.add(inst)
            db.flush()
        if not db.query(Course).filter_by(institution_id=inst.id, code=a.course).first():
            db.add(Course(institution_id=inst.id, code=a.course, title=a.title or a.course, subject=a.subject, level=a.level))
    print(f"ok: {a.institution}/{a.course}")


def queue_file(path: Path, a) -> str:
    kind = a.kind or ("topics" if path.name.endswith(".topics.txt") else kind_for_path(path))
    mode = "topic" if kind == "topics" else a.mode

    async def go():
        with session_scope() as db:
            course = _course(db, a.institution, a.course)
            up = UploadFile(io.BytesIO(path.read_bytes()), filename=path.name)
            lec, run = await create_lecture(db, course=course, title=a.title_override or "", input_kind=kind, mode=mode,
                                            language_hint=a.language, text=None, upload=up, actor=None)
            return lec.id

    return asyncio.run(go())


def process(a) -> None:
    lid = queue_file(Path(a.file), a)
    while run_once():
        pass
    with session_scope() as db:
        les = db.query(Lesson).filter_by(lecture_id=lid).order_by(Lesson.version.desc()).first()
        if not les:
            sys.exit("Processing failed — see the lecture in the admin panel for the stage error")
        print(f"lecture {lid}\nlesson  {les.id}\nhtml    {les.html_path}\nview    /lessons/{les.id}")


def import_batch_cmd(a) -> None:
    from .importer import import_batch

    with session_scope() as db:
        ensure_bootstrap_admin(db)
        inst = db.query(Institution).filter_by(slug=a.institution).one_or_none()
        if not inst:
            inst = Institution(name=a.institution.title(), slug=a.institution)
            db.add(inst)
            db.flush()
        rep = import_batch(db, Path(a.dir), institution=inst, course_code=a.course, mode=a.mode, language_hint=a.language)
    print(f"course {rep.course_code}: {len(rep.queued)} queued, {len(rep.skipped)} skipped")
    for s in rep.skipped:
        print("  skipped", s["file"], "-", s["reason"])
    if a.process:
        n = 0
        while run_once():
            n += 1
        print(f"processed {n} runs")


def export_dataset_cmd(a) -> None:
    from .dataset import export_dataset

    with session_scope() as db:
        m = export_dataset(db, include_baseline=a.include_baseline)
    print(json.dumps({k: m[k] for k in ("version", "lectures", "counts", "splits")}, indent=2))


def reindex(a) -> None:
    """Rebuild the librarian's passages from every produced lesson package and every scraped page."""
    from .librarian import index_package, index_web_document
    from .models import ProcessingRun, WebDocument
    from .pipeline.contracts import LessonPackage
    from .pipeline.orchestrator import package_path

    lessons = pages = 0
    with session_scope() as db:
        for les in db.query(Lesson).all():
            path = package_path(db.get(ProcessingRun, les.run_id))
            if path.exists():
                pkg = LessonPackage.model_validate_json(path.read_text("utf-8"))
                index_package(db, pkg, institution_id=les.institution_id,
                              course_id=db.get(Lecture, les.lecture_id).course_id)
                lessons += 1
        for doc in db.query(WebDocument).filter_by(status="ok"):
            index_web_document(db, doc.id, doc.title, doc.url, doc.text)
            pages += 1
    print(f"indexed {lessons} lessons and {pages} web pages")


def render(a) -> None:
    spec = LessonSpec.model_validate_json(Path(a.spec).read_text("utf-8"))
    Path(a.out).write_text(render_lesson(spec, inline=a.inline), "utf-8")
    print("wrote", a.out)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    init_db()
    ap = argparse.ArgumentParser(prog="vel")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("seed")
    s.add_argument("--institution", required=True)
    s.add_argument("--institution-name", default="")
    s.add_argument("--course", required=True)
    s.add_argument("--title", default="")
    s.add_argument("--subject", default="")
    s.add_argument("--level", default="")
    for name in ("process",):
        p = sub.add_parser(name)
        p.add_argument("file")
        p.add_argument("--institution", required=True)
        p.add_argument("--course", required=True)
        p.add_argument("--kind", choices=["transcript", "audio", "video", "topics"])
        p.add_argument("--mode", choices=["authentic", "topic"], default="authentic")
        p.add_argument("--language", default="auto")
        p.add_argument("--title-override", default="")
    ib = sub.add_parser("import-batch", help="Import a folder of lectures (+ optional _batch.json)")
    ib.add_argument("dir")
    ib.add_argument("--institution", required=True)
    ib.add_argument("--course", default=None, help="Course code (default: batch_id from _batch.json)")
    ib.add_argument("--mode", choices=["authentic", "topic"], default="authentic")
    ib.add_argument("--language", default="auto")
    ib.add_argument("--process", action="store_true", help="Process the queue now instead of leaving it to workers")
    ed = sub.add_parser("export-dataset", help="Versioned training dataset from consenting institutions")
    ed.add_argument("--include-baseline", action="store_true")
    sub.add_parser("reindex", help="Rebuild the librarian index from all lessons and scraped pages")
    r = sub.add_parser("render")
    r.add_argument("spec")
    r.add_argument("out")
    r.add_argument("--inline", action="store_true")
    a = ap.parse_args()
    {"seed": seed, "process": process, "render": render, "import-batch": import_batch_cmd,
     "export-dataset": export_dataset_cmd, "reindex": reindex}[a.cmd](a)


if __name__ == "__main__":
    main()
