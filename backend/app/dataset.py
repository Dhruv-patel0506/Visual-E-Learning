"""Training-data collection: versioned JSONL datasets from processed lectures of CONSENTING institutions only.

One file per learnable task (refine, translate, categorize, understand, compose). Splits are assigned per lecture
(hash of lecture id: 80/10/10) so a lecture never appears in two splits. Offline-baseline outputs are excluded by
default — they are rules, not good targets to learn from. Speaker names are never exported (role labels only).
"""
from __future__ import annotations

import hashlib
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from .config import get_settings
from .models import Institution, ProcessingRun, StageRun
from .pipeline.orchestrator import artifact_json

BASELINE_MARKERS = ("offline-baseline", "passthrough")
TASKS = ["refine", "translate", "categorize", "understand", "compose"]


def split_for(lecture_id: str) -> str:
    b = int(hashlib.sha256(lecture_id.encode()).hexdigest(), 16) % 10
    return "train" if b < 8 else ("validation" if b == 8 else "test")


def _is_baseline(provider: str | None) -> bool:
    return not provider or any(m in provider for m in BASELINE_MARKERS)


def _consenting(db: Session) -> list[Institution]:
    return [i for i in db.query(Institution).all() if (i.settings or {}).get("training_consent")]


def _latest_runs(db: Session, inst_ids: list[str]) -> list[ProcessingRun]:
    runs: dict[str, ProcessingRun] = {}
    for r in (db.query(ProcessingRun).filter(ProcessingRun.institution_id.in_(inst_ids), ProcessingRun.status == "succeeded")
              .order_by(ProcessingRun.created_at)):
        runs[r.lecture_id] = r  # newest successful run per lecture
    return list(runs.values())


def collection_stats(db: Session) -> list[dict]:
    out = []
    for inst in db.query(Institution).order_by(Institution.name):
        runs = _latest_runs(db, [inst.id])
        translate = db.query(StageRun.provider).filter(StageRun.run_id.in_([r.id for r in runs]),
                                                       StageRun.stage == "translate").all() if runs else []
        out.append({"institution": inst, "consent": bool((inst.settings or {}).get("training_consent")),
                    "lectures": len(runs), "ai_processed": sum(not _is_baseline(p) for (p,) in translate)})
    return out


def records_for_run(run: ProcessingRun, include_baseline: bool) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {t: [] for t in TASKS}
    split = split_for(run.lecture_id)
    base = {"lecture": hashlib.sha256(run.lecture_id.encode()).hexdigest()[:16], "split": split}
    clean = artifact_json(run, "clean")
    if clean and (include_baseline or not _is_baseline(clean.get("provider"))):
        for s in clean["segments"]:
            out["refine"].append({**base, "role": s.get("speaker_role"), "raw": s["original_text"], "cleaned": s["cleaned_text"],
                                  "keep": s["keep"], "filter_reason": s["filter_reason"]})
    eng = artifact_json(run, "translate")
    if eng and (include_baseline or not _is_baseline(eng.get("provider"))):
        for s in eng["segments"]:
            if s["source_text"] != s["english_text"]:
                out["translate"].append({**base, "source_language": s["source_language"], "source": s["source_text"],
                                         "english": s["english_text"]})
    cats = artifact_json(run, "categorize")
    if cats and eng and (include_baseline or not _is_baseline(cats.get("provider"))):
        text = {s["index"]: (s["english_text"], s.get("speaker_role")) for s in eng["segments"]}
        for lab in cats["labels"]:
            if lab["index"] in text:
                out["categorize"].append({**base, "text": text[lab["index"]][0], "role": text[lab["index"]][1],
                                          "category": lab["category"]})
    outline = artifact_json(run, "understand")
    if outline and eng and (include_baseline or not _is_baseline(outline.get("provider"))):
        transcript = "\n".join(f"[{s['index']}] {s['english_text']}" for s in eng["segments"])
        out["understand"].append({**base, "transcript": transcript, "outline": outline})
    spec, research = artifact_json(run, "compose"), artifact_json(run, "research")
    if spec and outline and (include_baseline or not _is_baseline(spec.get("provenance", {}).get("composer"))):
        rmap = {r["topic_id"]: r for r in (research or {}).get("topics", [])}
        for i, t in enumerate(outline["topics"]):
            mod = next((m for m in spec["modules"] if m["id"] == f"m{i + 1}"), None)
            if mod:
                out["compose"].append({**base, "topic": t, "research": rmap.get(t["id"]), "module": mod})
    return out


def export_dataset(db: Session, *, include_baseline: bool = False, out_root: Path | None = None) -> dict:
    insts = _consenting(db)
    version = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_dir = (out_root or get_settings().storage_dir / "datasets") / version
    out_dir.mkdir(parents=True, exist_ok=False)
    files = {t: (out_dir / f"{t}.jsonl").open("w", encoding="utf-8") for t in TASKS}
    counts, splits = Counter(), Counter()
    runs = _latest_runs(db, [i.id for i in insts]) if insts else []
    try:
        for run in runs:
            for task, rows in records_for_run(run, include_baseline).items():
                for row in rows:
                    files[task].write(json.dumps(row, ensure_ascii=False) + "\n")
                    counts[task] += 1
                    splits[f"{task}/{row['split']}"] += 1
    finally:
        for f in files.values():
            f.close()
    manifest = {
        "version": version, "created_at": datetime.now(timezone.utc).isoformat(), "include_baseline": include_baseline,
        "institutions": [hashlib.sha256(i.id.encode()).hexdigest()[:16] for i in insts],
        "consent_basis": "institution opted in via Admin → Training data (audited)",
        "lectures": len(runs), "counts": dict(counts), "splits": dict(splits),
        "split_rule": "sha256(lecture_id) % 10: 0-7 train, 8 validation, 9 test (lecture-disjoint)",
        "files": {f"{t}.jsonl": hashlib.sha256((out_dir / f"{t}.jsonl").read_bytes()).hexdigest() for t in TASKS},
        "privacy": "Speaker names are not exported (role labels only). Raw speech may still contain names said aloud; "
                   "review before sharing outside the company.",
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), "utf-8")
    return manifest


def list_exports() -> list[dict]:
    root = get_settings().storage_dir / "datasets"
    return [json.loads(p.read_text("utf-8")) for p in sorted(root.glob("*/manifest.json"), reverse=True)] if root.exists() else []
