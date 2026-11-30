"""Two cache layers so nothing generated is ever paid for twice.

Layer 1 — semantic visual cache (visual_cache): a new question whose embedding is >= TUTOR_CACHE_SIMILARITY
(default 0.92, cosine) to a stored one replays the stored timeline + MP3s with no model call.

Layer 2 — RAG librarian (rag_knowledge_base): transcripts, PDFs, workbench notes and every saved visual's narration,
searched with hybrid retrieval (pgvector cosine + Postgres full text, fused with Reciprocal Rank Fusion), plus
per-user memory (student_project_memory) so the tutor can say "remember the diagram from last week?" and re-show it.

All queries are scoped to one institute.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import RagChunk, StudentMemory, VisualCache

CHUNK_CHARS, CHUNK_OVERLAP = 1200, 150


# ------------------------------------------------------------------------------ layer 1
@dataclass
class CacheHit:
    entry: VisualCache
    similarity: float


async def lookup_visual(db: AsyncSession, institute_id: uuid.UUID, embedding: list[float], *,
                        course_id: uuid.UUID | None = None, phase: str = "") -> CacheHit | None:
    """Same institute, same course (or both course-less) and same learning phase: an answer pitched for another
    course or level is never replayed."""
    dist = VisualCache.embedding.cosine_distance(embedding)
    course = VisualCache.course_id == course_id if course_id else VisualCache.course_id.is_(None)
    row = (await db.execute(
        select(VisualCache, (1 - dist).label("sim"))
        .where(VisualCache.institute_id == institute_id, course, VisualCache.learning_phase == phase)
        .order_by(dist).limit(1))).first()
    if not row or row.sim < get_settings().cache_similarity:
        return None
    await db.execute(update(VisualCache).where(VisualCache.id == row.VisualCache.id)
                     .values(hit_count=VisualCache.hit_count + 1))
    return CacheHit(row.VisualCache, float(row.sim))


async def store_visual(db: AsyncSession, *, institute_id: uuid.UUID, prompt_text: str, embedding: list[float],
                       timeline: dict, audio_urls: list[str], models_used: dict, narration_embedding: list[float],
                       course_id: uuid.UUID | None = None, learning_phase: str = "") -> VisualCache:
    entry = VisualCache(institute_id=institute_id, course_id=course_id, learning_phase=learning_phase,
                        subject_domain=timeline.get("subject_domain", "")[:120],
                        concept_title=timeline["concept_title"][:300], prompt_text=prompt_text, embedding=embedding,
                        visual_type=timeline["visual_type"], timeline_json=timeline, audio_urls=audio_urls,
                        models_used=models_used)
    db.add(entry)
    await db.flush()
    narration = f"{timeline['concept_title']}\n" + "\n".join(s["narration"] for s in timeline["steps"])
    db.add(RagChunk(institute_id=institute_id, course_id=course_id, source_type="visual",
                    source_ref=timeline["concept_title"][:300], visual_cache_id=entry.id, text=narration[:8000],
                    embedding=narration_embedding))
    return entry


# ------------------------------------------------------------------------------ layer 2: indexing
def chunk_text(text_: str, size: int = CHUNK_CHARS, overlap: int = CHUNK_OVERLAP) -> list[str]:
    """Paragraph-aware chunks of at most `size` chars, with `overlap` chars carried between chunks."""
    room = size - overlap  # every chunk = (overlap tail of the previous chunk) + up to `room` new chars
    units: list[str] = []
    for p in (p.strip() for p in text_.replace("\r", "").split("\n")):
        while len(p) > room:  # long paragraph (common in transcripts): split on the last space that fits
            cut = p.rfind(" ", 0, room)
            cut = cut if cut > 0 else room
            units.append(p[:cut].strip())
            p = p[cut:].strip()
        if p:
            units.append(p)
    chunks, cur = [], ""
    for u in units:
        if cur and len(cur) + 1 + len(u) > room:
            chunks.append(cur)
            tail = cur[-overlap:]
            cur = (tail[tail.find(" ") + 1:] if " " in tail else tail) + " " + u
        else:
            cur = f"{cur}\n{u}" if cur else u
    if cur:
        chunks.append(cur)
    return [c.strip() for c in chunks if c.strip()]


async def index_text(db: AsyncSession, embed, *, institute_id: uuid.UUID, text_: str, source_type: str,
                     source_ref: str = "", course_id: uuid.UUID | None = None, module_id: uuid.UUID | None = None,
                     learning_phase: str = "") -> tuple[int, list]:
    """embed: async fn(list[str]) -> (vectors, usage). Batches of 64. Returns (chunks, usages) so callers bill them."""
    chunks = chunk_text(text_)
    usages = []
    for i in range(0, len(chunks), 64):
        batch = chunks[i:i + 64]
        vecs, usage = await embed(batch)
        usages.append(usage)
        db.add_all([RagChunk(institute_id=institute_id, course_id=course_id, module_id=module_id,
                             learning_phase=learning_phase, source_type=source_type, source_ref=source_ref[:300],
                             text=c, embedding=v) for c, v in zip(batch, vecs)])
    return len(chunks), usages


# ------------------------------------------------------------------------------ layer 2: retrieval
@dataclass
class Passage:
    id: uuid.UUID
    text: str
    source_type: str
    source_ref: str
    visual_cache_id: uuid.UUID | None
    score: float


async def hybrid_search(db: AsyncSession, *, institute_id: uuid.UUID, query: str, embedding: list[float],
                        course_id: uuid.UUID | None = None, k: int | None = None) -> list[Passage]:
    """Reciprocal Rank Fusion of vector and full-text rankings (k=60), scoped to the institute (and course)."""
    k = k or get_settings().rag_top_k
    scope = [RagChunk.institute_id == institute_id]
    if course_id:
        scope.append((RagChunk.course_id == course_id) | RagChunk.course_id.is_(None))
    dist = RagChunk.embedding.cosine_distance(embedding)
    vec_ids = [r[0] for r in (await db.execute(select(RagChunk.id).where(*scope).order_by(dist).limit(20))).all()]
    tsq = func.plainto_tsquery("simple", query)
    fts_ids = [r[0] for r in (await db.execute(
        select(RagChunk.id).where(*scope, RagChunk.tsv.op("@@")(tsq))
        .order_by(func.ts_rank(RagChunk.tsv, tsq).desc()).limit(20))).all()]
    scores: dict[uuid.UUID, float] = {}
    for ranking in (vec_ids, fts_ids):
        for rank, cid in enumerate(ranking):
            scores[cid] = scores.get(cid, 0) + 1 / (60 + rank + 1)
    best = sorted(scores, key=scores.get, reverse=True)[:k]
    if not best:
        return []
    rows = {r.id: r for r in (await db.execute(select(RagChunk).where(RagChunk.id.in_(best)))).scalars()}
    return [Passage(c, rows[c].text, rows[c].source_type, rows[c].source_ref, rows[c].visual_cache_id, scores[c])
            for c in best if c in rows]


# ------------------------------------------------------------------------------ memory
async def remember(db: AsyncSession, *, institute_id: uuid.UUID, user_id: uuid.UUID, concept: str,
                   visual_cache_id: uuid.UUID, embedding: list[float], course_id: uuid.UUID | None = None) -> None:
    stmt = insert(StudentMemory).values(
        id=uuid.uuid4(), institute_id=institute_id, user_id=user_id, course_id=course_id, concept=concept[:300],
        visual_cache_id=visual_cache_id, embedding=embedding, times_seen=1, last_seen=datetime.now(timezone.utc))
    await db.execute(stmt.on_conflict_do_update(
        index_elements=["user_id", "visual_cache_id"],
        set_={"times_seen": StudentMemory.times_seen + 1, "last_seen": datetime.now(timezone.utc)}))


@dataclass
class Memory:
    concept: str
    visual_cache_id: uuid.UUID
    last_seen: datetime
    similarity: float


async def recall(db: AsyncSession, *, institute_id: uuid.UUID, user_id: uuid.UUID, embedding: list[float],
                 k: int = 3, min_similarity: float = 0.5) -> list[Memory]:
    """Candidates only: the tutor model decides whether a past visual really answers the new question."""
    dist = StudentMemory.embedding.cosine_distance(embedding)
    rows = (await db.execute(
        select(StudentMemory, (1 - dist).label("sim"))
        .where(StudentMemory.institute_id == institute_id, StudentMemory.user_id == user_id)
        .order_by(dist).limit(k))).all()
    return [Memory(r.StudentMemory.concept, r.StudentMemory.visual_cache_id, r.StudentMemory.last_seen, float(r.sim))
            for r in rows if r.sim >= min_similarity and r.StudentMemory.visual_cache_id]


# ------------------------------------------------------------------------------ backup / clone
def export_rows(entries: list[VisualCache]) -> list[dict]:
    return [{"learning_phase": e.learning_phase, "subject_domain": e.subject_domain, "concept_title": e.concept_title, "prompt_text": e.prompt_text,
             "embedding": [float(x) for x in e.embedding], "visual_type": e.visual_type,
             "timeline_json": e.timeline_json, "audio_urls": e.audio_urls, "models_used": e.models_used}
            for e in entries]


async def import_rows(db: AsyncSession, institute_id: uuid.UUID, rows: list[dict],
                      course_id: uuid.UUID | None = None) -> int:
    """Clone a visual library into an institute. Skips entries whose prompt already exists there."""
    have = set((await db.execute(select(VisualCache.prompt_text).where(VisualCache.institute_id == institute_id))).scalars())
    dims = get_settings().embedding_dims
    added = 0
    for r in rows:
        if r["prompt_text"] in have or len(r["embedding"]) != dims:
            continue
        db.add(VisualCache(institute_id=institute_id, course_id=course_id, learning_phase=r.get("learning_phase", ""), subject_domain=r.get("subject_domain", "")[:120],
                           concept_title=r["concept_title"][:300], prompt_text=r["prompt_text"],
                           embedding=r["embedding"], visual_type=r["visual_type"], timeline_json=r["timeline_json"],
                           audio_urls=r.get("audio_urls", []), models_used=r.get("models_used", {})))
        have.add(r["prompt_text"])
        added += 1
    return added


async def cache_stats(db: AsyncSession, institute_id: uuid.UUID | None) -> dict:
    q = select(func.count(VisualCache.id), func.coalesce(func.sum(VisualCache.hit_count), 0))
    if institute_id:
        q = q.where(VisualCache.institute_id == institute_id)
    entries, hits = (await db.execute(q)).one()
    return {"entries": int(entries), "replays": int(hits)}
