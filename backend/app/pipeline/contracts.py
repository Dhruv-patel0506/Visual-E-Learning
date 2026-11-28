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


class CleanSegment(Strict):
    index: int
    original_text: str
    cleaned_text: str
    keep: bool = True  # False => filtered out (e.g. attendance, off-topic chatter)
    filter_reason: str = ""
    start_ms: int | None = None
    end_ms: int | None = None


class CleanTranscript(Strict):
    schema_version: str = SCHEMA_VERSION
    segments: list[CleanSegment]
    edits: list[Edit] = []
    detected_languages: list[str] = []
    provider: str = ""


class EnglishSegment(Strict):
    index: int
    source_text: str
    english_text: str
    source_language: str = "en"
    start_ms: int | None = None
    end_ms: int | None = None


class EnglishTranscript(Strict):
    schema_version: str = SCHEMA_VERSION
    segments: list[EnglishSegment]
    provider: str = ""

    @property
    def text(self) -> str:
        return "\n".join(s.english_text for s in self.segments)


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


class TopicResearch(Strict):
    topic_id: str
    deep_notes: str = Field(description="Accurate, deeper explanation beyond the lecture")
    real_world_examples: list[str] = []
    common_misconceptions: list[str] = []
    key_facts: list[str] = []
    sources: list[Source] = []


class ResearchPack(Strict):
    schema_version: str = SCHEMA_VERSION
    topics: list[TopicResearch]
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


Block = Annotated[
    Union[
        TextBlock, CardsBlock, CalloutBlock, StepsBlock, FlowBlock, TimelineBlock, CompareBlock,
        FormulaBlock, LabBlock, ChartBlock, Plot3DBlock, CodeBlock, FlashcardsBlock, QuizBlock,
        ExamplesBlock, MindmapBlock, TabsBlock, OrderingBlock,
    ],
    Field(discriminator="type"),
]

BLOCK_TYPES = [
    "text", "cards", "callout", "steps", "flow", "timeline", "compare", "formula", "lab", "chart",
    "plot3d", "code", "flashcards", "quiz", "examples", "mindmap", "tabs", "ordering",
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
