"""Speaker role assignment + anonymisation.

The teacher is recognised from batch metadata (faculty e-mails / names) or, failing that, as the speaker who
talks the most. Students become "Student 1..n" in every artifact after ingest, so personal names never reach
the LLM, the analytics or the frontend package.
"""
from __future__ import annotations

import re
from collections import Counter

from .contracts import RawTranscript, SpeakerInfo


def _tokens(s: str) -> list[str]:
    return [t for t in re.split(r"[^a-z]+", s.lower()) if t]


def _is_faculty(speaker: str, faculty: list[str]) -> bool:
    st = _tokens(speaker)
    for f in faculty:
        ft = _tokens(f.split("@", 1)[0])
        if st and ft and st[0] == ft[0] and (len(st) == 1 or len(ft) == 1 or st[1][:1] == ft[1][:1]):
            return True
    return False


def assign_roles(raw: RawTranscript, faculty: list[str] | None = None) -> tuple[dict[str, tuple[str, str]], list[SpeakerInfo]]:
    """Returns ({raw_name: (label, role)}, speaker summaries)."""
    chars: Counter[str] = Counter()
    turns: Counter[str] = Counter()
    talk: Counter[str] = Counter()
    order: list[str] = []
    for s in raw.segments:
        if not s.speaker:
            continue
        if s.speaker not in chars:
            order.append(s.speaker)
        chars[s.speaker] += len(s.text)
        turns[s.speaker] += 1
        if s.start_ms is not None and s.end_ms is not None:
            talk[s.speaker] += max(0, s.end_ms - s.start_ms)
    if not order:
        return {}, []
    teachers = [sp for sp in order if faculty and _is_faculty(sp, faculty)]
    if not teachers:
        teachers = [chars.most_common(1)[0][0]]
    mapping: dict[str, tuple[str, str]] = {}
    n_teacher = n_student = 0
    for sp in order:
        if sp in teachers:
            n_teacher += 1
            mapping[sp] = ("Teacher" if len(teachers) == 1 else f"Teacher {n_teacher}", "teacher")
        else:
            n_student += 1
            mapping[sp] = (f"Student {n_student}", "student")
    info = [SpeakerInfo(label=mapping[sp][0], role=mapping[sp][1], turns=turns[sp], chars=chars[sp],  # type: ignore[arg-type]
                        talk_ms=talk[sp] or None) for sp in order]
    return mapping, info
