"""Lecture creation shared by the admin panel and the API (validates input, stores upload, queues run)."""
from __future__ import annotations

import hashlib
import re
import tempfile
from pathlib import Path

from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

from .config import get_settings
from .models import Course, Lecture, ProcessingRun, User
from .pipeline.orchestrator import create_run
from .pipeline.stages.ingest import AUDIO_EXT, TRANSCRIPT_EXT, VIDEO_EXT
from .services import audit

ALLOWED = {"transcript": TRANSCRIPT_EXT, "audio": AUDIO_EXT, "video": VIDEO_EXT, "topics": {".txt", ".md"}}
_SAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")


async def stream_to_disk(upload: UploadFile, dest_dir: Path, limit: int) -> tuple[Path, str, int]:
    """Copy an upload to a uniquely named temp file in 1 MB pieces. Returns (path, sha256, bytes)."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    h, size = hashlib.sha256(), 0
    with tempfile.NamedTemporaryFile(dir=dest_dir, prefix=".upload-", delete=False) as out:
        tmp = Path(out.name)
        while chunk := await upload.read(1 << 20):
            size += len(chunk)
            if size > limit:
                out.close()
                tmp.unlink(missing_ok=True)
                raise HTTPException(413, f"Upload exceeds {limit // (1024 * 1024)} MB")
            h.update(chunk)
            out.write(chunk)
    return tmp, h.hexdigest(), size


async def create_lecture(db: Session, *, course: Course, title: str, input_kind: str, mode: str, language_hint: str,
                         text: str | None, upload: UploadFile | None, actor: User | None) -> tuple[Lecture, ProcessingRun]:
    if input_kind not in ALLOWED:
        raise HTTPException(422, "input_kind must be one of transcript, audio, video, topics")
    if mode not in ("authentic", "topic"):
        raise HTTPException(422, "mode must be authentic or topic")
    if input_kind == "topics":
        mode = "topic"
    text = (text or "").strip() or None
    has_file = upload is not None and bool(upload.filename)
    if bool(text) == has_file:
        raise HTTPException(422, "Provide exactly one input: pasted text OR one uploaded file")
    if text and input_kind in ("audio", "video"):
        raise HTTPException(422, "Audio/video input requires an uploaded file")

    s = get_settings()
    source_path = digest = None
    if has_file:
        ext = Path(upload.filename).suffix.lower()
        if ext not in ALLOWED[input_kind]:
            raise HTTPException(422, f"{ext or 'no extension'} is not allowed for {input_kind}; allowed: {sorted(ALLOWED[input_kind])}")
        dest_dir = s.storage_dir / "uploads" / course.institution_id / course.id
        tmp, digest, _ = await stream_to_disk(upload, dest_dir, s.max_upload_mb * 1024 * 1024)
        final = dest_dir / f"{digest[:16]}_{_SAFE_NAME.sub('_', Path(upload.filename).name)[:120]}"
        tmp.replace(final)
        source_path = str(final)
        title = title or Path(upload.filename).stem.replace("_", " ")
    else:
        digest = hashlib.sha256(text.encode()).hexdigest()
    lec = Lecture(institution_id=course.institution_id, course_id=course.id, title=(title or "Untitled lecture")[:300],
                  input_kind=input_kind, mode=mode, language_hint=language_hint or "auto", source_text=text,
                  source_path=source_path, source_sha256=digest, created_by=actor.id if actor else None)
    db.add(lec)
    db.flush()
    run = create_run(db, lec)
    audit(db, "lecture.created", actor=actor, institution_id=course.institution_id, target_type="lecture",
          target_id=lec.id, details={"kind": input_kind, "mode": mode})
    db.commit()
    return lec, run


def requeue(db: Session, lecture: Lecture, actor: User | None, *, resume: bool) -> ProcessingRun:
    """resume=True retries the last failed run from its failed stage; otherwise a fresh run (new version)."""
    last = lecture.runs[-1] if lecture.runs else None
    if resume and last and last.status == "failed":
        last.status, last.error, last.locked_by = "queued", None, None
        for st in last.stages:
            if st.status in ("failed", "running"):
                st.status, st.error = "pending", None
        lecture.status = "queued"
        run = last
    else:
        run = create_run(db, lecture)
    audit(db, "lecture.requeued", actor=actor, institution_id=lecture.institution_id, target_type="lecture",
          target_id=lecture.id, details={"resume": resume, "run": run.id})
    db.commit()
    return run
