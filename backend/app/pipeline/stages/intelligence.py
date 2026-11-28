"""Stages 2-6: clean, translate, understand, research, compose.

Each stage uses the configured LLM provider when available, otherwise the labelled offline baseline.
"""
from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from typing import Literal

from pydantic import BaseModel, ConfigDict

from ...providers.llm import LLMProvider, Usage
from .. import baseline
from ..contracts import (
    BLOCK_TYPES, CleanSegment, CleanTranscript, Edit, EnglishSegment, EnglishTranscript, LessonSpec, Module,
    RawTranscript, ResearchPack, Source, TopicOutline, TopicResearch,
)

log = logging.getLogger(__name__)
CHUNK_CHARS = 9000


class _S(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _CleanItem(_S):
    index: int
    cleaned_text: str
    keep: bool
    filter_reason: str


class _CleanChunk(_S):
    segments: list[_CleanItem]
    edits: list[Edit]


class _TransItem(_S):
    index: int
    english_text: str
    source_language: str


class _TransChunk(_S):
    segments: list[_TransItem]


def _chunks(items: list, size_of, limit: int = CHUNK_CHARS) -> list[list]:
    out, cur, n = [], [], 0
    for it in items:
        sz = size_of(it)
        if cur and n + sz > limit:
            out.append(cur)
            cur, n = [], 0
        cur.append(it)
        n += sz
    if cur:
        out.append(cur)
    return out


# ------------------------------------------------------------------------------------- clean
CLEAN_SYSTEM = """You clean raw classroom lecture transcripts (any subject; may be Gujarati, Hindi,
Hinglish/code-mixed or English; may be messy ASR output).
For each segment:
- Remove disfluencies (um, uh, false starts), stutters, accidental repetition, ASR noise tags.
- Fix obvious ASR spelling errors and technical terms ONLY when context makes the intended term clear.
- Keep the original language and script (translation happens later). Keep teacher emphasis,
  meaningful repetition, negations, numbers, formulas, code and examples exactly.
- Set keep=false only for non-teaching content: attendance, audio checks, discipline, logistics,
  unrelated chatter. Give a short filter_reason. When unsure, keep it.
Record every substantive change in `edits` (original span -> replacement, kind, reason)."""


def clean(raw: RawTranscript, llm: LLMProvider | None, usage: Usage) -> CleanTranscript:
    if llm is None or raw.source_kind == "topics":
        return baseline.clean(raw)
    by_idx = {s.index: s for s in raw.segments}
    segs: list[CleanSegment] = []
    edits: list[Edit] = []
    for chunk in _chunks(raw.segments, lambda s: len(s.text)):
        payload = json.dumps([{"index": s.index, "text": s.text} for s in chunk], ensure_ascii=False)
        r = llm.structured(system=CLEAN_SYSTEM, prompt=f"Segments:\n{payload}", schema=_CleanChunk)
        usage.add(r.usage)
        got = {c.index: c for c in r.value.segments}
        for s in chunk:  # never drop a segment silently: missing => keep original
            c = got.get(s.index)
            segs.append(CleanSegment(
                index=s.index, original_text=s.text, cleaned_text=(c.cleaned_text if c else s.text),
                keep=(c.keep if c else True), filter_reason=(c.filter_reason if c else ""),
                start_ms=by_idx[s.index].start_ms, end_ms=by_idx[s.index].end_ms))
        edits += r.value.edits
    return CleanTranscript(segments=segs, edits=edits, detected_languages=baseline.detect_languages(raw.full_text),
                           provider=f"{llm.name}")


# ---------------------------------------------------------------------------------- translate
TRANSLATE_SYSTEM = """Translate lecture transcript segments into clear, natural English for study.
- Input may be Gujarati, Hindi, Hinglish (Hindi/Gujarati in Latin script) or mixed with English.
- Preserve meaning, the teacher's tone and teaching order, technical terms (use the standard English
  term), numbers, units, formulas and code exactly. Do not summarise or add content.
- If a segment is already English, return it unchanged (light grammar fixes only).
- source_language: ISO code of the dominant input language (gu, hi, en, or mixed codes like hi-en)."""


def translate(ct: CleanTranscript, llm: LLMProvider | None, usage: Usage) -> EnglishTranscript:
    kept = [s for s in ct.segments if s.keep and s.cleaned_text]
    if llm is None:
        return baseline.translate(ct)
    out: list[EnglishSegment] = []
    for chunk in _chunks(kept, lambda s: len(s.cleaned_text)):
        if all(baseline.detect_languages(s.cleaned_text) == ["en"] for s in chunk):
            out += [EnglishSegment(index=s.index, source_text=s.cleaned_text, english_text=s.cleaned_text,
                                   source_language="en", start_ms=s.start_ms, end_ms=s.end_ms) for s in chunk]
            continue
        payload = json.dumps([{"index": s.index, "text": s.cleaned_text} for s in chunk], ensure_ascii=False)
        r = llm.structured(system=TRANSLATE_SYSTEM, prompt=f"Segments:\n{payload}", schema=_TransChunk)
        usage.add(r.usage)
        got = {t.index: t for t in r.value.segments}
        for s in chunk:
            t = got.get(s.index)
            out.append(EnglishSegment(index=s.index, source_text=s.cleaned_text,
                                      english_text=t.english_text if t else s.cleaned_text,
                                      source_language=t.source_language if t else "und",
                                      start_ms=s.start_ms, end_ms=s.end_ms))
    return EnglishTranscript(segments=out, provider=llm.name)


# --------------------------------------------------------------------------------- understand
UNDERSTAND_AUTHENTIC = """You are an expert curriculum designer. Read the full English lecture transcript
(segments are prefixed with [index]) and recover WHAT was taught and HOW the teacher taught it.
- Split it into the topics the teacher actually covered, in the teacher's order.
- teacher_flow: the sequence of explanation moves the teacher used (definition -> analogy -> example ...),
  in their words where possible. teacher_examples: the teacher's own examples verbatim-ish.
- concepts: every important term with a precise one-sentence definition.
- segment_indices: the transcript segment indices belonging to that topic.
- suggested_visuals: which visual forms would teach this best (process flow, timeline, 3D surface,
  interactive slider lab, comparison table, chart, step-by-step derivation, mind map, code demo ...).
- research_queries: 1-3 web search queries to deepen the topic beyond the lecture.
Infer subject and level. Topic ids are t1, t2, ..."""

UNDERSTAND_TOPIC = """You are an expert curriculum designer. The teacher supplied only topic names.
Design the best learning sequence: split/merge into teachable topics in the ideal pedagogical order,
with concepts, precise definitions, suggested_visuals and research_queries for each.
teacher_flow and teacher_examples stay empty (there is no lecture). Topic ids are t1, t2, ..."""


def understand(et: EnglishTranscript, llm: LLMProvider | None, usage: Usage, *, mode: str, course_title: str,
               subject: str, level: str) -> TopicOutline:
    if llm is None:
        return baseline.understand(et, course_title=course_title, subject=subject, mode=mode)
    ctx = f"Course: {course_title or 'unknown'}\nSubject: {subject or 'infer'}\nLevel: {level or 'infer'}\n\n"
    if mode == "topic":
        prompt = ctx + "Topic names:\n" + "\n".join(f"- {s.english_text}" for s in et.segments)
        system = UNDERSTAND_TOPIC
    else:
        prompt = ctx + "Transcript:\n" + "\n".join(f"[{s.index}] {s.english_text}" for s in et.segments)
        system = UNDERSTAND_AUTHENTIC
    r = llm.structured(system=system, prompt=prompt, schema=TopicOutline, max_tokens=64000)
    usage.add(r.usage)
    r.value.provider = llm.name
    return r.value


# ----------------------------------------------------------------------------------- research
RESEARCH_SYSTEM = """You are a meticulous research librarian for an e-learning platform. Use web search to
learn each topic in depth from reliable sources (textbooks, universities, standards bodies, reputable
encyclopedias, official documentation). For EACH topic write: deeper accurate explanation, key facts
(numbers, laws, dates, formulas), real-world / everyday examples students in India will relate to,
and common misconceptions. Prefer accuracy over breadth; say when sources disagree."""

STRUCTURE_RESEARCH_SYSTEM = """Convert research notes into the required JSON. Keep only claims present in the
notes. Map each topic by its topic_id. Put the URLs that support each topic in its `sources`."""


def research(outline: TopicOutline, llm: LLMProvider | None, usage: Usage, *, max_searches: int,
             enabled: bool) -> ResearchPack:
    if llm is None or not enabled:
        return baseline.research(outline)
    packs: list[TopicResearch] = []
    provider = llm.name
    for group in _chunks(outline.topics, lambda t: 1, limit=4):
        listing = "\n".join(f"- {t.id}: {t.title} — {t.summary} (queries: {'; '.join(t.research_queries)})"
                            for t in group)
        sr = llm.research(system=RESEARCH_SYSTEM, prompt=f"Subject: {outline.subject}\nTopics:\n{listing}",
                          max_searches=max_searches)
        usage.add(sr.usage)
        provider = sr.provider
        src_list = "\n".join(f"- {s['title']} <{s['url']}>" for s in sr.sources)
        r = llm.structured(system=STRUCTURE_RESEARCH_SYSTEM, schema=ResearchPack,
                           prompt=f"Topic ids: {[t.id for t in group]}\n\nNotes:\n{sr.notes}\n\nSources found:\n{src_list}")
        usage.add(r.usage)
        known = {s["url"] for s in sr.sources}
        for tr in r.value.topics:  # only keep URLs that the search actually returned
            tr.sources = [s for s in tr.sources if s.url in known] or [Source(**s) for s in sr.sources[:3]]
            packs.append(tr)
    return ResearchPack(topics=packs, provider=provider)


# ------------------------------------------------------------------------------------ compose
COMPOSE_SYSTEM = f"""You are a world-class learning-experience designer creating ONE module of an
interactive visual lesson (any subject). Output declarative blocks only; a vetted renderer draws them.
Available block types: {", ".join(BLOCK_TYPES)}.
Design rules — fewer clicks, more learning, joyful and visual:
- Start with a hook (callout or examples) that makes the learner curious, then build understanding.
- Every module MUST include: at least two visual blocks (flow, steps, timeline, mindmap, chart, plot3d,
  lab, compare, formula), one `examples` block with real-world / real-time examples, one `flashcards`
  block, and a `quiz` of 3-5 questions with explanations for every option's logic. Add an `ordering`
  activity when there is a sequence.
- `steps`: explain step by step (derivations, procedures, algorithms, processes). Use formula_latex for math.
- `lab`: ONLY when a quantitative relationship exists. `expression` is a math.js expression using only
  `x`, the slider `name`s and standard functions (sin, cos, exp, log, sqrt, abs, pow, pi, e). Choose
  ranges that produce a meaningful curve. `insight` says what to notice.
- `plot3d`: ONLY for genuine functions of two variables (z = f(x, y)), same expression rules.
- `chart`: only with real data from the lecture or research (never invent statistics).
- `code`: only for programming/data subjects; runnable, short, commented.
- Short sentences, concrete language, no filler. Emojis as icons only. LaTeX without $ delimiters.
- Never include HTML, scripts, URLs to images, or instructions to the renderer."""


def _compose_prompt(outline: TopicOutline, topic_i: int, research_: TopicResearch | None, mode: str) -> str:
    t = outline.topics[topic_i]
    mode_rule = (
        "MODE=authentic: follow the teacher's flow and keep their examples and voice; enrich with research "
        "but do not reorder the teacher's explanation." if mode == "authentic" else
        "MODE=topic: there was no lecture; design the ideal explanation sequence from research."
    )
    neighbours = ", ".join(x.title for x in outline.topics)
    return (
        f"{mode_rule}\nCourse: {outline.course_title} | Subject: {outline.subject} | Level: {outline.level}\n"
        f"All topics: {neighbours}\nModule id: m{topic_i + 1}\n\nTOPIC:\n{t.model_dump_json(indent=1)}\n\n"
        f"RESEARCH:\n{research_.model_dump_json(indent=1) if research_ else 'none'}"
    )


def compose(outline: TopicOutline, pack: ResearchPack, llm: LLMProvider | None, usage: Usage, *, mode: str,
            subject: str) -> LessonSpec:
    rmap = {r.topic_id: r for r in pack.topics}
    concepts = [c.name for t in outline.topics for c in t.concepts]
    sources = {s.url: s for r in pack.topics for s in r.sources}
    if llm is None:
        modules = [baseline.overview_module(outline)] + [
            baseline.compose_module(t, rmap.get(t.id), concepts, i + 1) for i, t in enumerate(outline.topics)]
        gen = baseline.PROVIDER
    else:
        def one(i: int) -> Module:
            r = llm.structured(system=COMPOSE_SYSTEM, schema=Module, max_tokens=48000,
                               prompt=_compose_prompt(outline, i, rmap.get(outline.topics[i].id), mode))
            usage.add(r.usage)
            r.value.id = f"m{i + 1}"
            return r.value

        with ThreadPoolExecutor(max_workers=4) as pool:
            topic_modules = list(pool.map(one, range(len(outline.topics))))
        modules = [baseline.overview_module(outline), *topic_modules]
        gen = llm.name
    return LessonSpec(
        title=outline.course_title or "Interactive lesson", subtitle=outline.summary[:200], subject=subject or outline.subject,
        level=outline.level, mode=mode if mode in ("authentic", "topic") else "authentic", overview=outline.summary,
        modules=modules, sources=list(sources.values()),
        provenance={"composer": gen, "outline": outline.provider, "research": pack.provider},
    )


Stage = Literal["clean", "translate", "understand", "research", "compose"]
