"""Versioned data contracts passed between pipeline stages.

Stage chain:
  ingest      -> RawTranscript
  clean       -> CleanTranscript        (reversible edits recorded)
  translate   -> EnglishTranscript      (original kept alongside)
  understand  -> TopicOutline           (topics in the teacher's order + concepts)
  research    -> ResearchPack           (web-grounded notes + sources per topic)
  compose     -> LessonSpec             (declarative interactive lesson; NO code/HTML from the model)
  render      -> lesson.html            (deterministic renderer + vetted component runtime)
"""
from __future__ import annotations

from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field

SCHEMA_VERSION = "1.0"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------------------- transcripts
class TranscriptSegment(Strict):
    index: int
    text: str
    start_ms: int | None = None
    end_ms: int | None = None
    speaker: str | None = None


class RawTranscript(Strict):
    schema_version: str = SCHEMA_VERSION
    source_kind: Literal["transcript", "audio", "video", "topics"]
    language_hint: str = "auto"
    segments: list[TranscriptSegment]
    asr_provider: str | None = None
    asr_model: str | None = None

    @property
    def full_text(self) -> str:
        return "\n".join(s.text for s in self.segments)


class Edit(Strict):
    """One reversible normalization applied during cleaning."""

    segment_index: int
    kind: Literal["filler", "repetition", "noise", "off_topic", "spelling", "term_repair", "punctuation", "other"]
    original: str
    replacement: str
    reason: str = ""


SpeakerRole = Literal["teacher", "student", "guest", "unknown"]


class SpeakerInfo(Strict):
    """Anonymised speaker. Real names never leave the raw transcript artifact."""

    label: str  # "Teacher", "Student 1", ...
    role: SpeakerRole
    turns: int = 0
    chars: int = 0
    talk_ms: int | None = None


class CleanSegment(Strict):
    index: int
    original_text: str
    cleaned_text: str
    keep: bool = True  # False => filtered out (e.g. attendance, off-topic chatter)
    filter_reason: str = ""
    start_ms: int | None = None
    end_ms: int | None = None
    speaker_label: str | None = None
    speaker_role: SpeakerRole = "unknown"


class CleanTranscript(Strict):
    schema_version: str = SCHEMA_VERSION
    segments: list[CleanSegment]
    edits: list[Edit] = []
    detected_languages: list[str] = []
    speakers: list[SpeakerInfo] = []
    provider: str = ""


class EnglishSegment(Strict):
    index: int
    source_text: str
    english_text: str
    source_language: str = "en"
    start_ms: int | None = None
    end_ms: int | None = None
    speaker_label: str | None = None
    speaker_role: SpeakerRole = "unknown"


class EnglishTranscript(Strict):
    schema_version: str = SCHEMA_VERSION
    segments: list[EnglishSegment]
    provider: str = ""

    @property
    def text(self) -> str:
        return "\n".join(s.english_text for s in self.segments)


# --------------------------------------------------------------------------- categorisation
SegmentCategory = Literal[
    "teaching", "example", "demonstration", "question", "answer", "assignment", "recap", "admin", "chit_chat",
]
SEGMENT_CATEGORIES = list(SegmentCategory.__args__)  # type: ignore[attr-defined]
TEACHING_CATEGORIES = {"teaching", "example", "demonstration", "question", "answer", "assignment", "recap"}


class SegmentLabel(Strict):
    index: int
    category: SegmentCategory
    topic_hint: str = ""


class Taxonomy(Strict):
    """Library catalogue entry for a lecture (drives search, filtering and the future RAG library)."""

    subject: str
    domain: str = ""
    subdomain: str = ""
    topics: list[str] = []
    keywords: list[str] = []
    difficulty: Literal["beginner", "intermediate", "advanced"] = "beginner"
    bloom_levels: list[Literal["remember", "understand", "apply", "analyze", "evaluate", "create"]] = []
    prerequisites: list[str] = []
    audience: str = ""
    content_types: list[str] = Field(default_factory=list, description="e.g. concept, tool demo, case study, Q&A")


class CategorizedTranscript(Strict):
    schema_version: str = SCHEMA_VERSION
    labels: list[SegmentLabel]
    taxonomy: Taxonomy
    provider: str = ""


# --------------------------------------------------------------------------- understanding
class Concept(Strict):
    name: str
    definition: str
    importance: Literal["core", "supporting", "aside"] = "core"


class Topic(Strict):
    id: str
    title: str
    summary: str
    teacher_flow: list[str] = Field(default_factory=list, description="How the teacher taught it, in order")
    concepts: list[Concept] = Field(default_factory=list)
    teacher_examples: list[str] = Field(default_factory=list)
    segment_indices: list[int] = Field(default_factory=list)
    suggested_visuals: list[str] = Field(default_factory=list)
    research_queries: list[str] = Field(default_factory=list)


class TopicOutline(Strict):
    schema_version: str = SCHEMA_VERSION
    course_title: str
    subject: str
    level: str = ""
    summary: str
    topics: list[Topic]
    provider: str = ""


class Source(Strict):
    title: str
    url: str


# --------------------------------------------------------------------------- analytics (deterministic)
class TopicSpan(Strict):
    topic_id: str
    title: str
    start_ms: int | None = None
    end_ms: int | None = None
    share_pct: float = 0.0


class LectureAnalytics(Strict):
    schema_version: str = SCHEMA_VERSION
    duration_min: float | None = None
    turns: int = 0
    speakers: list[SpeakerInfo] = []
    teacher_talk_pct: float = 0.0
    student_talk_pct: float = 0.0
    student_questions: int = 0
    category_pct: dict[str, float] = {}
    teaching_density_pct: float = 0.0
    filtered_pct: float = 0.0
    language_mix: dict[str, float] = {}
    topic_timeline: list[TopicSpan] = []
    quality_flags: list[str] = []


class ScrapedPage(Strict):
    url: str
    title: str = ""
    sha256: str = ""
    chars: int = 0
    excerpt: str = ""


class Video(Strict):
    video_id: str
    title: str
    channel: str = ""
    url: str = ""
    description: str = ""
    from_favourite: bool = False


class TopicResearch(Strict):
    topic_id: str
    videos: list[Video] = []
    deep_notes: str = Field(description="Accurate, deeper explanation beyond the lecture")
    real_world_examples: list[str] = []
    common_misconceptions: list[str] = []
    key_facts: list[str] = []
    sources: list[Source] = []


class ResearchPack(Strict):
    schema_version: str = SCHEMA_VERSION
    topics: list[TopicResearch]
    scraped: list[ScrapedPage] = []
    provider: str = ""


# --------------------------------------------------------------------------- lesson blocks
# Every block is declarative data. The renderer maps each `type` to a vetted component.
class Card(Strict):
    icon: str = Field("💡", description="One emoji")
    title: str
    text: str


class CardsBlock(Strict):
    type: Literal["cards"]
    title: str
    cards: list[Card]


class CalloutBlock(Strict):
    type: Literal["callout"]
    tone: Literal["tip", "warn", "teach", "bad"] = "tip"
    title: str
    text: str


class Step(Strict):
    title: str
    text: str
    formula_latex: str | None = None
    highlight: str | None = Field(None, description="Short phrase to emphasise for this step")


class StepsBlock(Strict):
    """Animated step-by-step walkthrough with play / next / previous."""

    type: Literal["steps"]
    title: str
    steps: list[Step]


class FlowNode(Strict):
    id: str
    label: str
    detail: str = ""


class FlowEdge(Strict):
    source: str
    target: str
    label: str = ""


class FlowBlock(Strict):
    """Process / cycle / cause-effect diagram, animated edge by edge."""

    type: Literal["flow"]
    title: str
    layout: Literal["linear", "cycle", "tree"] = "linear"
    nodes: list[FlowNode]
    edges: list[FlowEdge]


class TimelineEvent(Strict):
    label: str
    title: str
    text: str = ""


class TimelineBlock(Strict):
    type: Literal["timeline"]
    title: str
    events: list[TimelineEvent]


class CompareBlock(Strict):
    type: Literal["compare"]
    title: str
    columns: list[str] = Field(description="Column headers, first column is the aspect")
    rows: list[list[str]]


class FormulaVariable(Strict):
    symbol: str
    meaning: str
    unit: str = ""


class FormulaBlock(Strict):
    type: Literal["formula"]
    title: str
    latex: str
    explanation: str
    variables: list[FormulaVariable] = []


class Slider(Strict):
    name: str = Field(description="Variable name used in the expression, e.g. a")
    label: str
    min: float
    max: float
    step: float
    value: float


class LabBlock(Strict):
    """Interactive lab: sliders drive a math.js expression y = f(x, params) plotted live."""

    type: Literal["lab"]
    title: str
    instructions: str
    expression: str = Field(description="math.js expression in x and slider names, e.g. a*sin(b*x)")
    x_min: float = -10
    x_max: float = 10
    x_label: str = "x"
    y_label: str = "y"
    sliders: list[Slider]
    insight: str = Field("", description="What the learner should notice while moving sliders")


class Series(Strict):
    name: str
    x: list[str]
    y: list[float]


class ChartBlock(Strict):
    type: Literal["chart"]
    title: str
    kind: Literal["bar", "line", "pie", "scatter", "area"]
    series: list[Series]
    x_label: str = ""
    y_label: str = ""
    caption: str = ""


class Plot3DBlock(Strict):
    """3-D surface z = f(x, y) (math.js expression), rotatable."""

    type: Literal["plot3d"]
    title: str
    expression: str
    x_range: list[float] = [-5, 5]
    y_range: list[float] = [-5, 5]
    caption: str = ""


class CodeBlock(Strict):
    type: Literal["code"]
    title: str
    language: str = "python"
    code: str
    explanation: str = ""


class Flashcard(Strict):
    front: str
    back: str


class FlashcardsBlock(Strict):
    type: Literal["flashcards"]
    title: str
    cards: list[Flashcard]


class QuizQuestion(Strict):
    question: str
    options: list[str]
    answer_index: int
    explanation: str


class QuizBlock(Strict):
    type: Literal["quiz"]
    title: str = "Quick check"
    questions: list[QuizQuestion]


class Example(Strict):
    icon: str = "🌍"
    title: str
    text: str


class ExamplesBlock(Strict):
    """Real-time / real-world examples that make the idea click."""

    type: Literal["examples"]
    title: str
    examples: list[Example]


class MindmapBranch(Strict):
    label: str
    children: list[str] = []


class MindmapBlock(Strict):
    type: Literal["mindmap"]
    title: str
    center: str
    branches: list[MindmapBranch]


class TabItem(Strict):
    label: str
    text: str


class TabsBlock(Strict):
    type: Literal["tabs"]
    title: str
    tabs: list[TabItem]


class TextBlock(Strict):
    type: Literal["text"]
    title: str = ""
    markdown: str = Field(description="Light markdown: **bold**, *italic*, `code`, - bullets")


class SortItem(Strict):
    text: str
    order: int


class OrderingBlock(Strict):
    """Drag-to-order activity (e.g. put the steps of a process in sequence)."""

    type: Literal["ordering"]
    title: str
    instructions: str
    items: list[SortItem]


class VideoBlock(Strict):
    """Embedded YouTube video. video_id must come from the research stage (validated)."""

    type: Literal["video"]
    title: str
    video_id: str
    start_s: int = 0
    caption: str = ""


class MatchPair(Strict):
    left: str
    right: str


class MatchBlock(Strict):
    """Match each term to its definition / partner (shuffled on screen)."""

    type: Literal["match"]
    title: str
    instructions: str = "Match each item on the left with the right one."
    pairs: list[MatchPair]


class FillBlankBlock(Strict):
    """Sentence with blanks written as [[answer]] or [[answer|alt answer]]; numeric answers allow tolerance."""

    type: Literal["fill_blank"]
    title: str
    text: str
    tolerance: float = 0.0
    explanation: str = ""


Block = Annotated[
    Union[
        TextBlock, CardsBlock, CalloutBlock, StepsBlock, FlowBlock, TimelineBlock, CompareBlock,
        FormulaBlock, LabBlock, ChartBlock, Plot3DBlock, CodeBlock, FlashcardsBlock, QuizBlock,
        ExamplesBlock, MindmapBlock, TabsBlock, OrderingBlock, VideoBlock, MatchBlock, FillBlankBlock,
    ],
    Field(discriminator="type"),
]

BLOCK_TYPES = [
    "text", "cards", "callout", "steps", "flow", "timeline", "compare", "formula", "lab", "chart",
    "plot3d", "code", "flashcards", "quiz", "examples", "mindmap", "tabs", "ordering", "video", "match", "fill_blank",
]


class Module(Strict):
    id: str
    icon: str = Field("📘", description="One emoji")
    title: str
    subtitle: str = ""
    objectives: list[str] = []
    blocks: list[Block]


class LessonSpec(Strict):
    schema_version: str = SCHEMA_VERSION
    title: str
    subtitle: str = ""
    subject: str = ""
    level: str = ""
    mode: Literal["authentic", "topic"] = "authentic"
    language: str = "en"
    overview: str = ""
    modules: list[Module]
    sources: list[Source] = []
    provenance: dict[str, str] = {}


# --------------------------------------------------------------------------- output package (frontend contract)
class PackageTurn(Strict):
    index: int
    start_ms: int | None = None
    end_ms: int | None = None
    speaker: str | None = None
    role: SpeakerRole = "unknown"
    category: str = ""
    text: str


class LectureInfo(Strict):
    lecture_id: str
    title: str
    course_code: str
    course_title: str
    recorded_on: str | None = None
    input_kind: str
    mode: str


class LessonPackage(Strict):
    """Everything a frontend needs to embed one lecture, independent of any HTML design.

    Versioned: frontends should check `schema_version` and ignore unknown fields."""

    schema_version: str = SCHEMA_VERSION
    package_id: str
    lecture: LectureInfo
    taxonomy: Taxonomy
    analytics: LectureAnalytics
    outline: TopicOutline
    research: ResearchPack
    lesson: LessonSpec
    transcript: list[PackageTurn]
    provenance: dict[str, str] = {}
