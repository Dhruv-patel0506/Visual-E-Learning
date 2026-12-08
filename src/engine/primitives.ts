import * as THREE from "three";
import type { PrimitiveT } from "../shared/types";
import { v3 } from "../shared/sceneSchema";
import type { QualityProfile } from "./deviceTier";
import { makeCellText, makeLabel } from "./labels";

export interface EngineNode {
  id: string;
  group: THREE.Group;
  /** Local-space point where pins attach (top of the object). */
  anchor: THREE.Vector3;
  materials: { m: THREE.Material & { opacity: number }; base: number }[];
  vis: number; // current visibility 0..1
  visTarget: number;
  dim: number; // current dim multiplier
  dimTarget: number;
  pulseUntil: number;
  highlightUntil: number;
  update?(time: number, dt: number): void;
  setFlow?(on: boolean): void;
  startDescent?(): void;
}

const DEFAULT_COLORS = ["#4cc9f0", "#f72585", "#80ffdb", "#ffd166", "#c77dff", "#90e0ef"];
let colorIdx = 0;
const pickColor = (c?: string) => new THREE.Color(c ?? DEFAULT_COLORS[colorIdx++ % DEFAULT_COLORS.length]);

function node(id: string, group: THREE.Group, anchor: THREE.Vector3): EngineNode {
  return { id, group, anchor, materials: [], vis: 0, visTarget: 1, dim: 1, dimTarget: 1, pulseUntil: 0, highlightUntil: 0 };
}

function track<M extends THREE.Material & { opacity: number }>(n: EngineNode, m: M, base = m.opacity): M {
  m.transparent = true;
  n.materials.push({ m, base });
  return m;
}

function glassMaterial(color: THREE.Color, opacity = 0.9) {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color.clone().multiplyScalar(0.35),
    roughness: 0.35,
    metalness: 0.1,
    transparent: true,
    opacity,
  });
}

function addCaption(n: EngineNode, text: string | undefined, y: number, q: QualityProfile) {
  if (!text) return;
  const s = makeLabel(text, { size: 40, scale: 0.85 * q.labelScale, bg: "rgba(10,16,30,0.6)" });
  s.position.set(0, y, 0);
  track(n, s.material as THREE.SpriteMaterial, 1);
  n.group.add(s);
}

/* ------------------------------------------------------------------ TensorBlock */
function tensorBlock(p: Extract<PrimitiveT, { type: "TensorBlock" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const shape = p.shape.length ? p.shape.slice(0, 3) : [1];
  const [d, r, c] = shape.length === 1 ? [1, 1, shape[0]] : shape.length === 2 ? [1, shape[0], shape[1]] : shape;
  const total = Math.min(d * r * c, 512);
  const gap = 0.92;
  const geo = new THREE.BoxGeometry(0.8, 0.8, 0.8);
  const color = pickColor(p.color);
  const n = node(p.id, g, new THREE.Vector3(0, (r * gap) / 2 + 0.55, 0));
  const mat = track(n, glassMaterial(color, p.ghost ? 0.22 : 0.88));
  const mesh = new THREE.InstancedMesh(geo, mat, total);
  const hi = new Set((p.highlight ?? []).map((ix) => ix.join(",")));
  const m4 = new THREE.Matrix4();
  const tmp = new THREE.Color();
  let i = 0;
  const showValues = p.values && total <= 24;
  for (let k = 0; k < d && i < total; k++)
    for (let y = 0; y < r && i < total; y++)
      for (let x = 0; x < c && i < total; x++, i++) {
        const px = (x - (c - 1) / 2) * gap;
        const py = ((r - 1) / 2 - y) * gap;
        const pz = -k * gap;
        m4.makeTranslation(px, py, pz);
        mesh.setMatrixAt(i, m4);
        const key2 = `${y},${x}`;
        const key3 = `${k},${y},${x}`;
        const isHi = hi.has(key2) || hi.has(key3);
        tmp.copy(color).multiplyScalar(isHi ? 1.6 : 0.75);
        mesh.setColorAt(i, tmp);
        if (showValues && k === 0 && p.values![i] !== undefined) {
          const t = makeCellText(String(p.values![i]), q.labelScale);
          t.position.set(px, py, pz + 0.45);
          track(n, t.material as THREE.SpriteMaterial, 1);
          g.add(t);
        }
      }
  mesh.instanceMatrix.needsUpdate = true;
  g.add(mesh);
  // Wire edges for the outer bounding block (1 draw call) so shapes read clearly.
  const box = new THREE.Box3().setFromObject(mesh);
  const size = box.getSize(new THREE.Vector3()).addScalar(0.12);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)),
    track(n, new THREE.LineBasicMaterial({ color, opacity: 0.6 })),
  );
  edges.position.copy(box.getCenter(new THREE.Vector3()));
  g.add(edges);
  addCaption(n, p.label, -(r * gap) / 2 - 0.55, q);
  return n;
}

/* ------------------------------------------------------------------ LayerStack */
function layerStack(p: Extract<PrimitiveT, { type: "LayerStack" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const layers = p.layers.slice(0, 8);
  const color = pickColor(p.color);
  const step = 0.75;
  const h = (layers.length - 1) * step;
  const n = node(p.id, g, new THREE.Vector3(0, h / 2 + 0.6, 0));
  layers.forEach((name, i) => {
    const c = color.clone().offsetHSL(i * 0.04, 0, -0.05 + i * 0.03);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 1.8), track(n, glassMaterial(c, 0.55)));
    const off = i * step - h / 2;
    if (p.orientation === "horizontal") plate.rotation.z = Math.PI / 2;
    plate.position.set(p.orientation === "horizontal" ? off : 0, p.orientation === "horizontal" ? 0 : off, 0);
    g.add(plate);
    const t = makeLabel(name, { size: 36, scale: 0.7 * q.labelScale, bg: "rgba(0,0,0,0)" });
    t.position.set(plate.position.x, plate.position.y + 0.22, 0.95);
    track(n, t.material as THREE.SpriteMaterial, 1);
    g.add(t);
  });
  addCaption(n, p.label, -h / 2 - 0.6, q);
  return n;
}

/* ------------------------------------------------------------------ FlowSpline */
function flowSpline(p: Extract<PrimitiveT, { type: "FlowSpline" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const pts = (p.points.length >= 2 ? p.points : [[0, 0, 0], [1, 0, 0]]).slice(0, 12).map((v) => new THREE.Vector3(...v3(v)));
  const curve = new THREE.CatmullRomCurve3(pts);
  const color = pickColor(p.color);
  const mid = curve.getPoint(0.5);
  const n = node(p.id, g, mid.clone().add(new THREE.Vector3(0, 0.4, 0)));
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 64, 0.03, 6, false),
    track(n, new THREE.MeshBasicMaterial({ color, opacity: 0.45 })),
  );
  g.add(tube);
  const count = Math.min(p.particles ?? 40, q.maxParticles);
  const positions = new Float32Array(count * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const pmat = track(
    n,
    new THREE.PointsMaterial({ color, size: 0.14, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  const points = new THREE.Points(geo, pmat);
  g.add(points);
  let speed = (p.speed ?? 0.12) * 0.6;
  const tmp = new THREE.Vector3();
  n.setFlow = (on) => (speed = (p.speed ?? 0.12) * (on ? 2.2 : 0.6));
  n.update = (time) => {
    for (let i = 0; i < count; i++) {
      const u = (i / count + time * speed) % 1;
      curve.getPoint(u, tmp);
      positions[i * 3] = tmp.x;
      positions[i * 3 + 1] = tmp.y;
      positions[i * 3 + 2] = tmp.z;
    }
    geo.attributes.position.needsUpdate = true;
  };
  addCaption(n, p.label, mid.y - 0.5, q);
  // FlowSpline points are absolute; ignore p.position to keep authoring simple.
  return n;
}

/* ------------------------------------------------------------------ SurfaceMesh */
type Fn = (x: number, z: number) => number;
const SURFACES: Record<string, (h: number) => Fn> = {
  bowl: (h) => (x, z) => h * (0.12 * x * x + 0.3 * z * z),
  saddle: (h) => (x, z) => h * 0.15 * (x * x - z * z),
  plane: (h) => (x, z) => h * (0.45 * x + 0.3 * z),
  ripple: (h) => (x, z) => {
    const r = Math.hypot(x, z);
    return h * 0.6 * Math.cos(r * 2.2) * Math.exp(-r * 0.25);
  },
  two_valleys: (h) => (x, z) => h * (0.06 * (x * x - 4) ** 2 + 0.25 * z * z),
};

function surfaceMesh(p: Extract<PrimitiveT, { type: "SurfaceMesh" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const size = Math.min(p.size ?? 3, 6);
  const f = (SURFACES[p.fn] ?? SURFACES.bowl)(p.height ?? 1);
  const seg = q.surfaceSegments;
  const geo = new THREE.PlaneGeometry(size * 2, size * 2, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const base = pickColor(p.color);
  let maxY = -Infinity;
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = f(pos.getX(i), pos.getZ(i));
    pos.setY(i, y);
    maxY = Math.max(maxY, y);
    minY = Math.min(minY, y);
  }
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - minY) / (maxY - minY || 1);
    c.copy(base).lerp(new THREE.Color("#ffd166"), t * 0.8);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const n = node(p.id, g, new THREE.Vector3(0, maxY + 0.6, 0));
  g.add(
    new THREE.Mesh(
      geo,
      track(n, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, opacity: 0.82 })),
    ),
  );
  g.add(new THREE.Mesh(geo, track(n, new THREE.MeshBasicMaterial({ color: "#ffffff", wireframe: true, opacity: 0.08 }))));

  if (p.descent_path) {
    const ballMat = track(n, new THREE.MeshStandardMaterial({ color: "#ff4d6d", emissive: "#ff4d6d", emissiveIntensity: 0.8 }));
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 20), ballMat);
    g.add(ball);
    const MAX_TRAIL = 64;
    const trailBuf = new Float32Array(MAX_TRAIL * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute("position", new THREE.BufferAttribute(trailBuf, 3));
    trailGeo.setDrawRange(0, 0);
    let trailN = 0;
    const trail = new THREE.Line(trailGeo, track(n, new THREE.LineBasicMaterial({ color: "#ff4d6d", opacity: 0.9 })));
    g.add(trail);
    const [sx, sz] = p.start && p.start.length >= 2 ? p.start : [size * 0.85, -size * 0.7];
    const lr = p.learning_rate ?? 0.15;
    let w: number[] = [sx, sz];
    let running = false;
    let acc = 0;
    let steps = 0;
    const place = () => ball.position.set(w[0], f(w[0], w[1]) + 0.16, w[1]);
    place();
    n.startDescent = () => {
      w = [sx, sz];
      trailN = 0;
      trailGeo.setDrawRange(0, 0);
      steps = 0;
      running = true;
      place();
    };
    n.update = (_t, dt) => {
      if (!running) return;
      acc += dt;
      if (acc < 0.12) return;
      acc = 0;
      const e = 1e-3;
      const gx = (f(w[0] + e, w[1]) - f(w[0] - e, w[1])) / (2 * e);
      const gz = (f(w[0], w[1] + e) - f(w[0], w[1] - e)) / (2 * e);
      w = [w[0] - lr * gx * 3, w[1] - lr * gz * 3];
      place();
      if (trailN < MAX_TRAIL) {
        ball.position.toArray(trailBuf, trailN * 3);
        trailN++;
        trailGeo.setDrawRange(0, trailN);
        trailGeo.attributes.position.needsUpdate = true;
        trailGeo.computeBoundingSphere();
      }
      if (++steps > 60 || Math.hypot(gx, gz) < 1e-3) running = false;
    };
  }
  addCaption(n, p.label, minY - 0.5, q);
  return n;
}

/* ------------------------------------------------------------------ ColorVolume */
function colorVolume(p: Extract<PrimitiveT, { type: "ColorVolume" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const n = node(p.id, g, new THREE.Vector3(0, 1.6, 0));
  const N = q.tier === "mobile_low" ? 6 : 9;
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  if (p.mode === "rgb_cube") {
    for (let r = 0; r < N; r++)
      for (let gg = 0; gg < N; gg++)
        for (let b = 0; b < N; b++) {
          const [R, G, B] = [r / (N - 1), gg / (N - 1), b / (N - 1)];
          pos.push((R - 0.5) * 2.4, (G - 0.5) * 2.4, (B - 0.5) * 2.4);
          col.push(R, G, B);
        }
    g.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(2.5, 2.5, 2.5)),
        track(n, new THREE.LineBasicMaterial({ color: "#ffffff", opacity: 0.3 })),
      ),
    );
  } else {
    for (let h = 0; h < N * 3; h++)
      for (let s = 1; s <= N / 2; s++)
        for (let l = 1; l < N; l++) {
          const H = h / (N * 3);
          const S = s / (N / 2);
          const L = l / N;
          const a = H * Math.PI * 2;
          pos.push(Math.cos(a) * S * 1.3, (L - 0.5) * 2.6, Math.sin(a) * S * 1.3);
          c.setHSL(H, S, L);
          col.push(c.r, c.g, c.b);
        }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.add(new THREE.Points(geo, track(n, new THREE.PointsMaterial({ size: 0.09, vertexColors: true, opacity: 0.9 }))));
  for (const hex of p.marker_hex ?? []) {
    c.set(hex);
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 16), track(n, new THREE.MeshBasicMaterial({ color: c.clone(), opacity: 1 })));
    if (p.mode === "rgb_cube") m.position.set((c.r - 0.5) * 2.4, (c.g - 0.5) * 2.4, (c.b - 0.5) * 2.4);
    else {
      const hsl = { h: 0, s: 0, l: 0 };
      c.getHSL(hsl);
      const a = hsl.h * Math.PI * 2;
      m.position.set(Math.cos(a) * hsl.s * 1.3, (hsl.l - 0.5) * 2.6, Math.sin(a) * hsl.s * 1.3);
    }
    g.add(m);
  }
  addCaption(n, p.label, -1.75, q);
  return n;
}

/* ------------------------------------------------------------------ CodeDiffSlate */
function codeSlate(p: Extract<PrimitiveT, { type: "CodeDiffSlate" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const lines = p.code.split("\n").slice(0, 14);
  const cnv = document.createElement("canvas");
  const lh = 34;
  cnv.width = 900;
  cnv.height = 90 + lines.length * lh;
  const ctx = cnv.getContext("2d")!;
  ctx.fillStyle = "rgba(12,18,34,0.92)";
  ctx.beginPath();
  ctx.roundRect(0, 0, cnv.width, cnv.height, 24);
  ctx.fill();
  ctx.fillStyle = "#ffd166";
  ctx.font = "600 30px Inter, system-ui, sans-serif";
  ctx.fillText(p.title, 28, 48);
  ctx.font = "24px 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace";
  const hl = new Set(p.highlight_lines ?? []);
  lines.forEach((ln, i) => {
    const y = 78 + i * lh;
    if (hl.has(i + 1)) {
      ctx.fillStyle = "rgba(76,201,240,0.22)";
      ctx.fillRect(12, y, cnv.width - 24, lh);
    }
    ctx.fillStyle = hl.has(i + 1) ? "#e9f5ff" : "#a9b8d0";
    ctx.fillText(ln.slice(0, 60), 28, y + 25);
  });
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const w = 4.2;
  const h = (w * cnv.height) / cnv.width;
  const n = node(p.id, g, new THREE.Vector3(0, h / 2 + 0.4, 0));
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), track(n, new THREE.MeshBasicMaterial({ map: tex, opacity: 1, side: THREE.DoubleSide }))));
  addCaption(n, p.label, -h / 2 - 0.4, q);
  return n;
}

/* ------------------------------------------------------------------ VectorArrow / Axes */
function vectorArrow(p: Extract<PrimitiveT, { type: "VectorArrow" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const from = new THREE.Vector3(0, 0, 0);
  const to = new THREE.Vector3(...v3(p.to)).sub(new THREE.Vector3(...v3(p.position)));
  const len = Math.max(to.length(), 0.01);
  const color = pickColor(p.color);
  const arrow = new THREE.ArrowHelper(to.clone().normalize(), from, len, color, Math.min(0.35, len * 0.35), 0.18);
  const n = node(p.id, g, to.clone().multiplyScalar(0.5).add(new THREE.Vector3(0.3, 0.3, 0)));
  track(n, arrow.line.material as THREE.LineBasicMaterial, 1);
  track(n, arrow.cone.material as THREE.MeshBasicMaterial, 1);
  g.add(arrow);
  addCaption(n, p.label, -0.4, q);
  return n;
}

function axes(p: Extract<PrimitiveT, { type: "Axes" }>, q: QualityProfile): EngineNode {
  const g = new THREE.Group();
  const s = p.size ?? 3;
  const n = node(p.id, g, new THREE.Vector3(0, s, 0));
  const dirs: [THREE.Vector3, string][] = [
    [new THREE.Vector3(s, 0, 0), "#ff6b6b"],
    [new THREE.Vector3(0, s, 0), "#51cf66"],
    [new THREE.Vector3(0, 0, s), "#4dabf7"],
  ];
  dirs.forEach(([d, col], i) => {
    const geo = new THREE.BufferGeometry().setFromPoints([d.clone().negate(), d]);
    g.add(new THREE.Line(geo, track(n, new THREE.LineBasicMaterial({ color: col, opacity: 0.7 }))));
    const name = p.axis_labels?.[i] ?? ["x", "y", "z"][i];
    const l = makeLabel(name, { size: 34, scale: 0.6 * q.labelScale, bg: "rgba(0,0,0,0)", color: col });
    l.position.copy(d).multiplyScalar(1.08);
    track(n, l.material as THREE.SpriteMaterial, 1);
    g.add(l);
  });
  return n;
}

export function buildPrimitive(p: PrimitiveT, q: QualityProfile): EngineNode {
  let n: EngineNode;
  switch (p.type) {
    case "TensorBlock": n = tensorBlock(p, q); break;
    case "LayerStack": n = layerStack(p, q); break;
    case "FlowSpline": n = flowSpline(p, q); break;
    case "SurfaceMesh": n = surfaceMesh(p, q); break;
    case "ColorVolume": n = colorVolume(p, q); break;
    case "CodeDiffSlate": n = codeSlate(p, q); break;
    case "VectorArrow": n = vectorArrow(p, q); break;
    case "Axes": n = axes(p, q); break;
  }
  if (p.type !== "FlowSpline") n.group.position.set(...v3(p.position));
  n.group.name = p.id;
  return n;
}

export function resetPalette() {
  colorIdx = 0;
}
