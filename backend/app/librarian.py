"""RAG librarian: index lessons + scraped pages as passages, retrieve with BM25, answer with citations.

Tenant isolation: a question only searches its own institution's lesson passages plus public web passages.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, ConfigDict
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .models import KnowledgeChunk
from .pipeline.baseline import _tokens
from .pipeline.contracts import LessonPackage
from .providers.llm import LLMProvider, Usage

CHUNK_CHARS = 900


def split_passages(text: str, size: int = CHUNK_CHARS) -> list[str]:
    out, cur = [], ""
    for para in re.split(r"\n+", text):
        para = para.strip()
        if not para:
            continue
        if cur and len(cur) + len(para) > size:
            out.append(cur)
            cur = ""
        cur = f"{cur}\n{para}".strip() if len(para) <= size else cur
        if len(para) > size:  # very long paragraph: hard-wrap on sentence boundaries
            for i in range(0, len(para), size):
                out.append(para[i : i + size])
    if cur:
        out.append(cur)
    return out


def _replace(db: Session, source_type: str, source_id: str, rows: list[KnowledgeChunk]) -> int:
    db.query(KnowledgeChunk).filter_by(source_type=source_type, source_id=source_id).delete()
    db.add_all(rows)
    return len(rows)


def index_package(db: Session, pkg: LessonPackage, *, institution_id: str, course_id: str) -> int:
    """Lesson passages: topic summaries + concepts, research notes, and the teaching transcript."""
    texts: list[tuple[str, str]] = []
    titles = {t.id: t.title for t in pkg.outline.topics}
    for t in pkg.outline.topics:
        concepts = "\n".join(f"{c.name}: {c.definition}" for c in t.concepts)
        texts.append((t.title, f"{t.title}\n{t.summary}\n{concepts}\n" + "\n".join(t.teacher_examples)))
    for r in pkg.research.topics:
        body = "\n".join([r.deep_notes, *r.key_facts, *r.real_world_examples, *r.common_misconceptions])
        texts += [(titles.get(r.topic_id, pkg.lecture.title), p) for p in split_passages(body)]
    teaching = "\n".join(t.text for t in pkg.transcript if t.category in ("teaching", "example", "answer", "demonstration"))
    texts += [(f"{pkg.lecture.title} (class transcript)", p) for p in split_passages(teaching)]
    rows = [KnowledgeChunk(institution_id=institution_id, course_id=course_id, source_type="lesson",
                           source_id=pkg.package_id, title=title[:500], url=f"/lessons/{pkg.package_id}", text=txt)
            for title, txt in texts if txt.strip()]
    return _replace(db, "lesson", pkg.package_id, rows)


def index_web_document(db: Session, doc_id: str, title: str, url: str, text: str) -> int:
    rows = [KnowledgeChunk(institution_id=None, source_type="web", source_id=doc_id, title=title[:500], url=url, text=p)
            for p in split_passages(text)]
    return _replace(db, "web", doc_id, rows)


@dataclass
class Hit:
    n: int
    score: float
    chunk: KnowledgeChunk


def search(db: Session, question: str, *, institution_id: str | None, course_id: str | None = None,
           k: int = 6) -> list[Hit]:
    """BM25 over the tenant's lesson passages + public web passages.
    shortcut: scores every candidate passage in Python per query; fine to ~50k passages, then use Postgres FTS."""
    q = db.query(KnowledgeChunk)
    scope = [KnowledgeChunk.institution_id.is_(None)]
    if institution_id:
        lesson_scope = KnowledgeChunk.institution_id == institution_id
        if course_id:
            lesson_scope = lesson_scope & (KnowledgeChunk.course_id == course_id)
        scope.append(lesson_scope)
    chunks = q.filter(or_(*scope)).all()
    terms = set(_tokens(question))
    if not chunks or not terms:
        return []
    docs = [Counter(_tokens(f"{c.title} {c.text}")) for c in chunks]
    avg = sum(sum(d.values()) for d in docs) / len(docs) or 1
    df = Counter(t for d in docs for t in terms if t in d)
    k1, b = 1.5, 0.75
    scored = []
    for c, d in zip(chunks, docs):
        dl = sum(d.values())
        s = sum(math.log(1 + (len(docs) - df[t] + 0.5) / (df[t] + 0.5)) * d[t] * (k1 + 1)
                / (d[t] + k1 * (1 - b + b * dl / avg)) for t in terms if t in d)
        if s > 0:
            scored.append((s, c))
    scored.sort(key=lambda x: -x[0])
    return [Hit(n=i + 1, score=round(s, 3), chunk=c) for i, (s, c) in enumerate(scored[:k])]


class _Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answer: str
    cited_passages: list[int]
    confidence: Literal["high", "medium", "low"]
    abstained: bool


LIBRARIAN_SYSTEM = """You are the course librarian. Answer the student's question using ONLY the numbered passages.
Cite passages inline like [2]. If the passages do not answer the question, set abstained=true and say briefly what
is missing instead of guessing. Explain simply and concretely, with an example when it helps. Answer in English."""


@dataclass
class Answer:
    question: str
    answer: str | None
    mode: str  # llm | extractive | no_results
    confidence: str = "low"
    abstained: bool = False
    sources: list[dict] = field(default_factory=list)
    usage: Usage = field(default_factory=Usage)


def ask(db: Session, question: str, *, institution_id: str | None, course_id: str | None,
        llm: LLMProvider | None) -> Answer:
    hits = search(db, question, institution_id=institution_id, course_id=course_id)
    src = [{"n": h.n, "title": h.chunk.title, "url": h.chunk.url, "type": h.chunk.source_type, "score": h.score,
            "excerpt": h.chunk.text[:400]} for h in hits]
    if not hits:
        return Answer(question, None, "no_results", abstained=True)
    if llm is None:
        return Answer(question, None, "extractive", sources=src)
    passages = "\n\n".join(f"[{h.n}] {h.chunk.title}\n{h.chunk.text}" for h in hits)
    r = llm.structured(system=LIBRARIAN_SYSTEM, schema=_Answer, max_tokens=8000,
                       prompt=f"Passages:\n{passages}\n\nQuestion: {question}")
    cited = set(r.value.cited_passages)
    return Answer(question, r.value.answer, "llm", confidence=r.value.confidence, abstained=r.value.abstained,
                  sources=[s for s in src if s["n"] in cited] or ([] if r.value.abstained else src), usage=r.usage)
