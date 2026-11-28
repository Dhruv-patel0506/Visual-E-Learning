"""Deterministic lesson validation. Repairs what is safe to repair, drops blocks that cannot render."""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .contracts import (
    FillBlankBlock, FlowBlock, LabBlock, LessonSpec, MatchBlock, OrderingBlock, Plot3DBlock, QuizBlock, VideoBlock,
)

_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_BLANK = re.compile(r"\[\[[^\]]+\]\]")

MATH_FUNCS = {
    "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "log", "log10", "log2", "sqrt",
    "abs", "pow", "pi", "e", "min", "max", "floor", "ceil", "round", "sign", "cbrt", "mod", "PI", "E",
}
_IDENT = re.compile(r"[A-Za-z_][A-Za-z_0-9]*")
_SAFE_EXPR = re.compile(r"^[A-Za-z0-9_+\-*/^().,\s<>=!?:]+$")
_UNSAFE = re.compile(r"<\s*/?\s*script|javascript:|on\w+\s*=", re.I)


@dataclass
class Report:
    warnings: list[str] = field(default_factory=list)
    dropped: int = 0


def expression_ok(expr: str, allowed_vars: set[str]) -> bool:
    if not expr or len(expr) > 300 or not _SAFE_EXPR.match(expr):
        return False
    return all(tok in allowed_vars or tok in MATH_FUNCS for tok in _IDENT.findall(expr))


def validate_lesson(spec: LessonSpec, allowed_videos: set[str] | None = None) -> tuple[LessonSpec, Report]:
    """allowed_videos: ids returned by research; None = hand-authored spec (format check only)."""
    rep = Report()
    if _UNSAFE.search(spec.model_dump_json()):
        rep.warnings.append("Unsafe markup detected in text fields; it will be escaped by the renderer")
    seen_ids: set[str] = set()
    for mi, mod in enumerate(spec.modules):
        if mod.id in seen_ids:
            mod.id = f"{mod.id}_{mi}"
        seen_ids.add(mod.id)
        kept = []
        for b in mod.blocks:
            where = f"{mod.id}/{b.type}"
            if isinstance(b, QuizBlock):
                b.questions = [q for q in b.questions if len(q.options) >= 2 and 0 <= q.answer_index < len(q.options)]
                if not b.questions:
                    rep.warnings.append(f"{where}: no valid questions, dropped")
                    rep.dropped += 1
                    continue
            elif isinstance(b, FlowBlock):
                ids = {n.id for n in b.nodes}
                bad = [e for e in b.edges if e.source not in ids or e.target not in ids]
                if bad:
                    rep.warnings.append(f"{where}: removed {len(bad)} edges with unknown nodes")
                    b.edges = [e for e in b.edges if e not in bad]
                if not b.nodes:
                    rep.dropped += 1
                    continue
            elif isinstance(b, LabBlock):
                names = {s.name for s in b.sliders}
                for s in b.sliders:
                    if s.min >= s.max:
                        s.min, s.max = min(s.min, s.max) - 1, max(s.min, s.max) + 1
                    s.step = s.step if 0 < s.step <= (s.max - s.min) else (s.max - s.min) / 100
                    s.value = min(max(s.value, s.min), s.max)
                if not expression_ok(b.expression, names | {"x"}) or b.x_min >= b.x_max:
                    rep.warnings.append(f"{where}: unsafe/invalid expression {b.expression!r}, dropped")
                    rep.dropped += 1
                    continue
            elif isinstance(b, Plot3DBlock):
                if not expression_ok(b.expression, {"x", "y"}) or len(b.x_range) != 2 or len(b.y_range) != 2:
                    rep.warnings.append(f"{where}: invalid 3D expression {b.expression!r}, dropped")
                    rep.dropped += 1
                    continue
            elif isinstance(b, OrderingBlock):
                if len(b.items) < 2:
                    rep.dropped += 1
                    continue
            elif isinstance(b, VideoBlock):
                if not _VIDEO_ID.match(b.video_id) or (allowed_videos is not None and b.video_id not in allowed_videos):
                    rep.warnings.append(f"{where}: video {b.video_id!r} was not found by research, dropped")
                    rep.dropped += 1
                    continue
                b.start_s = max(0, b.start_s)
            elif isinstance(b, MatchBlock):
                b.pairs = [p for p in b.pairs if p.left.strip() and p.right.strip()]
                if len(b.pairs) < 2:
                    rep.dropped += 1
                    continue
            elif isinstance(b, FillBlankBlock):
                if not _BLANK.search(b.text):
                    rep.warnings.append(f"{where}: no [[blanks]] in text, dropped")
                    rep.dropped += 1
                    continue
            kept.append(b)
        mod.blocks = kept
    spec.modules = [m for m in spec.modules if m.blocks]
    if not spec.modules:
        raise ValueError("Lesson has no renderable modules after validation")
    return spec, rep
