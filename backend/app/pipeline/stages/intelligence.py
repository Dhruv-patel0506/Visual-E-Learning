"""Stages 2-6: clean, translate, understand, research, compose.

Each stage uses the configured LLM provider when available, otherwise the labelled offline baseline.
"""
from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

from pydantic import BaseModel, ConfigDict

from ...providers.llm import LLMProvider, Usage
from .. import baseline
from ..contracts import (
    BLOCK_TYPES, SEGMENT_CATEGORIES, CategorizedTranscript, CleanSegment, CleanTranscript, Edit, EnglishSegment,
    EnglishTranscript, LessonSpec, Module, RawTranscript, ResearchPack, ScrapedPage, SegmentLabel, Source,
    TopicOutline, TopicResearch, Video,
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
Hinglish/code-mixed or English; may be messy ASR output). Online-class exports often write English technical
words in Devanagari/Gujarati script (e.g. "गेस्ट पोस्टिंग" = "guest posting", "सर्वर" = "server"); auto-transcription
also mishears them ("गैस पोस्टिंग" for guest posting). Each segment shows the speaker's role label.
For each segment:
- Remove disfluencies (um, uh, false starts), stutters, accidental repetition, ASR noise tags.
- Fix obvious ASR spelling errors and technical terms ONLY when context makes the intended term clear.
- Keep the original language and script (translation happens later). Keep teacher emphasis,
  meaningful repetition, negations, numbers, formulas, code and examples exactly.
- Set keep=false only for non-teaching content: attendance, audio checks, discipline, logistics,
  unrelated chatter (jobs, personal talk, connection problems). Give a short filter_reason. When unsure, keep it.
  Student questions and the teacher's answers are teaching content: keep them.
- Privacy: replace any person's name inside the text with their role ("the teacher", "a student").
Record every substantive change in `edits` (original span -> replacement, kind, reason)."""


def clean(raw: RawTranscript, llm: LLMProvider | None, usage: Usage, *,
          roles: dict[str, tuple[str, str]] | None = None, speakers: list | None = None) -> CleanTranscript:
    roles = roles or {}
    if llm is None or raw.source_kind == "topics":
        return baseline.clean(raw, roles, speakers)
    by_idx = {s.index: s for s in raw.segments}
    role_of = {s.index: roles.get(s.speaker or "", (None, "unknown")) for s in raw.segments}
    segs: list[CleanSegment] = []
    edits: list[Edit] = []
    for chunk in _chunks(raw.segments, lambda s: len(s.text)):
        payload = json.dumps([{"index": s.index, "speaker": role_of[s.index][0] or "unknown", "text": s.text}
                              for s in chunk], ensure_ascii=False)
        r = llm.structured(system=CLEAN_SYSTEM, prompt=f"Segments:\n{payload}", schema=_CleanChunk)
        usage.add(r.usage)
        got = {c.index: c for c in r.value.segments}
        for s in chunk:  # never drop a segment silently: missing => keep original
            c = got.get(s.index)
            segs.append(CleanSegment(
                index=s.index, original_text=s.text, cleaned_text=(c.cleaned_text if c else s.text),
                keep=(c.keep if c else True), filter_reason=(c.filter_reason if c else ""),
                start_ms=by_idx[s.index].start_ms, end_ms=by_idx[s.index].end_ms,
                speaker_label=role_of[s.index][0], speaker_role=role_of[s.index][1]))  # type: ignore[arg-type]
        edits += r.value.edits
    return CleanTranscript(segments=segs, edits=edits, detected_languages=baseline.detect_languages(raw.full_text),
                           speakers=speakers or [], provider=f"{llm.name}")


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
                                   source_language="en", start_ms=s.start_ms, end_ms=s.end_ms,
                                   speaker_label=s.speaker_label, speaker_role=s.speaker_role) for s in chunk]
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
                                      start_ms=s.start_ms, end_ms=s.end_ms,
                                      speaker_label=s.speaker_label, speaker_role=s.speaker_role))
    return EnglishTranscript(segments=out, provider=llm.name)


# --------------------------------------------------------------------------------- categorize
CATEGORIZE_SYSTEM = f"""You are a librarian and instructional analyst. Given an English classroom transcript
(segments prefixed with [index] and speaker role):
1. Label EVERY segment with exactly one category: {", ".join(SEGMENT_CATEGORIES)}.
   teaching = explanation of subject matter; example = concrete example/case; demonstration = teacher showing a
   tool/screen/steps live; question / answer = Q&A about the subject; assignment = homework/tasks/deadlines;
   recap = summary or revision; admin = logistics, audio checks, attendance; chit_chat = unrelated talk.
   topic_hint: 2-5 words naming the subject topic for teaching-type segments, else "".
2. Build the library catalogue entry (taxonomy) for the whole lecture: subject, domain, subdomain, topics actually
   taught (in order), search keywords, difficulty, Bloom levels exercised, prerequisites, audience, content types.
Use standard English terminology. Base everything on the transcript only."""


class _LabelChunk(_S):
    labels: list[SegmentLabel]


def categorize(et: EnglishTranscript, llm: LLMProvider | None, usage: Usage, *, subject: str) -> CategorizedTranscript:
    if llm is None:
        return baseline.categorize(et, subject=subject)
    labels: list[SegmentLabel] = []
    chunks = _chunks(et.segments, lambda s: len(s.english_text), limit=24000)
    for chunk in chunks[:-1]:
        text = "\n".join(f"[{s.index}] ({s.speaker_label or 'unknown'}) {s.english_text}" for s in chunk)
        r = llm.structured(system=CATEGORIZE_SYSTEM + "\nReturn only the labels for this part.",
                           prompt=text, schema=_LabelChunk)
        usage.add(r.usage)
        labels += r.value.labels
    last = chunks[-1] if chunks else []
    text = "\n".join(f"[{s.index}] ({s.speaker_label or 'unknown'}) {s.english_text}" for s in last)
    overview = " | ".join(s.english_text[:160] for s in et.segments[:: max(1, len(et.segments) // 40)])
    r = llm.structured(system=CATEGORIZE_SYSTEM, schema=CategorizedTranscript, max_tokens=48000,
                       prompt=f"Course subject hint: {subject or 'infer'}\nWhole-lecture sample: {overview}\n\n"
                              f"Segments to label:\n{text}")
    usage.add(r.usage)
    known = {s.index for s in et.segments}
    labels = [lab for lab in labels + r.value.labels if lab.index in known]
    got = {lab.index for lab in labels}
    labels += [SegmentLabel(index=i, category="teaching") for i in known - got]  # never lose a segment
    labels.sort(key=lambda lab: lab.index)
    return CategorizedTranscript(labels=labels, taxonomy=r.value.taxonomy, provider=llm.name)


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


PageFetcher = Callable[[str, str], "tuple[ScrapedPage, str] | None"]  # (url, topic) -> (meta, full text)
EXCERPT_CHARS = 6000


def research(outline: TopicOutline, llm: LLMProvider | None, usage: Usage, *, max_searches: int, enabled: bool,
             fetch_page: PageFetcher | None = None, pages_per_topic: int = 3,
             discover: Callable[[str], list[dict[str, str]]] | None = None,
             find_videos: Callable[[str], list[Video]] | None = None) -> ResearchPack:
    pack = _research_text(outline, llm, usage, max_searches=max_searches, enabled=enabled, fetch_page=fetch_page,
                          pages_per_topic=pages_per_topic, discover=discover)
    if find_videos:  # YouTube (premium): attach explanatory videos per topic
        by_id = {t.topic_id: t for t in pack.topics}
        for t in outline.topics:
            tr = by_id.get(t.id) or TopicResearch(topic_id=t.id)
            if t.id not in by_id:
                pack.topics.append(tr)
            tr.videos = find_videos(f"{t.title} {outline.subject}".strip())
    return pack


def _research_text(outline: TopicOutline, llm: LLMProvider | None, usage: Usage, *, max_searches: int, enabled: bool,
                   fetch_page: PageFetcher | None, pages_per_topic: int,
                   discover: Callable[[str], list[dict[str, str]]] | None) -> ResearchPack:
    """discover -> scrape -> ground. Discovery: Claude web search (with key) or `discover` (e.g. Wikipedia).
    Scraping: `fetch_page` (cached web scraper). Grounding: notes are built from scraped page text."""
    if not enabled or (llm is None and (discover is None or fetch_page is None)):
        return baseline.research(outline)
    packs: list[TopicResearch] = []
    scraped: dict[str, ScrapedPage] = {}
    provider = llm.name if llm else "scraper"
    for group in _chunks(outline.topics, lambda t: 1, limit=4):
        notes, found = "", []
        if llm is not None:
            listing = "\n".join(f"- {t.id}: {t.title} — {t.summary} (queries: {'; '.join(t.research_queries)})"
                                for t in group)
            sr = llm.research(system=RESEARCH_SYSTEM, prompt=f"Subject: {outline.subject}\nTopics:\n{listing}",
                              max_searches=max_searches)
            usage.add(sr.usage)
            provider, notes, found = sr.provider, sr.notes, sr.sources
        else:
            for t in group:
                for q in (t.research_queries or [t.title])[:2]:
                    found += [{**hit, "topic": t.id} for hit in discover(f"{q} {outline.subject}".strip())]
        # scrape the discovered pages (cached, polite, SSRF-safe)
        texts: dict[str, str] = {}
        if fetch_page is not None:
            for hit in found[: pages_per_topic * len(group)]:
                if hit["url"] in scraped or hit["url"] in texts:
                    continue
                got = fetch_page(hit["url"], hit.get("topic", group[0].id))
                if got:
                    meta, text = got
                    scraped[hit["url"]], texts[hit["url"]] = meta, text
                    usage.pages_scraped += 1
        known = {h["url"]: h.get("title", h["url"]) for h in found}
        if llm is not None:
            excerpts = "\n\n".join(f"### {scraped[u].title} <{u}>\n{t[:EXCERPT_CHARS]}" for u, t in texts.items())
            src_list = "\n".join(f"- {t} <{u}>" for u, t in known.items())
            r = llm.structured(system=STRUCTURE_RESEARCH_SYSTEM, schema=ResearchPack, prompt=(
                f"Topic ids: {[t.id for t in group]}\n\nResearch notes:\n{notes}\n\nScraped page text:\n{excerpts}"
                f"\n\nSources found:\n{src_list}"))
            usage.add(r.usage)
            for tr in r.value.topics:  # only keep URLs that search actually returned
                tr.sources = [s for s in tr.sources if s.url in known] or [Source(title=t, url=u) for u, t in list(known.items())[:3]]
                packs.append(tr)
        else:
            for t in group:
                mine = [h for h in found if h.get("topic") == t.id and h["url"] in texts]
                body = "\n\n".join(texts[h["url"]][:1500] for h in mine[:2])
                packs.append(TopicResearch(topic_id=t.id, deep_notes=body,
                                           sources=[Source(title=scraped[h["url"]].title, url=h["url"]) for h in mine]))
    return ResearchPack(topics=packs, scraped=list(scraped.values()), provider=provider)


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
- `video`: only with a video_id listed under RESEARCH videos; at most one per module, placed after the core idea.
- `match` (term ↔ definition pairs) and `fill_blank` (text with [[answer]] or [[answer|alternative]] blanks;
  set tolerance for numeric answers) are quick active-recall checks; use one of them in most modules.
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
        def one(i: int):
            r = llm.structured(system=COMPOSE_SYSTEM, schema=Module, max_tokens=48000,
                               prompt=_compose_prompt(outline, i, rmap.get(outline.topics[i].id), mode))
            r.value.id = f"m{i + 1}"
            return r.value, r.usage

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(one, range(len(outline.topics))))
        for _, u in results:  # summed in this thread: shared counters are not thread-safe
            usage.add(u)
        topic_modules = [m for m, _ in results]
        modules = [baseline.overview_module(outline), *topic_modules]
        gen = llm.name
    return LessonSpec(
        title=outline.course_title or "Interactive lesson", subtitle=outline.summary[:200], subject=subject or outline.subject,
        level=outline.level, mode=mode if mode in ("authentic", "topic") else "authentic", overview=outline.summary,
        modules=modules, sources=list(sources.values()),
        provenance={"composer": gen, "outline": outline.provider, "research": pack.provider},
    )
