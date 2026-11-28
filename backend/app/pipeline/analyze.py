"""Deterministic lecture analytics (no LLM): talk ratios, category mix, topic timeline, quality flags."""
from __future__ import annotations

from collections import Counter

from .baseline import detect_languages
from .contracts import (
    TEACHING_CATEGORIES, CategorizedTranscript, CleanTranscript, EnglishTranscript, LectureAnalytics, TopicOutline,
    TopicSpan,
)


def _pct(part: float, whole: float) -> float:
    return round(100.0 * part / whole, 1) if whole else 0.0


def analyze(clean: CleanTranscript, english: EnglishTranscript, cats: CategorizedTranscript,
            outline: TopicOutline) -> LectureAnalytics:
    segs = clean.segments
    total_chars = sum(len(s.original_text) for s in segs) or 1
    starts = [s.start_ms for s in segs if s.start_ms is not None]
    ends = [s.end_ms for s in segs if s.end_ms is not None]
    duration = round((max(ends) - min(starts)) / 60000, 1) if starts and ends else None

    role_chars: Counter[str] = Counter()
    for s in segs:
        role_chars[s.speaker_role] += len(s.original_text)
    filtered_chars = sum(len(s.original_text) for s in segs if not s.keep)

    cat_of = {lab.index: lab.category for lab in cats.labels}
    cat_chars: Counter[str] = Counter()
    eng_by_idx = {e.index: e for e in english.segments}
    for idx, e in eng_by_idx.items():
        cat_chars[cat_of.get(idx, "teaching")] += len(e.english_text)
    eng_total = sum(cat_chars.values()) or 1
    teaching = sum(v for k, v in cat_chars.items() if k in TEACHING_CATEGORIES)

    lang: Counter[str] = Counter()
    for s in segs:
        for code in detect_languages(s.original_text):
            lang[code] += len(s.original_text)
    lang_total = sum(lang.values()) or 1

    timeline = []
    eng_total_by_topic = 0
    for t in outline.topics:
        ts = [eng_by_idx[i] for i in t.segment_indices if i in eng_by_idx]
        chars = sum(len(x.english_text) for x in ts)
        eng_total_by_topic += chars
        st = [x.start_ms for x in ts if x.start_ms is not None]
        en = [x.end_ms for x in ts if x.end_ms is not None]
        timeline.append(TopicSpan(topic_id=t.id, title=t.title, start_ms=min(st) if st else None,
                                  end_ms=max(en) if en else None, share_pct=chars))
    for span in timeline:
        span.share_pct = _pct(span.share_pct, eng_total_by_topic)

    a = LectureAnalytics(
        duration_min=duration, turns=len(segs), speakers=clean.speakers,
        teacher_talk_pct=_pct(role_chars["teacher"], total_chars),
        student_talk_pct=_pct(role_chars["student"], total_chars),
        student_questions=sum(1 for lab in cats.labels if lab.category == "question"),
        category_pct={k: _pct(v, eng_total) for k, v in sorted(cat_chars.items(), key=lambda kv: -kv[1])},
        teaching_density_pct=_pct(teaching, eng_total),
        filtered_pct=_pct(filtered_chars, total_chars),
        language_mix={k: _pct(v, lang_total) for k, v in lang.most_common()},
        topic_timeline=timeline,
    )
    if duration is not None and duration < 5:
        a.quality_flags.append("very_short_recording")
    if a.teaching_density_pct < 40:
        a.quality_flags.append("low_teaching_density")
    if a.filtered_pct > 40:
        a.quality_flags.append("high_off_topic_share")
    if not outline.topics:
        a.quality_flags.append("no_topics_detected")
    if role_chars["teacher"] == 0 and clean.speakers:
        a.quality_flags.append("teacher_not_identified")
    return a
