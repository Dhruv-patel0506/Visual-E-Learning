"""Strict JSON contracts shared by the backend, the models (via instructor) and the desktop app.

The desktop TypeScript types are generated from these (desktop/scripts/gen-types.mjs), so the two never drift.
Coordinates on screen/board are normalized integers 0..1000; boxes are [ymin, xmin, ymax, xmax].
Models never return code or HTML: only these declarative shapes, which the client renders.
"""
from __future__ import annotations

import uuid
from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field

LearningPhase = Literal["FOUNDATION", "GUIDED_PRACTICE", "MARKET_CAPSTONE"]
VisualType = Literal["2D_CANVAS", "3D_SCENE", "HYBRID"]
Color = Literal["ink", "blue", "red", "green", "orange", "violet", "yellow", "white"]
Coord = Annotated[int, Field(ge=0, le=1000)]
Point = Annotated[list[Coord], Field(min_length=2, max_length=2)]
Box = Annotated[list[Coord], Field(min_length=4, max_length=4, description="[ymin, xmin, ymax, xmax] in 0..1000")]
Vec3 = Annotated[list[float], Field(min_length=3, max_length=3)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ------------------------------------------------------------------------------ 2D canvas actions
class _Action(Strict):
    id: str = Field(max_length=40)
    at_ms: int = Field(0, ge=0, le=120_000, description="When this action starts, relative to the step start")
    color: Color = "blue"


class DrawArrow(_Action):
    type: Literal["draw_arrow"]
    start: Point
    end: Point
    label: str = Field("", max_length=80)


class CircleRegion(_Action):
    type: Literal["circle_region"]
    box: Box
    label: str = Field("", max_length=80)


class HighlightBox(_Action):
    type: Literal["highlight_box"]
    box: Box
    label: str = Field("", max_length=80)


class FreehandStroke(_Action):
    type: Literal["freehand_stroke"]
    points: list[Point] = Field(min_length=2, max_length=400)


class LatexEquation(_Action):
    type: Literal["latex_equation"]
    at: Point
    latex: str = Field(max_length=400)
    size: Literal["s", "m", "l", "xl"] = "l"


class FlowchartNode(_Action):
    type: Literal["flowchart_node"]
    at: Point
    text: str = Field(max_length=120)
    shape: Literal["rectangle", "ellipse", "diamond"] = "rectangle"
    connects_to: list[str] = Field(default_factory=list, max_length=6)


# A plain union, not a pydantic discriminated one: each member's Literal `type` still selects it, and instructor's
# streaming partials (every field optional) can't carry a discriminator. Also renders as anyOf, which Gemini accepts.
CanvasAction = Union[DrawArrow, CircleRegion, HighlightBox, FreehandStroke, LatexEquation, FlowchartNode]


# ------------------------------------------------------------------------------ 3D scenes
class Primitive3D(Strict):
    id: str = Field(max_length=40)
    shape: Literal["box", "sphere", "cylinder", "cone", "torus", "plane", "arrow", "line", "label"]
    position: Vec3 = [0, 0, 0]
    rotation: Vec3 = [0, 0, 0]
    scale: Vec3 = [1, 1, 1]
    color: str = Field("#4f8cff", pattern=r"^#[0-9a-fA-F]{6}$")
    emissive: float = Field(0, ge=0, le=4, description="Glow strength (bloom)")
    opacity: float = Field(1, ge=0.05, le=1)
    text: str = Field("", max_length=80, description="For label primitives, or a caption")
    points: list[Vec3] = Field(default_factory=list, max_length=64, description="For line/arrow primitives")
    parent: str = Field("", max_length=40)


class Animation3D(Strict):
    target: str = Field(max_length=40)
    property: Literal["position", "rotation", "scale", "opacity", "emissive"]
    to: list[float] = Field(min_length=1, max_length=3)
    at_ms: int = Field(0, ge=0, le=120_000)
    duration_ms: int = Field(800, ge=50, le=60_000)
    loop: bool = False


class Scene3D(Strict):
    primitives: list[Primitive3D] = Field(min_length=1, max_length=80)
    animations: list[Animation3D] = Field(default_factory=list, max_length=60)
    camera_position: Vec3 = [4, 3, 6]
    camera_target: Vec3 = [0, 0, 0]
    bloom: bool = True
    auto_rotate: bool = False


# ------------------------------------------------------------------------------ timelines
class TimelineStep(Strict):
    index: int = Field(ge=0, le=40)
    narration: str = Field(max_length=600, description="Spoken text for this step (plain sentences)")
    canvas_actions: list[CanvasAction] = Field(default_factory=list, max_length=30)
    scene3d: Scene3D | None = None
    duration_ms: int = Field(6000, ge=500, le=120_000)


class VisualTimeline(Strict):
    concept_title: str = Field(max_length=300)
    subject_domain: str = Field("", max_length=120)
    visual_type: VisualType
    steps: list[TimelineStep] = Field(min_length=1, max_length=14)


# ------------------------------------------------------------------------------ tutor plan (Claude)
class PlannedStep(Strict):
    narration: str = Field(max_length=600)
    visual_intent: str = Field(max_length=400, description="What to draw/show while this is spoken")


class TutorPlan(Strict):
    concept_title: str = Field(max_length=300)
    subject_domain: str = Field(max_length=120)
    visual_type: VisualType
    steps: list[PlannedStep] = Field(min_length=1, max_length=10)
    socratic_question: str = Field(max_length=400, description="One question that makes the learner think next")
    recalls_visual_id: str = Field("", description="Id of a previously shown visual to recall, if any, else empty")


# ------------------------------------------------------------------------------ screen vision
class ScreenTarget(Strict):
    label: str = Field(max_length=120)
    box: Box
    action: Literal["circle", "arrow", "highlight"] = "circle"
    note: str = Field("", max_length=300)


class ScreenLocate(Strict):
    summary: str = Field(max_length=600, description="What is on screen relevant to the question")
    targets: list[ScreenTarget] = Field(default_factory=list, max_length=8)


# ------------------------------------------------------------------------------ course builder
class TopicOutline(Strict):
    title: str = Field(max_length=200)
    depth: Literal["in_depth", "overview"] = Field(description="in_depth = the teacher explained it thoroughly in the lecture")
    summary: str = Field(max_length=600, description="What the lecture actually covered on this topic")


class ModuleOutline(Strict):
    title: str = Field(max_length=300)
    learning_phase: LearningPhase
    outcome: str = Field(max_length=600, description="What the learner can do after this module")
    project: str = Field(max_length=1000, description="A real-world project or production task, not a summary")
    deliverables: list[str] = Field(min_length=1, max_length=8)
    case_studies: list[str] = Field(default_factory=list, max_length=6)
    industry_tools: list[str] = Field(default_factory=list, max_length=12)
    concepts: list[str] = Field(min_length=1, max_length=15)
    visual_brief: str = Field(max_length=800, description="The key concept to visualize and how (2D/3D)")
    transcript_refs: list[str] = Field(default_factory=list, max_length=10, description="Short quotes/topics from the lecture this builds on")
    topics: list[TopicOutline] = Field(min_length=1, max_length=12, description="Teachable topics, in teaching order")


class CourseOutline(Strict):
    title: str = Field(max_length=300)
    subject_domain: str = Field(max_length=120)
    audience: str = Field(max_length=300)
    market_context: str = Field(max_length=1200, description="How this is used in industry today")
    capstone: str = Field(max_length=1200)
    modules: list[ModuleOutline] = Field(min_length=1, max_length=20)


class LessonSection(Strict):
    heading: str = Field(max_length=200)
    explanation: str = Field(max_length=6000, description="Full, in-depth explanation a learner can study from")
    worked_example: str = Field("", max_length=4000, description="A complete worked example, step by step")
    common_mistakes: list[str] = Field(default_factory=list, max_length=6)


class PracticeItem(Strict):
    question: str = Field(max_length=1000)
    answer: str = Field(max_length=3000, description="Full worked answer")


class TopicLesson(Strict):
    """In-depth, step-by-step material for one topic (not an overview)."""

    objectives: list[str] = Field(min_length=1, max_length=8)
    prerequisites: list[str] = Field(default_factory=list, max_length=8)
    sections: list[LessonSection] = Field(min_length=2, max_length=10)
    teaching_steps: list[str] = Field(min_length=3, max_length=15, description="How the teacher presents it, in order")
    practice: list[PracticeItem] = Field(min_length=2, max_length=10)
    visual_brief: str = Field(max_length=800, description="The one concept to draw (2D) or build (3D) and how")


class Ingredients(Strict):
    """Teacher's Workbench mix: what the generated course must include or respect."""

    audience: str = Field("", max_length=300)
    goals: list[str] = Field(default_factory=list, max_length=10)
    must_include: list[str] = Field(default_factory=list, max_length=20)
    avoid: list[str] = Field(default_factory=list, max_length=20)
    tools: list[str] = Field(default_factory=list, max_length=20)
    notes: str = Field("", max_length=4000)
    language: str = Field("English", max_length=40)
    prefer_3d: bool = False


# ------------------------------------------------------------------------------ WebSocket protocol
class ScreenInfo(Strict):
    """The captured display in DIPs."""

    width: float = Field(gt=0, le=20_000)
    height: float = Field(gt=0, le=20_000)
    scaleFactor: float = Field(1.0, ge=0.5, le=5)


class WsAsk(Strict):
    type: Literal["ask"]
    request_id: str = Field(max_length=64)
    text: str = Field(min_length=1, max_length=2000)
    course_id: uuid.UUID | None = None
    screenshot_webp_b64: str | None = Field(None, max_length=3_000_000)
    screen: ScreenInfo | None = None


class WsCancel(Strict):
    type: Literal["cancel"]
    request_id: str


class WsPing(Strict):
    type: Literal["ping"]


WsIn = Annotated[Union[WsAsk, WsCancel, WsPing], Field(discriminator="type")]
