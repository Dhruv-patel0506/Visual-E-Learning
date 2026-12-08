import { parseScene } from "../../shared/sceneSchema.js";
import type { SceneCompiler } from "./types.js";

/**
 * Adapter for any external fast scene engine (another model provider, a fine-tuned model,
 * an internal service). Contract: POST the LiveOverlayRequest JSON, receive { scene } or a
 * bare Scene. The response is validated with the same zod schema, so a provider can never
 * push anything the engine can't safely render.
 *   SCENE_ENGINE_URL=https://your-engine/compile  SCENE_ENGINE_TOKEN=...
 */
export function httpCompiler(url: string, token?: string): SceneCompiler {
  return {
    id: "http",
    name: new URL(url).host,
    async compile(req, signal) {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(req),
        signal,
      });
      if (!r.ok) throw new Error(`scene engine ${r.status}`);
      const j = (await r.json()) as { scene?: unknown };
      return parseScene(j.scene ?? j);
    },
  };
}
