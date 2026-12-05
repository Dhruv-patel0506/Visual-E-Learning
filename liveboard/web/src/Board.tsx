import { useEffect, useRef } from "react";
import { SceneRenderer } from "./renderer/SceneRenderer.ts";
import type { SceneState } from "../../shared/scene.ts";
import type { SceneEvent } from "./live.ts";

/** The shared board: an SVG driven by SceneRenderer. Fresh mounts load instantly; later changes animate. */
export function Board({ scene, event }: { scene: SceneState; event: SceneEvent }) {
  const svg = useRef<SVGSVGElement>(null);
  const r = useRef<SceneRenderer | null>(null);
  useEffect(() => { r.current = new SceneRenderer(svg.current!); return () => { r.current?.destroy(); r.current = null; }; }, []);
  useEffect(() => {
    if (!r.current) return;
    if (event.ops.length) r.current.sync(scene, event.ops); else r.current.load(scene);
  }, [scene, event]);
  return (
    <figure className="board">
      <svg ref={svg} viewBox="0 0 1000 600" role="img" preserveAspectRatio="xMidYMid meet" />
      <figcaption aria-live="polite">{scene.caption || (scene.objects.length ? scene.topic : "The board is empty — visuals appear as the lesson goes.")}</figcaption>
    </figure>
  );
}
