/* Generated from backend/app/schemas.py by scripts/gen-types.mjs. Do not edit by hand. */

export type Target = string;
export type Property = "position" | "rotation" | "scale" | "opacity" | "emissive";
/**
 * @minItems 1
 * @maxItems 3
 */
export type To = [number, ...number[]];
export type AtMs = number;
export type DurationMs = number;
export type Loop = boolean;
export type Id = string;
/**
 * When this action starts, relative to the step start
 */
export type AtMs1 = number;
export type Color = "ink" | "blue" | "red" | "green" | "orange" | "violet" | "yellow" | "white";
export type Type = "circle_region";
/**
 * [ymin, xmin, ymax, xmax] in 0..1000
 *
 * @minItems 4
 * @maxItems 4
 */
export type Box = [number, number, number, number, ...number[]];
export type Label = string;
export type Title = string;
export type SubjectDomain = string;
export type Audience = string;
/**
 * How this is used in industry today
 */
export type MarketContext = string;
export type Capstone = string;
/**
 * @minItems 1
 * @maxItems 20
 */
export type Modules = [ModuleOutline, ...ModuleOutline[]];
export type Title1 = string;
export type LearningPhase = "FOUNDATION" | "GUIDED_PRACTICE" | "MARKET_CAPSTONE";
/**
 * What the learner can do after this module
 */
export type Outcome = string;
/**
 * A real-world project or production task, not a summary
 */
export type Project = string;
/**
 * @minItems 1
 * @maxItems 8
 */
export type Deliverables = [string, ...string[]];
/**
 * @maxItems 6
 */
export type CaseStudies = string[];
/**
 * @maxItems 12
 */
export type IndustryTools = string[];
/**
 * @minItems 1
 * @maxItems 15
 */
export type Concepts = [string, ...string[]];
/**
 * The key concept to visualize and how (2D/3D)
 */
export type VisualBrief = string;
/**
 * Short quotes/topics from the lecture this builds on
 *
 * @maxItems 10
 */
export type TranscriptRefs = string[];
/**
 * Teachable topics, in teaching order
 *
 * @minItems 1
 * @maxItems 12
 */
export type Topics = [TopicOutline, ...TopicOutline[]];
export type Title2 = string;
/**
 * in_depth = the teacher explained it thoroughly in the lecture
 */
export type Depth = "in_depth" | "overview";
/**
 * What the lecture actually covered on this topic
 */
export type Summary = string;
export type Id1 = string;
/**
 * When this action starts, relative to the step start
 */
export type AtMs2 = number;
export type Color1 = "ink" | "blue" | "red" | "green" | "orange" | "violet" | "yellow" | "white";
export type Type1 = "draw_arrow";
/**
 * @minItems 2
 * @maxItems 2
 */
export type Start = [number, number, ...number[]];
/**
 * @minItems 2
 * @maxItems 2
 */
export type End = [number, number, ...number[]];
export type Label1 = string;
export type Id2 = string;
/**
 * When this action starts, relative to the step start
 */
export type AtMs3 = number;
export type Color2 = "ink" | "blue" | "red" | "green" | "orange" | "violet" | "yellow" | "white";
export type Type2 = "flowchart_node";
/**
 * @minItems 2
 * @maxItems 2
 */
export type At = [number, number, ...number[]];
export type Text = string;
export type Shape = "rectangle" | "ellipse" | "diamond";
/**
 * @maxItems 6
 */
export type ConnectsTo = string[];
export type Id3 = string;
/**
 * When this action starts, relative to the step start
 */
export type AtMs4 = number;
export type Color3 = "ink" | "blue" | "red" | "green" | "orange" | "violet" | "yellow" | "white";
export type Type3 = "freehand_stroke";
/**
 * @minItems 2
 * @maxItems 400
 */
export type Points = [[number, number, ...number[]], [number, number, ...number[]], ...[number, number, ...number[]][]];
export type Id4 = string;
/**
 * When this action starts, relative to the step start
 */
export type AtMs5 = number;
export type Color4 = "ink" | "blue" | "red" | "green" | "orange" | "violet" | "yellow" | "white";
export type Type4 = "highlight_box";
/**
 * [ymin, xmin, ymax, xmax] in 0..1000
 *
 * @minItems 4
 * @maxItems 4
 */
export type Box1 = [number, number, number, number, ...number[]];
export type Label2 = string;
export type Audience1 = string;
/**
 * @maxItems 10
 */
export type Goals = string[];
/**
 * @maxItems 20
 */
export type MustInclude = string[];
/**
 * @maxItems 20
 */
export type Avoid = string[];
/**
 * @maxItems 20
 */
export type Tools = string[];
export type Notes = string;
export type Language = string;
export type Prefer3D = boolean;
export type Id5 = string;
/**
 * When this action starts, relative to the step start
 */
export type AtMs6 = number;
export type Color5 = "ink" | "blue" | "red" | "green" | "orange" | "violet" | "yellow" | "white";
export type Type5 = "latex_equation";
/**
 * @minItems 2
 * @maxItems 2
 */
export type At1 = [number, number, ...number[]];
export type Latex = string;
export type Size = "s" | "m" | "l" | "xl";
export type Heading = string;
/**
 * Full, in-depth explanation a learner can study from
 */
export type Explanation = string;
/**
 * A complete worked example, step by step
 */
export type WorkedExample = string;
/**
 * @maxItems 6
 */
export type CommonMistakes = string[];
export type Narration = string;
/**
 * What to draw/show while this is spoken
 */
export type VisualIntent = string;
export type Question = string;
/**
 * Full worked answer
 */
export type Answer = string;
export type Id6 = string;
export type Shape1 = "box" | "sphere" | "cylinder" | "cone" | "torus" | "plane" | "arrow" | "line" | "label";
/**
 * @minItems 3
 * @maxItems 3
 */
export type Position = [number, number, number, ...number[]];
/**
 * @minItems 3
 * @maxItems 3
 */
export type Rotation = [number, number, number, ...number[]];
/**
 * @minItems 3
 * @maxItems 3
 */
export type Scale = [number, number, number, ...number[]];
export type Color6 = string;
/**
 * Glow strength (bloom)
 */
export type Emissive = number;
export type Opacity = number;
/**
 * For label primitives, or a caption
 */
export type Text1 = string;
/**
 * For line/arrow primitives
 *
 * @maxItems 64
 */
export type Points1 = [number, number, number, ...number[]][];
export type Parent = string;
/**
 * @minItems 1
 * @maxItems 80
 */
export type Primitives = [Primitive3D, ...Primitive3D[]];
/**
 * @maxItems 60
 */
export type Animations = Animation3D[];
/**
 * @minItems 3
 * @maxItems 3
 */
export type CameraPosition = [number, number, number, ...number[]];
/**
 * @minItems 3
 * @maxItems 3
 */
export type CameraTarget = [number, number, number, ...number[]];
export type Bloom = boolean;
export type AutoRotate = boolean;
export type Width = number;
export type Height = number;
export type Scalefactor = number;
/**
 * What is on screen relevant to the question
 */
export type Summary1 = string;
export type Label3 = string;
/**
 * [ymin, xmin, ymax, xmax] in 0..1000
 *
 * @minItems 4
 * @maxItems 4
 */
export type Box2 = [number, number, number, number, ...number[]];
export type Action = "circle" | "arrow" | "highlight";
export type Note = string;
/**
 * @maxItems 8
 */
export type Targets = ScreenTarget[];
export type Index = number;
/**
 * Spoken text for this step (plain sentences)
 */
export type Narration1 = string;
/**
 * @maxItems 30
 */
export type CanvasActions = (
  DrawArrow | CircleRegion | HighlightBox | FreehandStroke | LatexEquation | FlowchartNode
)[];
export type DurationMs1 = number;
/**
 * @minItems 1
 * @maxItems 8
 */
export type Objectives = [string, ...string[]];
/**
 * @maxItems 8
 */
export type Prerequisites = string[];
/**
 * @minItems 2
 * @maxItems 10
 */
export type Sections = [LessonSection, LessonSection, ...LessonSection[]];
/**
 * How the teacher presents it, in order
 *
 * @minItems 3
 * @maxItems 15
 */
export type TeachingSteps = [string, string, string, ...string[]];
/**
 * @minItems 2
 * @maxItems 10
 */
export type Practice = [PracticeItem, PracticeItem, ...PracticeItem[]];
/**
 * The one concept to draw (2D) or build (3D) and how
 */
export type VisualBrief1 = string;
export type ConceptTitle = string;
export type SubjectDomain1 = string;
export type VisualType = "2D_CANVAS" | "3D_SCENE" | "HYBRID";
/**
 * @minItems 1
 * @maxItems 10
 */
export type Steps = [PlannedStep, ...PlannedStep[]];
/**
 * One question that makes the learner think next
 */
export type SocraticQuestion = string;
/**
 * Id of a previously shown visual to recall, if any, else empty
 */
export type RecallsVisualId = string;
export type ConceptTitle1 = string;
export type SubjectDomain2 = string;
export type VisualType1 = "2D_CANVAS" | "3D_SCENE" | "HYBRID";
/**
 * @minItems 1
 * @maxItems 14
 */
export type Steps1 = [TimelineStep, ...TimelineStep[]];
export type Type6 = "ask";
export type RequestId = string;
export type Text2 = string;
export type CourseId = string | null;
export type ScreenshotWebpB64 = string | null;
export type Type7 = "cancel";
export type RequestId1 = string;
export type Type8 = "ping";

export interface TutorContracts {
  Animation3D?: Animation3D;
  CircleRegion?: CircleRegion;
  CourseOutline?: CourseOutline;
  DrawArrow?: DrawArrow;
  FlowchartNode?: FlowchartNode;
  FreehandStroke?: FreehandStroke;
  HighlightBox?: HighlightBox;
  Ingredients?: Ingredients;
  LatexEquation?: LatexEquation;
  LessonSection?: LessonSection;
  ModuleOutline?: ModuleOutline;
  PlannedStep?: PlannedStep;
  PracticeItem?: PracticeItem;
  Primitive3D?: Primitive3D;
  Scene3D?: Scene3D;
  ScreenInfo?: ScreenInfo;
  ScreenLocate?: ScreenLocate;
  ScreenTarget?: ScreenTarget;
  TimelineStep?: TimelineStep;
  TopicLesson?: TopicLesson;
  TopicOutline?: TopicOutline;
  TutorPlan?: TutorPlan;
  VisualTimeline?: VisualTimeline;
  WsAsk?: WsAsk;
  WsCancel?: WsCancel;
  WsPing?: WsPing;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "Animation3D".
 */
export interface Animation3D {
  target: Target;
  property: Property;
  to: To;
  at_ms?: AtMs;
  duration_ms?: DurationMs;
  loop?: Loop;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "CircleRegion".
 */
export interface CircleRegion {
  id: Id;
  at_ms?: AtMs1;
  color?: Color;
  type: Type;
  box: Box;
  label?: Label;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "CourseOutline".
 */
export interface CourseOutline {
  title: Title;
  subject_domain: SubjectDomain;
  audience: Audience;
  market_context: MarketContext;
  capstone: Capstone;
  modules: Modules;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "ModuleOutline".
 */
export interface ModuleOutline {
  title: Title1;
  learning_phase: LearningPhase;
  outcome: Outcome;
  project: Project;
  deliverables: Deliverables;
  case_studies?: CaseStudies;
  industry_tools?: IndustryTools;
  concepts: Concepts;
  visual_brief: VisualBrief;
  transcript_refs?: TranscriptRefs;
  topics: Topics;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "TopicOutline".
 */
export interface TopicOutline {
  title: Title2;
  depth: Depth;
  summary: Summary;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "DrawArrow".
 */
export interface DrawArrow {
  id: Id1;
  at_ms?: AtMs2;
  color?: Color1;
  type: Type1;
  start: Start;
  end: End;
  label?: Label1;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "FlowchartNode".
 */
export interface FlowchartNode {
  id: Id2;
  at_ms?: AtMs3;
  color?: Color2;
  type: Type2;
  at: At;
  text: Text;
  shape?: Shape;
  connects_to?: ConnectsTo;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "FreehandStroke".
 */
export interface FreehandStroke {
  id: Id3;
  at_ms?: AtMs4;
  color?: Color3;
  type: Type3;
  points: Points;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "HighlightBox".
 */
export interface HighlightBox {
  id: Id4;
  at_ms?: AtMs5;
  color?: Color4;
  type: Type4;
  box: Box1;
  label?: Label2;
}
/**
 * Teacher's Workbench mix: what the generated course must include or respect.
 *
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "Ingredients".
 */
export interface Ingredients {
  audience?: Audience1;
  goals?: Goals;
  must_include?: MustInclude;
  avoid?: Avoid;
  tools?: Tools;
  notes?: Notes;
  language?: Language;
  prefer_3d?: Prefer3D;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "LatexEquation".
 */
export interface LatexEquation {
  id: Id5;
  at_ms?: AtMs6;
  color?: Color5;
  type: Type5;
  at: At1;
  latex: Latex;
  size?: Size;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "LessonSection".
 */
export interface LessonSection {
  heading: Heading;
  explanation: Explanation;
  worked_example?: WorkedExample;
  common_mistakes?: CommonMistakes;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "PlannedStep".
 */
export interface PlannedStep {
  narration: Narration;
  visual_intent: VisualIntent;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "PracticeItem".
 */
export interface PracticeItem {
  question: Question;
  answer: Answer;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "Primitive3D".
 */
export interface Primitive3D {
  id: Id6;
  shape: Shape1;
  position?: Position;
  rotation?: Rotation;
  scale?: Scale;
  color?: Color6;
  emissive?: Emissive;
  opacity?: Opacity;
  text?: Text1;
  points?: Points1;
  parent?: Parent;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "Scene3D".
 */
export interface Scene3D {
  primitives: Primitives;
  animations?: Animations;
  camera_position?: CameraPosition;
  camera_target?: CameraTarget;
  bloom?: Bloom;
  auto_rotate?: AutoRotate;
}
/**
 * The captured display in DIPs.
 *
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "ScreenInfo".
 */
export interface ScreenInfo {
  width: Width;
  height: Height;
  scaleFactor?: Scalefactor;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "ScreenLocate".
 */
export interface ScreenLocate {
  summary: Summary1;
  targets?: Targets;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "ScreenTarget".
 */
export interface ScreenTarget {
  label: Label3;
  box: Box2;
  action?: Action;
  note?: Note;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "TimelineStep".
 */
export interface TimelineStep {
  index: Index;
  narration: Narration1;
  canvas_actions?: CanvasActions;
  scene3d?: Scene3D | null;
  duration_ms?: DurationMs1;
}
/**
 * In-depth, step-by-step material for one topic (not an overview).
 *
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "TopicLesson".
 */
export interface TopicLesson {
  objectives: Objectives;
  prerequisites?: Prerequisites;
  sections: Sections;
  teaching_steps: TeachingSteps;
  practice: Practice;
  visual_brief: VisualBrief1;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "TutorPlan".
 */
export interface TutorPlan {
  concept_title: ConceptTitle;
  subject_domain: SubjectDomain1;
  visual_type: VisualType;
  steps: Steps;
  socratic_question: SocraticQuestion;
  recalls_visual_id?: RecallsVisualId;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "VisualTimeline".
 */
export interface VisualTimeline {
  concept_title: ConceptTitle1;
  subject_domain?: SubjectDomain2;
  visual_type: VisualType1;
  steps: Steps1;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "WsAsk".
 */
export interface WsAsk {
  type: Type6;
  request_id: RequestId;
  text: Text2;
  course_id?: CourseId;
  screenshot_webp_b64?: ScreenshotWebpB64;
  screen?: ScreenInfo | null;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "WsCancel".
 */
export interface WsCancel {
  type: Type7;
  request_id: RequestId1;
}
/**
 * This interface was referenced by `TutorContracts`'s JSON-Schema
 * via the `definition` "WsPing".
 */
export interface WsPing {
  type: Type8;
}
