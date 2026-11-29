"""Build the static showcase site (deployed to Vercel) into ./site.

  backend/.venv/bin/python scripts/build_site.py

Pages: index.html (10 designs), viewer.html (device + design + theme preview), lesson.html (the live lesson).
Assets are shared under site/static (same files the backend serves), so every design works identically.
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from app.pipeline.contracts import LessonSpec  # noqa: E402
from app.renderer.render import DESIGNS, STATIC, render_lesson  # noqa: E402

SITE = ROOT / "site"
TEMPLATES = Path(__file__).resolve().parent / "site_templates"


def main() -> None:
    if SITE.exists():
        shutil.rmtree(SITE)
    shutil.copytree(STATIC, SITE / "static")
    shutil.copytree(ROOT / "docs" / "designs", SITE / "img", ignore=shutil.ignore_patterns("*.html"))
    spec = LessonSpec.model_validate_json((ROOT / "docs/output-contract/visual_formats_gallery.spec.json").read_text("utf-8"))
    (SITE / "lesson.html").write_text(render_lesson(spec, lesson_id="demo-gallery", asset_base="static"), "utf-8")
    options = "".join(f'<option value="{d}">{d.capitalize()}</option>' for d in DESIGNS)
    for name in ("index.html", "viewer.html"):
        (SITE / name).write_text((TEMPLATES / name).read_text("utf-8").replace("{{DESIGN_OPTIONS}}", options), "utf-8")
    print(f"built {SITE} ({sum(f.stat().st_size for f in SITE.rglob('*') if f.is_file()) // 1024} KB)")


if __name__ == "__main__":
    main()
