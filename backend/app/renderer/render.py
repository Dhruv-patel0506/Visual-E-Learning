"""Deterministic renderer: LessonSpec JSON -> interactive HTML (same look & feel as the reference tutorial)."""
from __future__ import annotations

import base64
import json
import re
from functools import lru_cache
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape

from ..pipeline.contracts import LessonSpec

RENDERER_VERSION = "1.1.0"
DESIGNS = ["studio", "reels", "neon", "chalkboard", "notebook", "magazine", "glass", "comic", "minimal", "terminal"]
HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
_env = Environment(loader=FileSystemLoader(HERE / "templates"), autoescape=select_autoescape(["html", "j2"]))


def _safe_json(data: dict) -> str:
    # Prevent "</script>" breakouts and HTML parsing inside the JSON island.
    return json.dumps(data, ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


@lru_cache
def _inline_assets() -> dict[str, str]:
    v = STATIC / "vendor"

    def embed_fonts(css: str, font_dir: Path) -> str:  # woff2 as data URIs; drop woff/ttf fallbacks
        css = re.sub(r'url\(fonts/([\w-]+\.woff2)\) format\("woff2"\)', lambda m: 'url(data:font/woff2;base64,'
                     f'{base64.b64encode((font_dir / m.group(1)).read_bytes()).decode()}) format("woff2")', css)
        return re.sub(r',\s*url\(fonts/[\w-]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)', "", css)

    return {
        "katex_css": embed_fonts((v / "katex.min.css").read_text("utf-8"), v / "fonts"),
        "katex_js": (v / "katex.min.js").read_text("utf-8"),
        "math_js": (v / "math.js").read_text("utf-8"),
        "plotly_js": (v / "plotly.min.js").read_text("utf-8"),
        "lesson_css": (STATIC / "lesson.css").read_text("utf-8"),
        "designs_css": embed_fonts((STATIC / "designs.css").read_text("utf-8"), STATIC / "fonts"),
        "lesson_js": (STATIC / "lesson.js").read_text("utf-8").replace("</script", "<\\/script"),
    }


def render_lesson(spec: LessonSpec, *, lesson_id: str = "", asset_base: str = "/static", inline: bool = False,
                  design: str = "studio", portal: dict | None = None) -> str:
    """inline=True produces one self-contained .html file (works offline / on any static host).
    design: default look; viewers can switch with ?design=<name> or the picker in the top bar.
    portal: student-portal hooks {progress_url, ask_url, plans_url, home_url}; omitted for previews/exports."""
    data = spec.model_dump(mode="json")
    data["lesson_id"] = lesson_id
    if portal:
        data["portal"] = portal
    return _env.get_template("lesson.html.j2").render(
        spec=spec, spec_json=_safe_json(data), asset_base=asset_base.rstrip("/"), inline=inline,
        design=design if design in DESIGNS else "studio", designs=DESIGNS,
        assets=_inline_assets() if inline else {}, renderer_version=RENDERER_VERSION,
    )
