// The 3D engine on screen: the model follows the narration step; the viewer can turn (drag), zoom (wheel / pinch),
// pan (right-drag), pause the motion, see inside (x-ray), pull it apart (explode), and click a part to learn what it
// does or ask about it. Three.js and the engine load on first use.
import { useEffect, useRef, useState } from "react";
import type { Model3D, Part3D } from "../../shared/model3d.ts";
import type { Engine3D } from "./engine3d.ts";
import { download } from "./saveBoard.ts";

/** overlay: see-through, drawn over a shared screen (LiveBoard Buddy). */
export function Model3DView({ model, step, onAsk, overlay = false }: { model: Model3D; step: number; onAsk?(q: string): void; overlay?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), tags = useRef<HTMLDivElement>(null), eng = useRef<Engine3D | null>(null);
  const [ready, setReady] = useState(false), [failed, setFailed] = useState(false), [picked, setPicked] = useState<Part3D | null>(null);
  const [playing, setPlaying] = useState(true), [xray, setXray] = useState(false), [explode, setExplode] = useState(0), [labels, setLabels] = useState<"auto" | "all" | "off">("auto");

  useEffect(() => {
    let gone = false;
    void import("./engine3d.ts").then(({ Engine3D }) => {
      if (gone || !canvas.current || !tags.current) return;
      try { eng.current = new Engine3D(canvas.current, tags.current, { overlay }); } catch { setFailed(true); return; } // no WebGL
      eng.current.onSelect = setPicked; setPlaying(eng.current.isPlaying); setReady(true);
    });
    return () => { gone = true; eng.current?.destroy(); eng.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) { eng.current!.load(model); setPicked(null); eng.current!.setStep(step, true); } }, [ready, model]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) eng.current!.setStep(step); }, [ready, step]);
  useEffect(() => { if (!ready) return; Object.assign(eng.current!.view, { xrayAll: xray, explode, labels }); eng.current!.refresh(); }, [ready, xray, explode, labels]);

  if (failed) return <p className="muted small">3D needs WebGL, which this device or browser has turned off. The drawing above still works.</p>;
  return (
    <div className={overlay ? "model3d overlay" : "model3d"}>
      <div className="model3d-stage">
        <canvas ref={canvas} aria-label={`3D model: ${model.title}. Drag to turn, scroll to zoom.`} />
        <div ref={tags} className="tags3d" aria-hidden="true" />
        <p className="model3d-title">🧊 {model.title}</p>
        {!ready && <p className="model3d-wait">Loading the 3D engine…</p>}
      </div>
      <div className="row small model3d-bar">
        <button onClick={() => { eng.current?.setPlaying(!playing); setPlaying(!playing); }}>{playing ? "⏸ Motion" : "▶ Motion"}</button>
        <label><input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} /> X-ray</label>
        <label>Explode <input type="range" min={0} max={1} step={0.05} value={explode} onChange={(e) => setExplode(Number(e.target.value))} aria-label="Explode" /></label>
        <select value={labels} onChange={(e) => setLabels(e.target.value as typeof labels)} aria-label="Labels">
          <option value="auto">Labels: narrated</option><option value="all">Labels: all</option><option value="off">Labels: off</option></select>
        <button onClick={() => eng.current?.resetView()}>⟲ View</button>
        <button title="Save this view as a 3840×2160 (4K) PNG" onClick={() => void eng.current?.snapshot().then((b) => b && download(b, `${model.title.replace(/[^\w-]+/g, "-").toLowerCase()}-4k.png`))}>📷 4K</button>
        <span className="muted">Drag to turn · scroll to zoom · click a part</span>
      </div>
      {picked && <div className="small notice part-info"><strong>{picked.label ?? picked.id}</strong>{picked.info ? `: ${picked.info}` : ""}
        {onAsk && <button onClick={() => onAsk(`Explain the ${picked.label ?? picked.id} in more depth: what it does, how it works inside, and why it is built this way.`)}>Ask about this part</button>}</div>}
    </div>
  );
}
