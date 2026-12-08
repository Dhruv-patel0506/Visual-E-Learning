/**
 * Scene Graph DSL — the ONLY thing an LLM is allowed to send to the render engine.
 *
 * Why a declarative DSL instead of "LLM writes Three.js/R3F code":
 *  - iOS App Store rule 2.5.2 forbids downloading + executing new code in a shipped app.
 *    JSON data interpreted by our own engine is allowed; eval()'d JSX is not.
 *  - Deterministic performance: the engine owns draw calls, instancing, DPR and particle caps,
 *    so a model can never ship a scene that melts a mid-range Android GPU.
 *  - Speed: a ~1-2 KB JSON scene streams far faster than 300 lines of code, and needs no bundling.
 *  - Safety: no arbitrary code, no remote textures/GLTF, every field is validated by zod.
 */
import { z } from "zod";

// Plain arrays (not tuples): structured-output JSON Schema support for prefixItems is not
// guaranteed across providers. The engine normalizes with v3().
const Vec3 = z.array(z.number()).describe("[x, y, z]");
export type Vec3T = number[];
export const v3 = (a: number[] | undefined): [number, number, number] => [a?.[0] ?? 0, a?.[1] ?? 0, a?.[2] ?? 0];
const Color = z.string().describe("CSS hex color like #4cc9f0");

export const CameraPose = z.object({
  position: Vec3,
  target: Vec3,
});

export const CameraPresets = z.object({
  desktop_16_9: CameraPose,
  mobile_9_16: CameraPose,
});

/* ---------------- Engine primitives (closed set; GPU-instanced in the engine) ---------------- */

const Base = {
  id: z.string().describe("Unique node id; pins/focus/animations reference it"),
  position: Vec3.describe("World position of the primitive's center"),
  color: Color.optional(),
  label: z.string().optional().describe("Short caption rendered as a GPU sprite under the node (<= 5 words)"),
};

export const TensorBlock = z.object({
  ...Base,
  type: z.literal("TensorBlock"),
  shape: z
    .array(z.number().int())
    .describe("1 to 3 dims, e.g. [3] vector, [3,4] matrix, [2,3,4] tensor. Engine caps total cells at 512"),
  values: z.array(z.number()).optional().describe("Optional flattened row-major values, shown on cells when small"),
  highlight: z.array(z.array(z.number().int())).optional().describe("Cell indices to glow, e.g. [[0,1],[2,3]]"),
  ghost: z.boolean().optional().describe("Render translucent — used for broadcast/virtual copies"),
});

export const LayerStack = z.object({
  ...Base,
  type: z.literal("LayerStack"),
  layers: z.array(z.string()).describe("Layer names bottom→top, e.g. ['Physical','Network','Transport']"),
  orientation: z.enum(["vertical", "horizontal"]).optional(),
});

export const FlowSpline = z.object({
  ...Base,
  type: z.literal("FlowSpline"),
  points: z.array(Vec3).describe("2-12 control points (absolute world coords) of the curve"),
  particles: z.number().int().optional().describe("Requested particle count; engine caps by device tier"),
  speed: z.number().optional(),
});

export const SurfaceMesh = z.object({
  ...Base,
  type: z.literal("SurfaceMesh"),
  fn: z
    .enum(["bowl", "saddle", "plane", "ripple", "two_valleys"])
    .describe("Built-in safe surface functions — no user expressions are evaluated"),
  size: z.number().optional().describe("Half-extent in world units, default 3"),
  height: z.number().optional().describe("Vertical scale, default 1"),
  descent_path: z.boolean().optional().describe("Animate a ball rolling down the gradient"),
  start: z.array(z.number()).optional().describe("x,z start of descent ball"),
  learning_rate: z.number().optional(),
});

export const ColorVolume = z.object({
  ...Base,
  type: z.literal("ColorVolume"),
  mode: z.enum(["rgb_cube", "hsl_cylinder"]),
  marker_hex: z.array(Color).optional().describe("Colors to mark inside the volume"),
});

export const CodeDiffSlate = z.object({
  ...Base,
  type: z.literal("CodeDiffSlate"),
  title: z.string(),
  code: z.string().describe("<= 14 short lines; rendered as a GPU texture, not DOM"),
  highlight_lines: z.array(z.number().int()).optional().describe("1-based line numbers to glow"),
});

export const VectorArrow = z.object({
  ...Base,
  type: z.literal("VectorArrow"),
  to: Vec3.describe("Absolute world end point; position is the tail"),
});

export const Axes = z.object({
  ...Base,
  type: z.literal("Axes"),
  size: z.number().optional(),
  axis_labels: z.array(z.string()).optional(),
});

export const Primitive = z.discriminatedUnion("type", [
  TensorBlock,
  LayerStack,
  FlowSpline,
  SurfaceMesh,
  ColorVolume,
  CodeDiffSlate,
  VectorArrow,
  Axes,
]);

export const SpritePin = z.object({
  target: z.string().describe("Primitive id the pin attaches to"),
  text: z.string().describe("<= 6 words; rendered as GPU sprite label (no DOM)"),
});

export const StepAnimation = z.object({
  target: z.string(),
  action: z.enum(["reveal", "hide", "pulse", "flow", "highlight", "dim", "descend"]),
});

export const SceneStep = z.object({
  label: z.string().describe("Step title shown in the step bar"),
  caption: z.string().describe("One sentence the teacher/TTS says for this step"),
  focus: z.array(z.string()).optional().describe("Primitive ids to keep bright; others dim"),
  pins: z.array(SpritePin).describe("Max 5 visible pins per step"),
  animate: z.array(StepAnimation).optional(),
  camera: CameraPresets.optional().describe("Optional per-step camera move"),
});

export const Scene = z.object({
  version: z.literal(1),
  title: z.string(),
  art_direction_seed: z.string().optional(),
  primitives: z.array(Primitive).describe("Max 12 primitives"),
  steps: z.array(SceneStep).describe("1 to 4 steps; teacher/student taps Next/Prev"),
  camera: CameraPresets,
});

export type SceneT = z.infer<typeof Scene>;
export type PrimitiveT = z.infer<typeof Primitive>;
export type CameraPoseT = z.infer<typeof CameraPose>;

/* ---------------- Live trigger packet (Way 2: hotkey / button / voice) ---------------- */

export const LiveOverlayRequest = z.object({
  course_id: z.string(),
  beat_id: z.string().describe("Lesson id + segment index, e.g. numpy-creating-arrays#3"),
  t: z.number(),
  teacher_context_summary: z.string(),
  transcript_window: z.string().describe("Last ~30s of narration/teacher speech"),
  visible_code: z.string().optional(),
  request: z.string().describe("What the teacher/student asked to see, may be empty for 'explain this'"),
  viewport_aspect: z.enum(["16:9", "9:16"]),
  device_tier: z.enum(["mobile_low", "mobile_high", "desktop"]),
  frame_jpeg_base64: z.string().optional().describe("Optional low-res screenshot of the lecture layer"),
});
export type LiveOverlayRequestT = z.infer<typeof LiveOverlayRequest>;

/** Hard engine limits applied after validation, whatever the model sent. */
export const LIMITS = { primitives: 12, steps: 4, pinsPerStep: 5, pinWords: 6, tensorCells: 512 };

export function clampScene(s: SceneT): SceneT {
  const words = (t: string, n: number) => t.split(/\s+/).slice(0, n).join(" ");
  const ids = new Set(s.primitives.slice(0, LIMITS.primitives).map((p) => p.id));
  return {
    ...s,
    primitives: s.primitives.slice(0, LIMITS.primitives),
    steps: s.steps.slice(0, LIMITS.steps).map((st) => ({
      ...st,
      pins: st.pins
        .filter((p) => ids.has(p.target))
        .slice(0, LIMITS.pinsPerStep)
        .map((p) => ({ ...p, text: words(p.text, LIMITS.pinWords) })),
      focus: st.focus?.filter((f) => ids.has(f)),
      animate: st.animate?.filter((a) => ids.has(a.target)),
    })),
  };
}

/** Validate untrusted JSON (from any model/provider) into a safe, clamped scene. */
export function parseScene(raw: unknown): SceneT {
  return clampScene(Scene.parse(raw));
}
