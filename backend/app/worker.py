"""Durable DB-backed job worker + inbox folder watcher.

Run:  python -m app.worker            (from backend/)
Any number of workers can run; a run is claimed atomically with a conditional UPDATE.
Drop files into storage/inbox/<institution-slug>/<course-code>/ to queue them automatically
(transcripts .txt/.srt/.vtt/.json, audio, video, or *.topics.txt for topic-only mode).
"""
from __future__ import annotations

import hashlib
import logging
import os
import shutil
import socket
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import or_, update

from .config import get_settings
from .db import init_db, session_scope
from .models import Course, Institution, Lecture, ProcessingRun
from .pipeline.orchestrator import create_run, Orchestrator
from .pipeline.stages.ingest import kind_for_path
from .services import audit

log = logging.getLogger("vel.worker")
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}"
STALE_AFTER = timedelta(hours=2)


def claim_next() -> str | None:
    with session_scope() as db:
        stale = datetime.now(timezone.utc) - STALE_AFTER
        cand = (db.query(ProcessingRun.id)
                .filter(or_(ProcessingRun.status == "queued",
                            (ProcessingRun.status == "running") & (ProcessingRun.locked_at < stale)))
                .order_by(ProcessingRun.created_at).limit(5).all())
        for (rid,) in cand:
            res = db.execute(update(ProcessingRun)
                             .where(ProcessingRun.id == rid, ProcessingRun.locked_by.is_(None) | (ProcessingRun.locked_at < stale))
                             .values(locked_by=WORKER_ID, locked_at=datetime.now(timezone.utc), status="running"))
            if res.rowcount == 1:
                return rid
    return None


def release(run_id: str) -> None:
    with session_scope() as db:
        r = db.get(ProcessingRun, run_id)
        r.locked_by = None


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def scan_inbox() -> int:
    """storage/inbox/<institution-slug>/<course-code>/<file> -> Lecture + queued run (dedup by sha256)."""
    s = get_settings()
    queued = 0
    # Whole-batch folders: storage/inbox/<institution-slug>/<folder containing _batch.json>/
    for manifest in sorted(s.inbox_dir.glob("*/*/_batch.json")):
        folder = manifest.parent
        if any(time.time() - p.stat().st_mtime < 10 for p in folder.iterdir()):
            continue  # still being copied
        with session_scope() as db:
            inst = db.query(Institution).filter_by(slug=folder.parent.name).one_or_none()
            if not inst:
                log.warning("Batch folder %s: unknown institution slug", folder)
                continue
            from .importer import import_batch

            rep = import_batch(db, folder, institution=inst)
            queued += len(rep.queued)
            log.info("Imported batch %s: %d queued, %d skipped", folder.name, len(rep.queued), len(rep.skipped))
        done_dir = folder.parent / ".processed"
        done_dir.mkdir(exist_ok=True)
        shutil.move(str(folder), done_dir / f"{folder.name}-{int(time.time())}")
    for f in sorted(s.inbox_dir.glob("*/*/*")):
        if not f.is_file() or f.name.startswith((".", "_")) or (f.parent / "_batch.json").exists():
            continue
        if time.time() - f.stat().st_mtime < 5:  # still being written
            continue
        inst_slug, course_code = f.parent.parent.name, f.parent.name
        topics_mode = f.name.endswith(".topics.txt")
        try:
            kind = "topics" if topics_mode else kind_for_path(f)
        except ValueError:
            log.warning("Skipping unsupported inbox file %s", f)
            continue
        digest = sha256_file(f)
        with session_scope() as db:
            inst = db.query(Institution).filter_by(slug=inst_slug).one_or_none()
            course = inst and db.query(Course).filter_by(institution_id=inst.id, code=course_code).one_or_none()
            if not course:
                log.warning("Inbox path %s has no matching institution/course", f.parent)
                continue
            dest_dir = s.storage_dir / "uploads" / inst.id / course.id
            dest_dir.mkdir(parents=True, exist_ok=True)
            dest = dest_dir / f"{digest[:16]}_{f.name}"
            if db.query(Lecture).filter_by(course_id=course.id, source_sha256=digest).first():
                log.info("Duplicate inbox file %s ignored", f.name)
            else:
                shutil.copy2(f, dest)
                title = f.name.removesuffix(".topics.txt").rsplit(".", 1)[0].replace("_", " ").strip()
                lec = Lecture(institution_id=inst.id, course_id=course.id, title=title, input_kind=kind,
                              mode="topic" if topics_mode else "authentic", source_path=str(dest), source_sha256=digest)
                db.add(lec)
                db.flush()
                create_run(db, lec)
                audit(db, "lecture.inbox_ingested", institution_id=inst.id, target_type="lecture", target_id=lec.id,
                      details={"file": f.name})
                queued += 1
        done_dir = f.parent / ".processed"
        done_dir.mkdir(exist_ok=True)
        shutil.move(str(f), done_dir / f.name)
    return queued


def run_once() -> bool:
    rid = claim_next()
    if not rid:
        return False
    log.info("Worker %s processing run %s", WORKER_ID, rid)
    try:
        Orchestrator(rid).execute()
    except Exception:  # already recorded on the run
        pass
    finally:
        release(rid)
    return True


def main() -> None:  # pragma: no cover - long-running loop
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    init_db()
    s = get_settings()
    log.info("Worker %s started (inbox: %s)", WORKER_ID, s.inbox_dir)
    while True:
        try:
            scan_inbox()
            if not run_once():
                time.sleep(s.worker_poll_seconds)
        except KeyboardInterrupt:
            break
        except Exception:
            log.exception("Worker loop error")
            time.sleep(5)


if __name__ == "__main__":
    main()
