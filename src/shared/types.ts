export type { SceneT, PrimitiveT, CameraPoseT, LiveOverlayRequestT } from "./sceneSchema.js";
import type { z } from "zod";
import type { CameraPresets } from "./sceneSchema.js";
export type CameraPresetsT = z.infer<typeof CameraPresets>;
