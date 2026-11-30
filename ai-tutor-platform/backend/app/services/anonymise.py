"""Removes people's names from a lecture transcript before anything is stored or sent to a model.

- Subtitle noise (WEBVTT header, cue numbers, timing lines) is dropped.
- Speaker labels ("Riya Sharma: ...", "<v Riya>", "[Riya]: ...") become "Teacher" (the speaker who talks most)
  or "Student 1..n", and every later mention of those names in the text is replaced the same way.
- Names the teacher lists are replaced everywhere; enrolled students' e-mail names ("riya.sharma") only as the full
  name or when someone is addressed ("Riya," / "Riya?"), so ordinary words like "Mark this line" survive.

shortcut: a name that is never a speaker label and isn't in the extra list (e.g. a guest mentioned once) is not
detected; there is no NER model here. Teachers can add such names in the Workbench "names to remove" box.
"""
from __future__ import annotations

import re
from collections import Counter

_TIMING = re.compile(r"^\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->.*$")
_CUE = re.compile(r"^\s*\d+\s*$")
_VTT_V = re.compile(r"^\s*<v\s+([^>]{1,60})>\s*")
_LABEL = re.compile(r"^\s*\[?([A-Z][\w.'-]*(?: [A-Z][\w.'-]*){0,3})\]?\s*:\s+")
# Line prefixes that look like "Name:" but are lecture structure, not people.
_NOT_PEOPLE = {
    "note", "example", "question", "answer", "q", "a", "step", "output", "input", "error", "teacher", "student",
    "speaker", "professor", "sir", "madam", "instructor", "definition", "summary", "tip", "warning", "hint",
    "solution", "problem", "exercise", "task", "result", "code", "formula", "theorem", "proof", "case", "rule",
    "important", "remember", "todo", "fact", "key", "point", "today", "agenda", "topic", "chapter", "lecture",
    "notes", "webvtt", "kind", "language",
}


def _speaker(line: str, labels_ok: bool) -> tuple[str, str] | None:
    """(name, rest of line) when the line starts with a speaker label. Plain "Name:" labels count only in a
    transcript that is in speaker format (labels_ok); WebVTT voice tags always count."""
    m = _VTT_V.match(line) or (_LABEL.match(line) if labels_ok else None)
    if not m:
        return None
    name = m.group(1).strip()
    if name.lower() in _NOT_PEOPLE or name.split()[0].lower() in _NOT_PEOPLE or re.fullmatch(r"Speaker \d+", name):
        return None
    return name, line[m.end():].replace("</v>", "")


def _words(name: str) -> list[str]:
    """Capitalised name words (3+ letters): "riya.sharma@x.in" -> [Riya, Sharma]."""
    return [t[0].upper() + t[1:].lower() for t in re.split(r"[^A-Za-z]+", name.split("@", 1)[0])
            if len(t) >= 3 and t.lower() not in _NOT_PEOPLE]


def anonymise(text: str, remove: list[str] = (), roster: list[str] = ()) -> str:
    """remove: names the teacher typed (replaced everywhere). roster: enrolled students' e-mails."""
    lines = []
    for raw in text.replace("\r", "").split("\n"):
        if raw.strip().upper().startswith("WEBVTT") or _TIMING.match(raw) or _CUE.match(raw):
            continue
        lines.append(raw)

    nonblank = [line for line in lines if line.strip()]
    labelled = sum(1 for line in nonblank if _LABEL.match(line))
    labels_ok = bool(nonblank) and labelled * 2 >= len(nonblank)  # speaker format: at least half the lines are "Name: ..."
    parsed = [_speaker(line, labels_ok) for line in lines]
    talk: Counter[str] = Counter()
    labels: Counter[str] = Counter()
    for p in parsed:
        if p:
            labels[p[0]] += 1
            talk[p[0]] += len(p[1])
    speakers = [n for n, c in labels.items() if c >= 2 or len(labels) == 1]  # one-off "Foo:" is likely not a person
    alias: dict[str, str] = {}
    if speakers:
        teacher = max(speakers, key=lambda n: talk[n])
        n_student = 0
        for name in sorted(speakers, key=lambda n: [p[0] if p else "" for p in parsed].index(n)):
            if name == teacher:
                alias[name] = "Teacher"
            else:
                n_student += 1
                alias[name] = f"Student {n_student}"

    out = []
    for line, p in zip(lines, parsed):
        out.append(f"{alias[p[0]]}: {p[1]}" if p and p[0] in alias else line)
    body = "\n".join(out)

    # Later mentions: full names first, then each name word (Riya Sharma -> Riya, Sharma).
    replacements: dict[str, str] = {}  # regex -> replacement
    for name, a in alias.items():
        replacements[re.escape(name)] = a
        for t in _words(name):
            replacements.setdefault(re.escape(t), a)
    for n in remove:
        if n.strip():
            replacements.setdefault(re.escape(n.strip()), "a student")
    for email in roster:
        words = _words(email)
        if len(words) >= 2:
            replacements.setdefault(r"\s+".join(map(re.escape, words[:2])), "a student")
        if words:  # a first name alone only when someone is addressed: "Riya, ..." / "Riya?"
            replacements.setdefault(re.escape(words[0]) + r"(?=\s*[,?!])", "a student")
    flags = {k: re.IGNORECASE for k in map(re.escape, (n.strip() for n in remove if n.strip()))}
    for pattern in sorted(replacements, key=len, reverse=True):
        body = re.sub(rf"(?<![\w]){pattern}(?![\w])", replacements[pattern], body, flags=flags.get(pattern, 0))
    return re.sub(r"\n{3,}", "\n\n", body).strip()
