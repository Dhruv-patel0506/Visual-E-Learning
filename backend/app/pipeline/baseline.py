"""Offline deterministic BASELINE for every stage.

This exists so the pipeline is runnable and testable without any API key or GPU. It is clearly
labelled `offline-baseline` in provenance and is NOT the production intelligence: it cannot
translate, does shallow topic segmentation, and builds lessons from transcript sentences only.
"""
from __future__ import annotations

import math
import re
from collections import Counter

from .contracts import (
    CalloutBlock, Card, CardsBlock, CategorizedTranscript, CleanSegment, CleanTranscript, Concept, Edit,
    EnglishSegment, EnglishTranscript, Flashcard, FlashcardsBlock, MatchBlock, MatchPair, MindmapBlock, MindmapBranch,
    Module, VideoBlock,
    OrderingBlock, QuizBlock, QuizQuestion, RawTranscript, ResearchPack, SegmentLabel, SortItem, SpeakerInfo, Step,
    StepsBlock, Taxonomy, TextBlock, Topic, TopicOutline, TopicResearch,
)

PROVIDER = "offline-baseline"

_FILLERS = re.compile(r"\b(?:um+|uh+|erm+|hmm+|ah+|uhh+|umm+)\b[,.]?\s*", re.I)
_REPEAT = re.compile(r"\b(\w+)(\s+\1\b)+", re.I)
_NOISE = re.compile(r"\[(?:inaudible|music|noise|laughter|crosstalk|silence)[^\]]*\]", re.I)
_ADMIN = re.compile(r"(?:\b(?:attendance|roll\s*(?:no|number|call)|present\s+(?:sir|ma'?am|miss)|"
                    r"can you hear me|is my (?:screen|audio) visible|mute (?:yourself|your mic))\b|"
                    r"वौइस्|वॉइस|आवाज़? नहीं|सुनाई|माइक|म्यूट|अटेंडेंस|हैलो|हेलो)", re.I)
_ASSIGN = re.compile(r"\b(?:homework|assignment|task|submit|deadline|test)\b|होमवर्क|असाइनमेंट|टास्क|सबमिट", re.I)
_EXAMPLE = re.compile(r"\b(?:for example|for instance|suppose|imagine|e\.g\.)\b|एग्जाम्पल|उदाहरण|जैसे की|मान लो", re.I)
_DEF = re.compile(r"\b(?:is|are)\s+(?:a|an|the|called|known as)\b|\brefers? to\b|\bmeans\b|\bdefined as\b", re.I)
_SENT = re.compile(r"(?<=[.!?।॥])\s+")
_LETTERS = r"A-Za-zऀ-ॣ०-ॿ઀-૿"  # excludes danda punctuation ।॥
_WORD = re.compile(rf"[{_LETTERS}][{_LETTERS}\-]{{2,}}")
_STOP = set("""the and for that this with are was were you your have has had not but can will what when
which their there they them from into about then than also just like very more most some such only
other these those our out over its it's let's we us is be been being do does did so if or as at by an
of on in to a i me my he she his her would could should may might going go get got okay ok right yes
now here how why all any each one two three first second next see look say said thing things way
because well really actually basically
है हैं का की के को में से पे पर और तो ना नहीं हाँ हां ये वो यह वह क्या कुछ भी एक था थी थे हो रहा रही रहे कर करना
करते करेंगे करो अभी मतलब ओके सर बोला बोल बोलो तुम आप हम मैं मुझे उसको उसका उसकी इसमें इसको उस इस जो जैसे वाला वाली वाले
बहुत अपन लिए ठीक अच्छा येस हेलो हैलो फिर क्योंकि लेकिन बट एंड सो अगर तक साथ बार दो गया गई गए दिया देना होता होती होगा
सकते सकता चाहिए वहाँ यहाँ यहां कैसे कब कौन किसी सबसे सब हमें उन्होंने उनका उनको जाता जाती रहता""".split())


def detect_languages(text: str) -> list[str]:
    langs = []
    if re.search(r"[઀-૿]", text):
        langs.append("gu")
    if re.search(r"[ऀ-ॿ]", text):
        langs.append("hi")
    if re.search(r"[A-Za-z]{3,}", text):
        langs.append("en")
    return langs or ["und"]


def clean(raw: RawTranscript, roles: dict[str, tuple[str, str]] | None = None,
          speakers: list[SpeakerInfo] | None = None) -> CleanTranscript:
    roles = roles or {}
    segs, edits = [], []
    for s in raw.segments:
        label, role = roles.get(s.speaker or "", (None, "unknown"))
        text = s.text
        for kind, rx, repl in (("noise", _NOISE, ""), ("filler", _FILLERS, ""), ("repetition", _REPEAT, r"\1")):
            for m in rx.finditer(text):
                edits.append(Edit(segment_index=s.index, kind=kind, original=m.group(0),
                                  replacement=m.expand(repl) if repl else "", reason=f"baseline {kind} rule"))
            text = rx.sub(repl, text)
        text = re.sub(r"\s{2,}", " ", text).strip()
        admin = bool(_ADMIN.search(text)) and len(text) < 220
        segs.append(CleanSegment(index=s.index, original_text=s.text, cleaned_text=text, keep=bool(text) and not admin,
                                 filter_reason="classroom admin / non-teaching" if admin else ("" if text else "empty"),
                                 start_ms=s.start_ms, end_ms=s.end_ms, speaker_label=label, speaker_role=role))
    return CleanTranscript(segments=segs, edits=edits, detected_languages=detect_languages(raw.full_text),
                           speakers=speakers or [], provider=PROVIDER)


def translate(ct: CleanTranscript) -> EnglishTranscript:
    out = []
    for s in ct.segments:
        if not s.keep:
            continue
        langs = detect_languages(s.cleaned_text)
        src = next((l for l in langs if l != "en"), "en")
        out.append(EnglishSegment(index=s.index, source_text=s.cleaned_text, english_text=s.cleaned_text,
                                  source_language=src, start_ms=s.start_ms, end_ms=s.end_ms,
                                  speaker_label=s.speaker_label, speaker_role=s.speaker_role))
    return EnglishTranscript(segments=out, provider=f"{PROVIDER} (no translation performed)")


def categorize(et: EnglishTranscript, *, subject: str = "") -> CategorizedTranscript:
    """Heuristic segment categories + keyword taxonomy (baseline only)."""
    labels: list[SegmentLabel] = []
    prev_question = False
    for s in et.segments:
        t = s.english_text
        is_q = t.rstrip().endswith("?") or "?" in t[-40:]
        if _ASSIGN.search(t):
            cat = "assignment"
        elif s.speaker_role == "student" and is_q:
            cat = "question"
        elif s.speaker_role == "teacher" and prev_question:
            cat = "answer"
        elif _EXAMPLE.search(t):
            cat = "example"
        elif len(t) < 45 or (s.speaker_role == "student" and len(t) < 120):
            cat = "chit_chat"
        else:
            cat = "teaching"
        prev_question = cat == "question"
        labels.append(SegmentLabel(index=s.index, category=cat))  # type: ignore[arg-type]
    teach = [s.english_text for s, lab in zip(et.segments, labels) if lab.category in ("teaching", "example", "answer")]
    keys = _keyphrases(teach or [s.english_text for s in et.segments], 10)
    return CategorizedTranscript(labels=labels, taxonomy=Taxonomy(
        subject=subject or "General", topics=[k.title() for k in keys[:5]], keywords=keys,
        content_types=sorted({lab.category for lab in labels} & {"teaching", "example", "question", "assignment"}),
    ), provider=PROVIDER)


def _tokens(text: str) -> list[str]:
    return [w.lower() for w in _WORD.findall(text) if w.lower() not in _STOP]


def _keyphrases(texts: list[str], k: int) -> list[str]:
    uni, bi = Counter(), Counter()
    for t in texts:
        toks = _tokens(t)
        uni.update(toks)
        bi.update(f"{a} {b}" for a, b in zip(toks, toks[1:]))
    phrases: list[str] = []
    for p, c in bi.most_common(k * 3):
        if c >= 2 and len(phrases) < k // 2 and not any(set(p.split()) & set(q.split()) for q in phrases):
            phrases.append(p)
    used = {w for p in phrases for w in p.split()}
    phrases += [w for w, _ in uni.most_common(k * 3) if w not in used][: k - len(phrases)]
    return phrases[:k]


def _segment_boundaries(texts: list[str], max_topics: int = 8) -> list[int]:
    """TextTiling-style: cosine similarity between adjacent windows; deepest valleys = boundaries."""
    n = len(texts)
    if n < 6:
        return [0]
    vecs = [Counter(_tokens(t)) for t in texts]
    w = 2

    def cos(a: Counter, b: Counter) -> float:
        num = sum(a[x] * b[x] for x in a if x in b)
        den = math.sqrt(sum(v * v for v in a.values()) * sum(v * v for v in b.values())) or 1.0
        return num / den

    scores = []
    for i in range(1, n):
        left = sum((vecs[j] for j in range(max(0, i - w), i)), Counter())
        right = sum((vecs[j] for j in range(i, min(n, i + w))), Counter())
        scores.append((cos(left, right), i))
    want = min(max_topics, max(1, n // 6)) - 1
    picked: list[int] = []
    for _, i in sorted(scores):
        if all(abs(i - p) >= 4 for p in picked) and i >= 3 and n - i >= 3:
            picked.append(i)
        if len(picked) >= want:
            break
    return [0, *sorted(picked)]


def understand(et: EnglishTranscript, *, course_title: str, subject: str, mode: str) -> TopicOutline:
    texts = [s.english_text for s in et.segments]
    if mode == "topic":
        topics = [Topic(id=f"t{i+1}", title=t.strip().title(), summary=f"Study of {t.strip()}.",
                        research_queries=[t.strip()]) for i, t in enumerate(texts)]
        return TopicOutline(course_title=course_title, subject=subject, summary="Topics: " + ", ".join(texts),
                            topics=topics, provider=PROVIDER)
    bounds = _segment_boundaries(texts)
    topics = []
    for ti, start in enumerate(bounds):
        end = bounds[ti + 1] if ti + 1 < len(bounds) else len(texts)
        chunk = texts[start:end]
        keys = _keyphrases(chunk, 6) or [f"part {ti+1}"]
        sents = [s for t in chunk for s in _SENT.split(t) if len(s.split()) > 4]
        defs = [s for s in sents if _DEF.search(s)]
        concepts = []
        for kp in keys[:5]:
            d = next((s for s in defs if kp.split()[0] in s.lower()), None) or next(
                (s for s in sents if kp.split()[0] in s.lower()), "")
            concepts.append(Concept(name=kp.title(), definition=d.strip(), importance="core" if d in defs else "supporting"))
        topics.append(Topic(
            id=f"t{ti+1}", title=(keys[0].title() if len(keys) < 2 or set(keys[0].split()) & set(keys[1].split())
                                         else f"{keys[0].title()} & {keys[1].title()}"), summary=" ".join(sents[:2])[:400],
            teacher_flow=sents[:6], concepts=concepts,
            teacher_examples=[s for s in sents if re.search(r"\bfor example\b|\bsuppose\b|\bimagine\b|\blike when\b", s, re.I)][:3],
            segment_indices=[et.segments[i].index for i in range(start, end)],
            research_queries=keys[:2],
        ))
    allkeys = _keyphrases(texts, 4)
    return TopicOutline(course_title=course_title or " / ".join(k.title() for k in allkeys[:2]), subject=subject,
                        summary=" ".join(texts)[:500], topics=topics, provider=PROVIDER)


def research(outline: TopicOutline) -> ResearchPack:
    return ResearchPack(topics=[TopicResearch(topic_id=t.id, deep_notes="") for t in outline.topics],
                        provider=f"{PROVIDER} (no web research performed)")


def compose_module(topic: Topic, research_: TopicResearch | None, all_concepts: list[str], idx: int) -> Module:
    blocks = []
    if topic.summary:
        blocks.append(TextBlock(type="text", title="What this part is about", markdown=topic.summary))
    if research_ and research_.deep_notes:
        blocks.append(TextBlock(type="text", title="Going deeper (from web sources)",
                                markdown=research_.deep_notes[:1200]))
    if topic.concepts:
        blocks.append(CardsBlock(type="cards", title="Key ideas", cards=[
            Card(icon="💡", title=c.name, text=c.definition or "Mentioned in the lecture.") for c in topic.concepts]))
    if len(topic.teacher_flow) >= 2:
        blocks.append(StepsBlock(type="steps", title="How the teacher explained it, step by step",
                                 steps=[Step(title=f"Step {i+1}", text=s) for i, s in enumerate(topic.teacher_flow)]))
    if topic.teacher_examples:
        blocks.append(CalloutBlock(type="callout", tone="teach", title="Example from class",
                                   text=" ".join(topic.teacher_examples)))
    for v in (research_.videos if research_ else [])[:1]:
        blocks.append(VideoBlock(type="video", title=v.title, video_id=v.video_id, caption=f"From {v.channel}"))
    defs = [c for c in topic.concepts if c.definition]
    if len(defs) >= 2:
        blocks.append(MatchBlock(type="match", title="Match the idea to its meaning",
                                 pairs=[MatchPair(left=c.name, right=c.definition[:160]) for c in defs[:5]]))
    if defs:
        blocks.append(FlashcardsBlock(type="flashcards", title="Flip to remember",
                                      cards=[Flashcard(front=c.name, back=c.definition) for c in defs]))
        qs = []
        for c in defs[:3]:
            distractors = [x for x in all_concepts if x != c.name][:3]
            opts = sorted([c.name, *distractors])
            masked = re.sub(re.escape(c.name), "_____", c.definition, flags=re.I)
            qs.append(QuizQuestion(question=f"Which idea fits the blank? “{masked}”", options=opts,
                                   answer_index=opts.index(c.name), explanation=c.definition))
        if qs:
            blocks.append(QuizBlock(type="quiz", title="Quick check", questions=qs))
    if len(topic.teacher_flow) >= 3:
        blocks.append(OrderingBlock(type="ordering", title="Put the explanation back in order",
                                    instructions="Drag the cards into the order the teacher used.",
                                    items=[SortItem(text=s[:140], order=i) for i, s in enumerate(topic.teacher_flow[:5])]))
    if not blocks:
        blocks.append(TextBlock(type="text", title=topic.title, markdown=topic.summary or topic.title))
    return Module(id=f"m{idx}", icon="📘", title=topic.title, subtitle=topic.summary[:120],
                  objectives=[f"Explain {c.name.lower()}" for c in topic.concepts[:3]], blocks=blocks)


def overview_module(outline: TopicOutline) -> Module:
    return Module(id="m0", icon="🧭", title="Course map", subtitle=outline.summary[:140], blocks=[
        MindmapBlock(type="mindmap", title="Everything in this lesson", center=outline.course_title or "Lesson",
                     branches=[MindmapBranch(label=t.title, children=[c.name for c in t.concepts[:4]])
                               for t in outline.topics]),
    ])
