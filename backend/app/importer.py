"""Bulk course import: a folder of lecture recordings/transcripts (+ optional _batch.json) -> queued lectures.

Folder layout (e.g. a Teams meeting series export):
    _batch.json            {"batch_id": "...", "subject": "...", "faculty": ["teacher@school.in"], ...}
    2026-10-06.vtt         preferred over the same-named .txt (has timestamps + speaker tags)
    2026-10-06.txt
    ...
Files that share a stem are one lecture. Format preference: vtt > srt > json > txt > audio > video.
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from sqlalchemy.orm import Session

from .config import get_settings
from .models import Course, Institution, Lecture, User
from .pipeline.orchestrator import create_run
from .pipeline.stages.ingest import AUDIO_EXT, VIDEO_EXT, kind_for_path, parse_transcript_text
from .services import audit

PREFERENCE = [".vtt", ".srt", ".json", ".txt", ".md", *sorted(AUDIO_EXT), *sorted(VIDEO_EXT)]
MIN_TRANSCRIPT_CHARS = 500  # recordings shorter than this are stubs (e.g. a 1-minute accidental meeting)
_DATE = re.compile(r"(\d{4}-\d{2}-\d{2})")


@dataclass
class ImportReport:
    course_id: str = ""
    course_code: str = ""
    queued: list[dict] = field(default_factory=list)
    skipped: list[dict] = field(default_factory=list)


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _course_code(raw: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "-", raw).strip("-")[:40] or "BATCH"


def import_batch(db: Session, folder: Path, *, institution: Institution, course_code: str | None = None,
                 mode: str = "authentic", language_hint: str = "auto", actor: User | None = None) -> ImportReport:
    manifest: dict = {}
    mf = folder / "_batch.json"
    if mf.exists():
        manifest = json.loads(mf.read_text("utf-8"))
    code = _course_code(course_code or manifest.get("batch_id") or folder.name)
    course = db.query(Course).filter_by(institution_id=institution.id, code=code).one_or_none()
    if not course:
        course = Course(institution_id=institution.id, code=code, title=(manifest.get("subject") or folder.name)[:200],
                        description=f"Imported batch {manifest.get('batch_id', folder.name)}")
        db.add(course)
        db.flush()
        audit(db, "course.created_by_import", actor=actor, institution_id=institution.id, target_type="course",
              target_id=course.id)
    rep = ImportReport(course_id=course.id, course_code=code)

    groups: dict[str, list[Path]] = {}
    for f in sorted(folder.iterdir()):
        if f.is_file() and not f.name.startswith((".", "_")) and f.suffix.lower() in PREFERENCE:
            groups.setdefault(f.stem, []).append(f)

    dest_dir = get_settings().storage_dir / "uploads" / institution.id / course.id
    dest_dir.mkdir(parents=True, exist_ok=True)
    for stem, files in sorted(groups.items()):
        best = sorted(files, key=lambda p: PREFERENCE.index(p.suffix.lower()))[0]
        kind = "topics" if best.name.endswith(".topics.txt") else kind_for_path(best)
        if kind == "transcript":
            chars = sum(len(s.text) for s in parse_transcript_text(best.read_text("utf-8", errors="replace"),
                                                                   best.suffix.lower()))
            if chars < MIN_TRANSCRIPT_CHARS:
                rep.skipped.append({"file": best.name, "reason": f"too short ({chars} chars)"})
                continue
        digest = _sha256(best)
        if db.query(Lecture).filter_by(course_id=course.id, source_sha256=digest).first():
            rep.skipped.append({"file": best.name, "reason": "already imported"})
            continue
        dest = dest_dir / f"{digest[:16]}_{best.name}"
        shutil.copy2(best, dest)
        m = _DATE.search(stem)
        lec = Lecture(
            institution_id=institution.id, course_id=course.id, title=f"{course.title} — {stem}", input_kind=kind,
            mode="topic" if kind == "topics" else mode, language_hint=language_hint, source_path=str(dest),
            source_sha256=digest,
            recorded_on=m.group(1) if m else None, created_by=actor.id if actor else None,
            meta={"batch_id": manifest.get("batch_id"), "faculty": manifest.get("faculty", []),
                  "source_files": [p.name for p in files], "chosen": best.name},
        )
        db.add(lec)
        db.flush()
        run = create_run(db, lec)
        rep.queued.append({"file": best.name, "lecture_id": lec.id, "run_id": run.id})
    audit(db, "batch.imported", actor=actor, institution_id=institution.id, target_type="course", target_id=course.id,
          details={"queued": len(rep.queued), "skipped": len(rep.skipped), "folder": folder.name})
    db.flush()
    return rep
