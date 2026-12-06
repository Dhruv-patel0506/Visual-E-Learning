// The 3D overlay layer over the board. Three.js is loaded on first use. Drag to turn the scene.
import { useEffect, useRef } from "react";
import type { Overlay } from "../../shared/overlay.ts";
import type { OverlayScene } from "./overlay3d.ts";

export function Overlay3D({ overlay }: { overlay: Overlay | null }) {
  const canvas = useRef<HTMLCanvasElement>(null), scene = useRef<OverlayScene | null>(null), want = useRef(overlay);
  want.current = overlay;
  useEffect(() => {
    if (!overlay || scene.current) { scene.current?.show(overlay); return; }
    let gone = false;
    void import("./overlay3d.ts").then(({ OverlayScene }) => {
      if (gone || !canvas.current) return;
      try { scene.current = new OverlayScene(canvas.current); } catch { return; } // no WebGL: the 2D board still works
      const r = canvas.current.getBoundingClientRect(); scene.current.resize(r.width, r.height);
      scene.current.show(want.current);
    });
    return () => { gone = true; };
  }, [overlay]);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => scene.current?.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(canvas.current!);
    return () => { ro.disconnect(); scene.current?.destroy(); scene.current = null; };
  }, []);
  return (
    <>
      <canvas ref={canvas} className={`overlay3d ${overlay ? "" : "hidden"}`} aria-hidden="true"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) scene.current?.rotate(e.movementX, e.movementY); }} />
      {overlay && <p className="overlay-title" aria-live="polite">🧊 {overlay.title}{overlay.caption ? ` — ${overlay.caption}` : ""}</p>}
    </>
  );
}
