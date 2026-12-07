import { useLive } from "../live.ts";
import { Board } from "../Board.tsx";
import { StudentQuiz } from "../Quiz.tsx";
import { SqlLab } from "../SqlLab.tsx";
import { Overlay3D } from "../Overlay3D.tsx";
import { InkLayer } from "../InkLayer.tsx";
import { saveBoard } from "../saveBoard.ts";
import { SketchStage, LessonCard } from "../Sketch.tsx";
import { Model3DView } from "../Model3DView.tsx";

export function Student({ id }: { id: string }) {
  const live = useLive(id, "student");
  if (live.error) return <main className="center"><p className="error">{live.error}</p><a href="/">Home</a></main>;
  return (
    <main className="student">
      <header className="bar">
        <strong>{live.info?.subject || "Live lesson"}</strong>
        <span className={`chip ${live.conn}`}>{live.info?.status === "ended" ? "lesson ended" : live.conn}</span>
        {live.info?.status !== "ended" && <a className="button small" href={`/buddy/${id}`} target="_blank" rel="noopener">🖥 Help on my screen</a>}
      </header>
      {live.explain && <div className="player explain-stage">
        <LessonCard scene={live.explain.scene} step={live.explain.step} where={live.explain.scene.title} />
        <div className={`visual views ${live.model3d ? "both" : "2d"}`}>
          <SketchStage scene={live.explain.scene} step={live.explain.step} show3d={!live.model3d} caption={false} />
          {live.model3d && <Model3DView model={live.model3d} step={live.explain.step} />}
        </div>
      </div>}
      <Board scene={live.scene} event={live.event}>
        <Overlay3D overlay={live.overlay} />
        <InkLayer strokes={live.ink} />
      </Board>
      <p className="row small"><button onClick={() => void saveBoard({ subject: live.info?.subject ?? "", scene: live.scene, ink: live.ink, overlay: live.overlay,
        overlayCanvas: document.querySelector<HTMLCanvasElement>(".student canvas.overlay3d") })}>💾 Save the board to this device</button>
        {live.overlay && <span className="muted">Drag the 3D scene to turn it.</span>}</p>
      {live.poll && <StudentQuiz poll={live.poll} reveal={live.reveal} onVote={(i) => live.vote(live.poll!.id, i)} />}
      {live.lab && live.info?.status === "live" && <SqlLab key={live.lab.id} id={live.lab.id} starter={live.lab.starter} session={id} />}
      {live.scene.a11y && <p className="sr-only" aria-live="polite">{live.scene.a11y}</p>}
      {live.info?.status === "ended" && <p className="muted">The lesson has ended. This is the final board.</p>}
    </main>
  );
}
