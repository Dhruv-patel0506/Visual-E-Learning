"""Durable DB-backed job worker + inbox folder watcher.

Run:  python -m app.worker            (from backend/)
Any number of workers can run; a run is claimed atomically with a conditional UPDATE.
Drop files into storage/inbox/<institution-slug>/<course-code>/ to queue them automatically
(transcripts .txt/.srt/.vtt/.json, audio, video, or *.topics.txt for topic-only mode).
"""
from __future__ import annotations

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
from .importer import import_batch
from .models import Institution, ProcessingRun
from .pipeline.orchestrator import Orchestrator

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


def _park(path: Path, where: Path) -> None:
    where.mkdir(parents=True, exist_ok=True)
    shutil.move(str(path), where / f"{path.name}-{int(time.time())}")


def scan_inbox() -> int:
    """storage/inbox/<institution-slug>/<folder>/ — a batch folder (has _batch.json, course from the manifest) or a
    course folder named by course code. Both go through import_batch (pairs .vtt/.txt, skips stubs/duplicates).
    A folder that fails is parked in .failed/ so it can never block the queue."""
    s = get_settings()
    queued = 0
    for folder in sorted(p for p in s.inbox_dir.glob("*/*") if p.is_dir() and not p.name.startswith(".")):
        files = [f for f in folder.iterdir() if f.is_file() and not f.name.startswith(".")]
        if not files or any(time.time() - f.stat().st_mtime < 10 for f in files):
            continue  # empty, or still being copied
        is_batch = (folder / "_batch.json").exists()
        if is_batch:
            item, done, failed = folder, folder.parent / ".processed", folder.parent / ".failed"
        else:  # course folder stays; move this round's files aside so new drops are not mixed in
            item = folder / f".import-{int(time.time())}"
            item.mkdir()
            for f in files:
                shutil.move(str(f), item / f.name)
            done, failed = folder / ".processed", folder / ".failed"
        try:
            with session_scope() as db:
                inst = db.query(Institution).filter_by(slug=folder.parent.name).one_or_none()
                if not inst:
                    raise ValueError(f"unknown institution slug {folder.parent.name!r}")
                rep = import_batch(db, item, institution=inst, course_code=None if is_batch else folder.name)
            queued += len(rep.queued)
            log.info("Inbox %s: %d queued, %d skipped", folder.name, len(rep.queued), len(rep.skipped))
            _park(item, done)
        except Exception:  # noqa: BLE001 - one bad folder must not stop the worker
            log.exception("Inbox import failed for %s; moved to %s", item, failed)
            _park(item, failed)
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
            try:
                scan_inbox()
            except Exception:  # noqa: BLE001 - inbox problems must never stop queue processing
                log.exception("Inbox scan failed")
            if not run_once():
                time.sleep(s.worker_poll_seconds)
        except KeyboardInterrupt:
            break
        except Exception:
            log.exception("Worker loop error")
            time.sleep(5)


if __name__ == "__main__":
    main()
