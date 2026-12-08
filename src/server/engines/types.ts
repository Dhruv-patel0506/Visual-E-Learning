import type { LiveOverlayRequestT, SceneT } from "../../shared/types.js";

/** Any API-key-backed engine that turns a request into a Scene. Output is ALWAYS re-validated by parseScene. */
export interface SceneCompiler {
  /** Stable id used in SCENE_ENGINES, e.g. "sol", "claude", "http". */
  id: string;
  /** Human label shown in the UI, e.g. "GPT Sol · gpt-5.6-sol". */
  name: string;
  compile(req: LiveOverlayRequestT, signal: AbortSignal): Promise<SceneT>;
}
