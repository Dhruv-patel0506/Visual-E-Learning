// Draggable/resizable 3D panel. Renders the declarative Scene3D from the backend with physically based materials,
// soft shadows and bloom on emissive parts; animations play on the same narration clock as the 2D overlay.
// No remote assets (fonts/HDRs) are loaded, so it works offline and under a strict CSP.
import { Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { Vector3, type Group, type Mesh, type MeshStandardMaterial, type Object3D } from "three";
import type { Animation3D, Primitive3D, Scene3D } from "../types/visualSchema";

type V3 = [number, number, number];

/** Text labels are plain DOM over the canvas (owned by React, so they mount/unmount cleanly), moved every frame to
 * the screen position of their 3D anchor: the primitive's object plus a local offset. */
type Labels = Map<string, { obj?: Object3D; local: V3; el?: HTMLDivElement | null }>;
const tmp = new Vector3();

function anchor(labels: Labels, id: string, obj: Object3D | null, local: V3) {
  const r = labels.get(id) ?? { local };
  r.obj = obj ?? undefined;
  r.local = local;
  labels.set(id, r);
}

function LabelProjector({ labels }: { labels: Labels }) {
  const { camera, size } = useThree();
  useFrame(() => {
    for (const { obj, local, el } of labels.values()) {
      if (!el) continue;
      if (!obj) { el.style.display = "none"; continue; }
      obj.localToWorld(tmp.set(...local)).project(camera);
      const visible = tmp.z < 1 && Math.abs(tmp.x) <= 1.1 && Math.abs(tmp.y) <= 1.1;
      el.style.display = visible ? "" : "none";
      el.style.transform = `translate(-50%, -50%) translate(${((tmp.x + 1) / 2) * size.width}px, ${((1 - tmp.y) / 2) * size.height}px)`;
    }
  });
  return null;
}

function animatedValue(base: number[], anims: Animation3D[], prop: Animation3D["property"], t: number): number[] {
  let v = [...base];
  for (const a of anims) {
    if (a.property !== prop) continue;
    const start = a.at_ms ?? 0, dur = a.duration_ms ?? 800;
    let k = (t - start) / dur;
    if (k <= 0) continue;
    if (a.loop) k = 1 - Math.abs(((k % 2) + 2) % 2 - 1); // ping-pong
    k = Math.min(1, k);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // ease-in-out
    v = v.map((b, i) => b + ((a.to[i] ?? a.to[0]) - b) * e);
  }
  return v;
}

function Geometry({ shape }: { shape: Primitive3D["shape"] }) {
  switch (shape) {
    case "sphere": return <sphereGeometry args={[0.5, 48, 32]} />;
    case "cylinder": return <cylinderGeometry args={[0.5, 0.5, 1, 40]} />;
    case "cone": return <coneGeometry args={[0.5, 1, 40]} />;
    case "torus": return <torusGeometry args={[0.5, 0.16, 24, 64]} />;
    case "plane": return <planeGeometry args={[1, 1]} />;
    default: return <boxGeometry args={[1, 1, 1]} />;
  }
}

function Prim({ p, anims, clock, labels }: { p: Primitive3D; anims: Animation3D[]; clock: { current: number }; labels: Labels }) {
  const mesh = useRef<Mesh>(null);
  const group = useRef<Group>(null);
  const pts = (p.points?.length ? p.points : [[0, 0, 0], [1, 0, 0]]) as V3[];
  const [la, lb] = [pts[pts.length - 2], pts[pts.length - 1]];
  const ldir = [lb[0] - la[0], lb[1] - la[1], lb[2] - la[2]], llen = Math.hypot(...ldir) || 1;
  const local: V3 = p.shape === "label" ? [0, 0, 0] : p.shape === "line" || p.shape === "arrow"
    ? [la[0] + ldir[0] / (2 * llen), la[1] + ldir[1] / (2 * llen) + 0.2, la[2]] : [0, 0.85, 0];
  useEffect(() => {
    if (!p.text) return;
    anchor(labels, p.id, mesh.current ?? group.current, local);
    return () => anchor(labels, p.id, null, local);
  }); // every render: the anchor object can change with the shape
  const mine = useMemo(() => anims.filter((a) => a.target === p.id), [anims, p.id]);
  useFrame(() => {
    const t = clock.current, obj = mesh.current ?? group.current;
    if (!obj) return;
    obj.position.set(...(animatedValue(p.position ?? [0, 0, 0], mine, "position", t) as V3));
    obj.rotation.set(...(animatedValue(p.rotation ?? [0, 0, 0], mine, "rotation", t) as V3));
    obj.scale.set(...(animatedValue(p.scale ?? [1, 1, 1], mine, "scale", t) as V3));
    const mat = mesh.current?.material as MeshStandardMaterial | undefined;
    if (mat) {
      mat.opacity = animatedValue([p.opacity ?? 1], mine, "opacity", t)[0];
      mat.emissiveIntensity = animatedValue([p.emissive ?? 0], mine, "emissive", t)[0];
    }
  });
  const color = p.color ?? "#4f8cff";
  if (p.shape === "label") {
    return <group ref={group} />;
  }
  if (p.shape === "line" || p.shape === "arrow") {
    const b = lb, dir = ldir;
    return <group ref={group}>
      <Line points={pts} color={color} lineWidth={2.5} transparent opacity={p.opacity ?? 1} />
      {p.shape === "arrow" && <mesh position={b} rotation={[Math.atan2(Math.hypot(dir[0], dir[2]), dir[1]), Math.atan2(dir[0], dir[2]), 0]}
        scale={[0.12, 0.25, 0.12]}><coneGeometry args={[1, 1, 24]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={p.emissive ?? 0.6} /></mesh>}
    </group>;
  }
  return <mesh ref={mesh} castShadow receiveShadow>
    <Geometry shape={p.shape} />
    <meshStandardMaterial color={color} emissive={color} emissiveIntensity={p.emissive ?? 0} metalness={0.25} roughness={0.35}
      transparent opacity={p.opacity ?? 1} />
  </mesh>;
}

function Scene({ scene, elapsed, labels }: { scene: Scene3D; elapsed: number; labels: Labels }) {
  const clock = useRef(elapsed);
  clock.current = elapsed;
  const roots = scene.primitives.filter((p) => !p.parent);
  const children = (id: string) => scene.primitives.filter((p) => p.parent === id);
  const render = (p: Primitive3D): ReactNode => (
    <group key={p.id}><Prim p={p} anims={scene.animations ?? []} clock={clock} labels={labels} />{children(p.id).map(render)}</group>);
  return <>
    <LabelProjector labels={labels} />
    <ambientLight intensity={0.35} />
    <directionalLight position={[5, 8, 5]} intensity={1.6} castShadow shadow-mapSize={[1024, 1024]} />
    <pointLight position={[-4, 3, -3]} intensity={18} color="#7aa7ff" />
    {roots.map(render)}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.2, 0]} receiveShadow>
      <circleGeometry args={[6, 64]} /><shadowMaterial opacity={0.25} />
    </mesh>
    <OrbitControls target={scene.camera_target as V3} autoRotate={scene.auto_rotate} autoRotateSpeed={0.8} enableDamping />
    {scene.bloom !== false && <EffectComposer><Bloom luminanceThreshold={0.55} intensity={1.15} mipmapBlur /></EffectComposer>}
  </>;
}

interface Props {
  scene: Scene3D | null;
  elapsed: number;
  title: string;
  onClose?: () => void;
  docked?: boolean; // website: fills its panel; desktop overlay: a window you can drag and resize
}

export default function Floating3DViewer({ scene, elapsed, title, onClose, docked }: Props) {
  const [box, setBox] = useState({ x: window.innerWidth - 620, y: 90, w: 560, h: 420 });
  const drag = useRef<{ kind: "move" | "resize"; sx: number; sy: number; b: typeof box } | null>(null);
  const labels = useRef<Labels>(new Map());
  if (!scene) return null;
  const start = (kind: "move" | "resize") => (e: RPointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { kind, sx: e.clientX, sy: e.clientY, b: box };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    setBox(d.kind === "move" ? { ...d.b, x: d.b.x + dx, y: d.b.y + dy }
      : { ...d.b, w: Math.max(320, d.b.w + dx), h: Math.max(240, d.b.h + dy) });
  };
  return (
    <div className={docked ? "viewer3d docked" : "viewer3d panel"}
      style={docked ? undefined : { left: box.x, top: box.y, width: box.w, height: box.h }}
      onPointerMove={docked ? undefined : move} onPointerUp={() => { drag.current = null; }}>
      {!docked && <div className="viewer3d-head" onPointerDown={start("move")}>
        <span>◆ {title || "3D view"}</span>
        {onClose && <button className="icon" onClick={onClose} aria-label="Close 3D view">✕</button>}
      </div>}
      <Canvas shadows dpr={[1, 2]} gl={{ alpha: true, antialias: true }}
        camera={{ position: scene.camera_position as V3, fov: 45 }} style={{ background: "transparent" }}>
        <Scene scene={scene} elapsed={elapsed} labels={labels.current} />
      </Canvas>
      <div className="labels3d" aria-hidden="true">
        {scene.primitives.filter((p) => p.text).map((p) => (
          <div key={p.id} className="label3d" style={{ display: "none" }}
            ref={(el) => { const r = labels.current.get(p.id) ?? { local: [0, 0, 0] as V3 }; r.el = el; labels.current.set(p.id, r); }}>
            {p.text}
          </div>
        ))}
      </div>
      {!docked && <div className="resize" onPointerDown={start("resize")} aria-label="Resize" />}
    </div>
  );
}
