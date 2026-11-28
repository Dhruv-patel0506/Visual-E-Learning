"""Deterministic renderer: LessonSpec JSON -> interactive HTML (same look & feel as the reference tutorial)."""
from __future__ import annotations

import base64
import json
import re
from functools import lru_cache
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape

from ..pipeline.contracts import LessonSpec

RENDERER_VERSION = "1.0.0"
HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
_env = Environment(loader=FileSystemLoader(HERE / "templates"), autoescape=select_autoescape(["html", "j2"]))


def _safe_json(data: dict) -> str:
    # Prevent "</script>" breakouts and HTML parsing inside the JSON island.
    return json.dumps(data, ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


@lru_cache
def _inline_assets() -> dict[str, str]:
    v = STATIC / "vendor"
    katex_css = (v / "katex.min.css").read_text("utf-8")

    def _font(m: re.Match[str]) -> str:  # embed woff2 fonts, drop woff/ttf fallbacks
        data = base64.b64encode((v / "fonts" / m.group(1)).read_bytes()).decode()
        return f'url(data:font/woff2;base64,{data}) format("woff2")'

    katex_css = re.sub(r'url\(fonts/([\w-]+\.woff2)\) format\("woff2"\)', _font, katex_css)
    katex_css = re.sub(r',\s*url\(fonts/[\w-]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)', "", katex_css)
    return {
        "katex_css": katex_css,
        "katex_js": (v / "katex.min.js").read_text("utf-8"),
        "math_js": (v / "math.js").read_text("utf-8"),
        "plotly_js": (v / "plotly.min.js").read_text("utf-8"),
        "lesson_css": (STATIC / "lesson.css").read_text("utf-8"),
        "lesson_js": (STATIC / "lesson.js").read_text("utf-8").replace("</script", "<\\/script"),
    }


def render_lesson(spec: LessonSpec, *, lesson_id: str = "", asset_base: str = "/static", inline: bool = False) -> str:
    """inline=True produces one self-contained .html file (works offline / on any static host)."""
    data = spec.model_dump(mode="json")
    data["lesson_id"] = lesson_id
    return _env.get_template("lesson.html.j2").render(
        spec=spec, spec_json=_safe_json(data), asset_base=asset_base.rstrip("/"), inline=inline,
        assets=_inline_assets() if inline else {}, renderer_version=RENDERER_VERSION,
    )
