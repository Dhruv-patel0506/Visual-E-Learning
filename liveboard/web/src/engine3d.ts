// The 3D teaching engine: builds a Model3D (shared/model3d.ts) into a live Three.js scene and plays it in step with
// the narration. Each step can move the camera (smoothly), reveal or hide parts, make shells see-through, pull the
// object apart, highlight parts and start animations (fans spin, pistons move, packets flow along cables). The viewer
// can zoom, turn and pan at any time, click a part to see what it does, and switch x-ray / explode / labels.
// Loaded on first use (Three.js is a separate chunk).
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type { Anim3D, Model3D, Part3D, Shot3D } from "../../shared/model3d.ts";

const V = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/** How much this device can draw at 60 fps. Phones and small laptops get fewer pixels, points and effects; the model
 *  (its parts, steps and labels) is the same everywhere. */
export type Tier = "low" | "mid" | "high";
export function deviceTier(): Tier {
  const touch = matchMedia("(pointer: coarse)").matches, cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  if (touch && (cores <= 4 || mem <= 3)) return "low";
  return touch || cores <= 4 ? "mid" : "high";
}
const QUALITY: Record<Tier, { ratio: number; shadows: number; bloom: boolean; density: number }> = {
  low: { ratio: 1, shadows: 0, bloom: false, density: 0.35 }, mid: { ratio: 1.5, shadows: 1024, bloom: true, density: 0.6 }, high: { ratio: 2, shadows: 2048, bloom: true, density: 1 },
};
let density = 1; // particle and point counts on this device

/** Height (0..1) of a teaching surface at x, z in -1..1: loss landscapes, planes, terrain. */
export function surfaceY(fn: Part3D["fn"], x: number, z: number): number {
  const r2 = x * x + z * z;
  switch (fn) {
    case "bowl": return r2 / 2;
    case "saddle": return 0.5 + (x * x - z * z) / 2;
    case "plane": return 0.5 + x * 0.3 + z * 0.2;
    case "ripple": return 0.5 + 0.5 * Math.cos(3 * Math.PI * Math.sqrt(r2)) / (1 + 2 * Math.sqrt(r2));
    case "hill": return Math.exp(-3 * r2);
    case "valley": return 0.6 * x * x + 0.2 * (z + 1);
    case "waves": return 0.5 + 0.25 * (Math.sin(3 * x) + Math.cos(3 * z));
  }
}
/** Gradient descent on a surface from a start point: the path a ball rolls (surface's own space). */
export function descent(p: Part3D, start: [number, number], steps = 90, lr = 0.08): THREE.Vector3[] {
  const [w, h, d] = p.size ?? [6, 2, 6], e = 1e-3, out: THREE.Vector3[] = [];
  let x = Math.max(-1, Math.min(1, start[0] / (w / 2))), z = Math.max(-1, Math.min(1, start[1] / (d / 2)));
  for (let i = 0; i < steps; i++) {
    out.push(new THREE.Vector3((x * w) / 2, surfaceY(p.fn, x, z) * h + 0.12, (z * d) / 2));
    const gx = (surfaceY(p.fn, x + e, z) - surfaceY(p.fn, x - e, z)) / (2 * e), gz = (surfaceY(p.fn, x, z + e) - surfaceY(p.fn, x, z - e)) / (2 * e);
    x = Math.max(-1, Math.min(1, x - lr * gx)); z = Math.max(-1, Math.min(1, z - lr * gz));
  }
  return out;
}
const DEG = Math.PI / 180;
const VIEWS: Record<Shot3D["view"], [number, number, number]> = {
  front: [0, 0.18, 1], back: [0, 0.18, -1], left: [-1, 0.18, 0], right: [1, 0.18, 0], top: [0, 1, 0.02], bottom: [0, -1, 0.02], iso: [1, 0.75, 1.1], inside: [0.6, 0.35, 1],
};
interface Live { part: Part3D; obj: THREE.Object3D; mats: THREE.MeshStandardMaterial[]; dots?: THREE.PointsMaterial; base: { pos: THREE.Vector3; rot: THREE.Euler; scale: number }; dir: THREE.Vector3; curve?: THREE.Curve<THREE.Vector3> }

function shape2(points: [number, number][]) { return new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))); }
function curveOf(p: Part3D) { return p.path ? new THREE.CatmullRomCurve3(p.path.map(V), false, "centripetal") : undefined; }

/** A soft round dot, drawn once: particles are glowing discs, not squares. */
let dotTexture: THREE.Texture | null = null;
function dot(): THREE.Texture {
  if (dotTexture) return dotTexture;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d")!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.35, "rgba(255,255,255,.55)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return (dotTexture = new THREE.CanvasTexture(c));
}
/** Deterministic randomness per part, so every screen shows the same cloud. */
function rng(seed: string) {
  let a = [...seed].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 2654435761), 1779033703) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Glowing points spread as a ball, shell, disc, ring, cone, clumpy cloud or narrow jet; colour runs inner -> outer. */
function particles(p: Part3D): { obj: THREE.Points; mat: THREE.PointsMaterial } {
  const R = rng(p.id), n = Math.max(10, Math.round(p.count * density)), r = p.radius, h = p.height, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const c1 = new THREE.Color(p.color), c2 = new THREE.Color(p.color2 ?? p.color), tmp = new THREE.Color(), v = new THREE.Vector3();
  const blobs = Array.from({ length: 5 }, () => new THREE.Vector3(R() - 0.5, (R() - 0.5) * 0.6, R() - 0.5).multiplyScalar(r * 1.2));
  for (let i = 0; i < n; i++) {
    const u = R(), dir = new THREE.Vector3(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1).normalize(), a = R() * Math.PI * 2;
    switch (p.spread) {
      case "sphere": v.copy(dir).multiplyScalar(r * Math.cbrt(u)); break;
      case "shell": v.copy(dir).multiplyScalar(r * (0.88 + 0.16 * u)); break;
      case "disc": { const d = r * Math.sqrt(u); v.set(Math.cos(a) * d, (R() - 0.5) * h * 0.08, Math.sin(a) * d); break; }
      case "ring": { const d = r * (0.82 + 0.18 * u); v.set(Math.cos(a) * d, (R() - 0.5) * h * 0.04, Math.sin(a) * d); break; }
      case "cone": { const y = h * u, d = r * u * Math.sqrt(R()); v.set(Math.cos(a) * d, y, Math.sin(a) * d); break; }
      case "jet": { const y = h * u, d = r * 0.18 * (0.3 + u) * Math.sqrt(R()); v.set(Math.cos(a) * d, y, Math.sin(a) * d); break; }
      case "cloud": v.copy(blobs[i % blobs.length]).addScaledVector(dir, r * 0.45 * Math.cbrt(u)); break;
    }
    v.toArray(pos, i * 3);
    tmp.copy(c1).lerp(c2, Math.min(1, v.length() / Math.max(r, h, 0.01))).toArray(col, i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: p.dot * 2.2, map: dot(), vertexColors: true, transparent: true, opacity: p.opacity,
    depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
  return { obj: new THREE.Points(g, mat), mat };
}

/** The meshes for one part, in its own space (centred on its position). */
function build(p: Part3D, mat: () => THREE.MeshStandardMaterial): THREE.Object3D {
  const mesh = (g: THREE.BufferGeometry) => Object.assign(new THREE.Mesh(g, mat()), { castShadow: true, receiveShadow: true });
  const r = p.radius, h = p.height;
  switch (p.shape) {
    case "box": { const [w, hh, d] = p.size ?? [1, 1, 1]; return mesh(new THREE.BoxGeometry(w, hh, d)); }
    case "rbox": { const [w, hh, d] = p.size ?? [1, 1, 1]; return mesh(new RoundedBoxGeometry(w, hh, d, 3, Math.min(w, hh, d) * 0.15)); }
    case "sphere": return mesh(new THREE.SphereGeometry(r, 32, 18));
    case "cylinder": return mesh(new THREE.CylinderGeometry(p.radius2 ?? r, r, h, 40));
    case "cone": return mesh(new THREE.ConeGeometry(r, h, 40));
    case "torus": return mesh(new THREE.TorusGeometry(r, p.tube, 16, 56));
    case "capsule": return mesh(new THREE.CapsuleGeometry(r, h, 8, 20));
    case "lathe": return mesh(new THREE.LatheGeometry(p.profile!.map(([x, y]) => new THREE.Vector2(x, y)), 56));
    case "extrude": {
      const g = new THREE.ExtrudeGeometry(shape2(p.outline!), { depth: p.depth, bevelEnabled: true, bevelThickness: Math.min(p.depth * 0.2, 0.05), bevelSize: 0.03, bevelSegments: 2 });
      g.translate(0, 0, -p.depth / 2); return mesh(g);
    }
    case "tube": return mesh(new THREE.TubeGeometry(curveOf(p)!, Math.max(24, p.path!.length * 12), p.tube, 12));
    case "gear": {
      const pts: [number, number][] = [], n = p.teeth;
      for (let i = 0; i < n * 4; i++) { const a = (i / (n * 4)) * Math.PI * 2, out = i % 4 === 1 || i % 4 === 2; pts.push([Math.cos(a) * r * (out ? 1 : 0.86), Math.sin(a) * r * (out ? 1 : 0.86)]); }
      const s = shape2(pts); s.holes.push(new THREE.Path().absarc(0, 0, r * 0.18, 0, Math.PI * 2, true));
      const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false }); g.translate(0, 0, -h / 2); g.rotateX(-Math.PI / 2);
      return mesh(g);
    }
    case "rotor": {
      const grp = new THREE.Group(), hub = mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.22, h, 24));
      grp.add(hub);
      for (let i = 0; i < p.blades; i++) {
        const blade = mesh(new RoundedBoxGeometry(r * 0.8, h * 0.18, r * 0.26, 2, Math.min(h * 0.08, r * 0.05)));
        const pivot = new THREE.Group(); pivot.rotation.y = (i / p.blades) * Math.PI * 2;
        blade.position.x = r * 0.58; blade.rotation.x = 22 * DEG; pivot.add(blade); grp.add(pivot);
      }
      return grp;
    }
    case "arrow": {
      const grp = new THREE.Group(), c = curveOf(p)!, end = c.getPoint(1), tan = c.getTangent(1);
      grp.add(mesh(new THREE.TubeGeometry(c, 24, p.tube, 10)));
      const head = mesh(new THREE.ConeGeometry(p.tube * 3, p.tube * 7, 20));
      head.position.copy(end); head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan.normalize());
      grp.add(head); return grp;
    }
    case "grid": { // a tensor: one instanced box per cell, coloured along x
      const [nx, ny, nz] = p.dims!, step = p.cell + p.gap, m = mat(); m.color.set("#ffffff");
      const g = new THREE.InstancedMesh(new RoundedBoxGeometry(p.cell, p.cell, p.cell, 2, p.cell * 0.12), m, nx * ny * nz), o = new THREE.Object3D();
      const c1 = new THREE.Color(p.color), c2 = new THREE.Color(p.color2 ?? p.color), c = new THREE.Color();
      let i = 0;
      for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
        o.position.set((x - (nx - 1) / 2) * step, (y - (ny - 1) / 2) * step, (z - (nz - 1) / 2) * step); o.updateMatrix();
        g.setMatrixAt(i, o.matrix); g.setColorAt(i++, c.copy(c1).lerp(c2, nx > 1 ? x / (nx - 1) : 0));
      }
      return Object.assign(g, { castShadow: true });
    }
    case "stack": { // layers piled on y
      const [w, hh, d] = p.size ?? [4, 0.3, 3], m = mat(); m.color.set("#ffffff");
      const g = new THREE.InstancedMesh(new RoundedBoxGeometry(w, hh, d, 2, Math.min(w, hh, d) * 0.15), m, p.layers), o = new THREE.Object3D();
      const c1 = new THREE.Color(p.color), c2 = new THREE.Color(p.color2 ?? p.color), c = new THREE.Color();
      for (let i = 0; i < p.layers; i++) {
        o.position.set(0, (i - (p.layers - 1) / 2) * (hh + p.gap * 4), 0); o.updateMatrix();
        g.setMatrixAt(i, o.matrix); g.setColorAt(i, c.copy(c1).lerp(c2, i / (p.layers - 1)));
      }
      return Object.assign(g, { castShadow: true });
    }
    case "surface": { // z = f(x, y), coloured by height
      const [w, hh, d] = p.size ?? [6, 2, 6], n = density < 0.5 ? 32 : 56, g = new THREE.PlaneGeometry(w, d, n, n);
      g.rotateX(-Math.PI / 2);
      const pos = g.attributes.position, col = new Float32Array(pos.count * 3), c1 = new THREE.Color(p.color), c2 = new THREE.Color(p.color2 ?? "#f97316"), c = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const y = surfaceY(p.fn, pos.getX(i) / (w / 2), pos.getZ(i) / (d / 2));
        pos.setY(i, y * hh); c.copy(c1).lerp(c2, Math.max(0, Math.min(1, y))).multiplyScalar(0.75).toArray(col, i * 3); // a little darker: a big bright sheet would flood the bloom
      }
      g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
      const m = mat(); m.vertexColors = true; m.color.set("#ffffff"); m.side = THREE.DoubleSide;
      return Object.assign(new THREE.Mesh(g, m), { receiveShadow: true });
    }
    case "label": case "particles": case "colorspace": case "panel": return new THREE.Object3D(); // built by points() / panel()
  }
}

/** A colour model as a solid of points, each coloured by where it sits: RGB cube, HSL cylinder, HSV cone. */
function colorspace(p: Part3D): { obj: THREE.Points; mat: THREE.PointsMaterial } {
  const side = Math.max(4, Math.round(Math.cbrt(Math.max(64, p.count) * density))), r = p.radius, pts: number[] = [], cols: number[] = [], c = new THREE.Color();
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) for (let k = 0; k < side; k++) {
    const a = i / (side - 1), b = j / (side - 1), e = k / (side - 1);
    if (p.space === "rgb") { pts.push((a - 0.5) * 2 * r, (b - 0.5) * 2 * r, (e - 0.5) * 2 * r); c.setRGB(a, b, e, THREE.SRGBColorSpace); }
    else { const ang = a * Math.PI * 2, rad = (p.space === "hsv" ? b * e : b) * r; pts.push(Math.cos(ang) * rad, (e - 0.5) * 2 * r, Math.sin(ang) * rad);
      if (p.space === "hsl") c.setHSL(a, b, e, THREE.SRGBColorSpace);
      else { const l = e * (1 - b / 2), sl = l > 0 && l < 1 ? (e - l) / Math.min(l, 1 - l) : 0; c.setHSL(a, sl, l, THREE.SRGBColorSpace); } } // HSV -> HSL
    cols.push(c.r, c.g, c.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  const mat = new THREE.PointsMaterial({ size: p.dot * 3, map: dot(), vertexColors: true, transparent: true, opacity: p.opacity, depthWrite: false, sizeAttenuation: true });
  return { obj: new THREE.Points(g, mat), mat };
}
/** A slate of code or text, drawn once into a texture: crisp at any angle, one draw call. */
function panel(p: Part3D): THREE.Mesh {
  const [w, h] = p.size ?? [5, 3, 0.1], cw = 1024, ch = Math.max(128, Math.round((cw * h) / w)), c = document.createElement("canvas");
  c.width = cw; c.height = ch;
  const g = c.getContext("2d")!, lines = p.lines ?? [], fs = Math.min(ch / (lines.length + 1.5), cw / 36);
  g.fillStyle = "#0b1220"; g.fillRect(0, 0, cw, ch); g.strokeStyle = p.color; g.lineWidth = 6; g.strokeRect(3, 3, cw - 6, ch - 6);
  g.font = `${fs}px ui-monospace, SFMono-Regular, Menlo, monospace`; g.textBaseline = "top";
  lines.forEach((l, i) => { g.fillStyle = /^\s*(#|\/\/)/.test(l) ? "#94a3b8" : "#e2e8f0"; g.fillText(l, fs * 0.8, fs * 0.6 + i * fs * 1.15); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, transparent: p.opacity < 1, opacity: p.opacity, side: THREE.DoubleSide }));
}

export class Engine3D {
  private renderer: THREE.WebGLRenderer; private scene = new THREE.Scene(); private camera = new THREE.PerspectiveCamera(42, 1, 0.05, 500);
  private controls: OrbitControls; private root = new THREE.Group(); private live = new Map<string, Live>();
  private flows: { anim: Anim3D; mesh: THREE.InstancedMesh; curve: THREE.Curve<THREE.Vector3> }[] = [];
  private rolls: { anim: Anim3D; ball: THREE.Mesh; path: THREE.Vector3[]; trail: THREE.Line }[] = [];
  /** This device's quality tier (see deviceTier). */
  readonly tier: Tier; private portrait = false;
  private model: Model3D | null = null; private step = 0; private playing = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  private t = 0; private last = performance.now(); private raf = 0; private tween: { from: THREE.Vector3; to: THREE.Vector3; tf: THREE.Vector3; tt: THREE.Vector3; t: number } | null = null;
  private labels: HTMLElement; private tags = new Map<string, HTMLElement>(); private radius = 4; private center = new THREE.Vector3();
  private state = { highlight: new Set<string>(), focus: new Set<string>(), xray: new Set<string>(), explode: 0, play: null as Set<string> | null, visible: new Set<string>() };
  /** Viewer overrides on top of the narration: x-ray everything, extra explode, labels mode. */
  view = { xrayAll: false, explode: 0, labels: "auto" as "auto" | "all" | "off" };
  selected = "";
  onSelect: (p: Part3D | null) => void = () => {};

  private canvas: HTMLCanvasElement; private composer: EffectComposer; private bloom: UnrealBloomPass;
  private stage: { grid: THREE.Object3D; floor: THREE.Object3D; stars: THREE.Points };
  /** overlay: drawn over something else (LiveBoard Buddy over a shared screen): see-through, no floor, grid or bloom. */
  private overlay: boolean;
  constructor(canvas: HTMLCanvasElement, labels: HTMLElement, opts: { overlay?: boolean; tier?: Tier } = {}) {
    this.canvas = canvas; this.labels = labels; this.overlay = !!opts.overlay;
    this.tier = opts.tier ?? deviceTier(); const q = QUALITY[this.tier]; density = q.density;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.tier !== "low", alpha: this.overlay, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(q.ratio, devicePixelRatio)); this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = q.shadows > 0; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap; // soft contact shadows ground the model
    this.scene.background = new THREE.Color("#0f172a");
    // A soft studio for reflections: without it, metal surfaces render black.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; pmrem.dispose();
    this.scene.add(new THREE.HemisphereLight("#dbeafe", "#1e293b", 1.4));
    const sun = new THREE.DirectionalLight("#ffffff", 2.2); sun.position.set(6, 10, 8); this.scene.add(sun);
    sun.castShadow = q.shadows > 0; sun.shadow.mapSize.set(q.shadows || 512, q.shadows || 512); sun.shadow.bias = -0.0005; sun.shadow.radius = 4;
    Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 40 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.35 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -4.99; floor.receiveShadow = true; this.scene.add(floor);
    const fill = new THREE.DirectionalLight("#93c5fd", 0.8); fill.position.set(-8, 3, -6); this.scene.add(fill);
    const grid = new THREE.GridHelper(24, 24, "#334155", "#1e293b"); grid.position.y = -5; this.scene.add(grid);
    const stars = particles({ id: "stars", shape: "particles", count: 1800, spread: "shell", radius: 140, height: 1, dot: 0.55, color: "#ffffff", color2: "#c7d2fe", opacity: 0.9 } as Part3D).obj;
    stars.visible = false; this.scene.add(stars);
    this.stage = { grid, floor, stars };
    // Glow: hot, emissive things (stars, plasma, lasers, LEDs, particles) bleed light like a camera sees them.
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.45, 0.95);
    if (!this.overlay && q.bloom) this.composer.addPass(this.bloom); // bloom paints the whole frame opaque; too slow for low-end phones
    this.composer.addPass(new OutputPass());
    this.scene.add(this.root);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.minDistance = 0.3; this.controls.maxDistance = 80;
    this.controls.addEventListener("start", () => { this.tween = null; }); // the viewer takes over the camera
    let down = { x: 0, y: 0 };
    canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener("pointerup", (e) => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) this.pick(e); });
    this.camera.position.set(8, 6, 9);
    const loop = () => { this.raf = requestAnimationFrame(loop); this.frame(); };
    loop();
  }

  load(model: Model3D) {
    this.clear(); this.model = model; this.t = 0;
    for (const p of model.parts) {
      const mats: THREE.MeshStandardMaterial[] = [];
      const mat = () => { const m = new THREE.MeshStandardMaterial({ color: p.color, metalness: Math.min(p.metal, 0.7), roughness: Math.max(p.rough, 0.25), transparent: p.opacity < 1, opacity: p.opacity,
        wireframe: p.wire, emissive: p.glow ? p.color : "#000000", emissiveIntensity: p.glow ? 1.6 : 0, side: p.shape === "lathe" || p.opacity < 1 ? THREE.DoubleSide : THREE.FrontSide }); mats.push(m); return m; };
      const cloud = p.shape === "particles" ? particles(p) : p.shape === "colorspace" ? colorspace(p) : null;
      const obj = cloud?.obj ?? (p.shape === "panel" ? panel(p) : build(p, mat));
      obj.position.copy(V(p.pos)); if (p.rot) obj.rotation.set(p.rot[0] * DEG, p.rot[1] * DEG, p.rot[2] * DEG); obj.scale.setScalar(p.scale);
      obj.userData.partId = p.id; obj.traverse((o) => { o.userData.partId ??= p.id; });
      (p.parent ? this.live.get(p.parent)!.obj : this.root).add(obj);
      this.live.set(p.id, { part: p, obj, mats, dots: cloud?.mat, base: { pos: obj.position.clone(), rot: obj.rotation.clone(), scale: p.scale }, dir: new THREE.Vector3(), curve: curveOf(p) });
      if (p.label) { const el = document.createElement("div"); el.className = "tag3d"; el.textContent = p.label; this.labels.appendChild(el); this.tags.set(p.id, el); }
    }
    for (const a of model.anims) if (a.kind === "flow") {
      const l = this.live.get(a.part)!, m = new THREE.InstancedMesh(new THREE.SphereGeometry(a.size, 10, 8),
        new THREE.MeshStandardMaterial({ color: a.color ?? "#fde047", emissive: a.color ?? "#fde047", emissiveIntensity: 0.9 }), a.count);
      m.userData.fx = true; l.obj.add(m); this.flows.push({ anim: a, mesh: m, curve: l.curve! });
    }
    for (const a of model.anims) if (a.kind === "roll") { // gradient descent: a ball runs downhill, leaving a trail
      const l = this.live.get(a.part)!, path = descent(l.part, [a.to?.[0] ?? (l.part.size?.[0] ?? 6) * 0.4, a.to?.[2] ?? (l.part.size?.[2] ?? 6) * 0.35]);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(a.size * 1.6, 20, 14), new THREE.MeshStandardMaterial({ color: a.color ?? "#fde047", emissive: a.color ?? "#fde047", emissiveIntensity: 0.5 }));
      const trail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(path), new THREE.LineBasicMaterial({ color: a.color ?? "#fde047", transparent: true, opacity: 0.85 }));
      ball.userData.fx = trail.userData.fx = true; l.obj.add(ball, trail); this.rolls.push({ anim: a, ball, path, trail });
    }
    const bd = model.backdrop ?? "studio"; // the world around the model
    this.scene.background = new THREE.Color({ studio: "#0f172a", space: "#01020a", dark: "#05070f", sky: "#9cc8f0" }[bd]);
    this.stage.stars.visible = bd === "space"; this.stage.grid.visible = bd === "studio"; this.stage.floor.visible = bd !== "space";
    if (this.overlay) { this.scene.background = null; this.stage.stars.visible = this.stage.grid.visible = this.stage.floor.visible = false; }
    // Explode directions: each top-level part moves away from the centre of the whole object.
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.root);
    box.getCenter(this.center); this.radius = Math.max(1, box.getSize(new THREE.Vector3()).length() / 2);
    for (const l of this.live.values()) if (!l.part.parent) {
      const c = new THREE.Box3().setFromObject(l.obj).getCenter(new THREE.Vector3()).sub(this.center);
      l.dir = c.lengthSq() > 1e-4 ? c.normalize() : new THREE.Vector3(0, 1, 0);
    }
    this.setStep(0, true);
  }

  /** Applies the narration step: visibility, highlights, x-ray, explode, animations and camera. */
  setStep(i: number, jump = false) {
    const m = this.model; if (!m) return;
    this.step = i;
    const upTo = m.shots.filter((s) => s.step <= i), shot = [...upTo].reverse().find((s) => s.step === i) ?? upTo.at(-1);
    const vis = new Set(m.parts.map((p) => p.id).filter((id) => !m.hidden.includes(id)));
    for (const s of upTo) { s.show.forEach((x) => vis.add(x)); s.hide.forEach((x) => vis.delete(x)); }
    this.state = { highlight: new Set(shot?.step === i ? shot.highlight : []), focus: new Set(shot?.focus ?? []), xray: new Set(shot?.xray ?? []),
      explode: shot?.explode ?? 0, play: shot?.play ? new Set(shot.play) : null, visible: vis };
    for (const l of this.live.values()) l.obj.visible = vis.has(l.part.id);
    this.paint();
    this.frameShot(shot, jump);
  }

  setPlaying(on: boolean) { this.playing = on; }
  get isPlaying() { return this.playing; }
  /** Back to the narration's camera for this step. */
  resetView() { this.setStep(this.step); }
  refresh() { this.paint(); }

  private paint() {
    for (const l of this.live.values()) {
      const id = l.part.id, hl = this.state.highlight.has(id), sel = this.selected === id, see = this.view.xrayAll || this.state.xray.has(id);
      for (const mt of l.mats) {
        const op = see ? Math.min(l.part.opacity, 0.16) : l.part.opacity;
        mt.transparent = op < 1; mt.opacity = op; mt.depthWrite = op > 0.5;
        mt.emissive.set(sel ? "#38bdf8" : hl ? "#f59e0b" : l.part.glow ? l.part.color : "#000000");
        mt.emissiveIntensity = sel || hl ? 0.55 : l.part.glow ? 1.6 : 0;
      }
    }
  }

  private frameShot(shot: Shot3D | undefined, jump: boolean) {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    const focus = (shot?.focus ?? []).map((id) => this.live.get(id)?.obj).filter((o): o is THREE.Object3D => !!o && o.visible);
    for (const o of focus.length ? focus : [this.root]) box.expandByObject(o);
    if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(4, 4, 4));
    const target = box.getCenter(new THREE.Vector3()), size = Math.max(0.6, box.getSize(new THREE.Vector3()).length());
    // Close enough to see the part, never so close that the rest of the object (the context) disappears.
    const view = shot?.view ?? "iso", fit = this.camera.aspect < 1 ? Math.min(1.9, 0.85 / this.camera.aspect) : 1; // a phone held upright sees less width: step back
    const dist = (Math.max((size * (view === "inside" ? 0.45 : 1.3)) / (shot?.zoom ?? 1), this.radius * (view === "inside" ? 0.35 : 0.8)) + 0.4) * fit;
    const to = target.clone().add(V(VIEWS[view]).normalize().multiplyScalar(dist));
    if (jump) { this.camera.position.copy(to); this.controls.target.copy(target); this.tween = null; return; }
    this.tween = { from: this.camera.position.clone(), to, tf: this.controls.target.clone(), tt: target, t: 0 };
  }

  private frame() {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    if (this.playing) this.t += dt;
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width && (this.canvas.width !== Math.round(width * this.renderer.getPixelRatio()) || this.canvas.height !== Math.round(height * this.renderer.getPixelRatio()))) {
      this.renderer.setSize(width, height, false); this.composer.setSize(width, height); this.camera.aspect = width / height; this.camera.updateProjectionMatrix();
      if (this.portrait !== width < height) { this.portrait = width < height; if (this.model) this.setStep(this.step, true); } // turned the phone: reframe
    }
    if (this.tween) {
      const k = Math.min(1, (this.tween.t += dt / 1.2)), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, e); this.controls.target.lerpVectors(this.tween.tf, this.tween.tt, e);
      if (k >= 1) this.tween = null;
    }
    const explode = Math.max(this.state.explode, this.view.explode) * this.radius * 0.7;
    for (const l of this.live.values()) {
      l.obj.position.copy(l.base.pos); l.obj.rotation.copy(l.base.rot); l.obj.scale.setScalar(l.base.scale);
      if (!l.part.parent && explode) l.obj.position.addScaledVector(l.dir, explode);
    }
    const on = (a: Anim3D) => !this.state.play || this.state.play.has(a.id), T = this.t;
    for (const a of this.model?.anims ?? []) {
      const l = this.live.get(a.part)!; if (!on(a) || a.kind === "flow") continue;
      const w = (2 * Math.PI * T) / a.period;
      if (a.kind === "spin") l.obj.rotation[a.axis] += T * a.speed * 2 * Math.PI;
      else if (a.kind === "swing") l.obj.rotation[a.axis] += Math.sin(w) * a.angle * DEG;
      else if (a.kind === "move" && a.to) l.obj.position.addScaledVector(V(a.to), 0.5 - 0.5 * Math.cos(w));
      else if (a.kind === "pulse") l.obj.scale.setScalar(l.base.scale * (1 + 0.12 * Math.sin(w)));
      else if (a.kind === "blink") for (const mt of l.mats) { mt.emissive.set(a.color ?? "#facc15"); mt.emissiveIntensity = Math.sin(w) > 0 ? 0.9 : 0; }
      else if (a.kind === "orbit") l.obj.position.applyAxisAngle(V(a.axis === "x" ? [1, 0, 0] : a.axis === "z" ? [0, 0, 1] : [0, 1, 0]), T * a.speed * 2 * Math.PI);
      else if (a.kind === "expand") { // a blast or ripple: grows out, thins, starts again
        const k = (T / a.period) % 1, op = l.part.opacity * (a.fade ? 1 - k * k : 1);
        l.obj.scale.setScalar(l.base.scale * (a.from + (1 - a.from) * (1 - (1 - k) ** 2)));
        for (const mt of l.mats) { mt.transparent = true; mt.opacity = op; }
        if (l.dots) l.dots.opacity = op;
      }
    }
    for (const r of this.rolls) {
      r.ball.visible = r.trail.visible = on(r.anim);
      const k = (T / r.anim.period) % 1, n = r.path.length, i = Math.min(n - 1, Math.floor(k * n));
      r.ball.position.copy(r.path[i]); r.trail.geometry.setDrawRange(0, i + 1);
    }
    const tmp = new THREE.Object3D();
    for (const f of this.flows) {
      f.mesh.visible = on(f.anim);
      for (let i = 0; i < f.anim.count; i++) {
        tmp.position.copy(f.curve.getPointAt((((T * f.anim.speed * 0.25 + i / f.anim.count) % 1) + 1) % 1)); tmp.updateMatrix(); f.mesh.setMatrixAt(i, tmp.matrix);
      }
      f.mesh.instanceMatrix.needsUpdate = true;
    }
    this.controls.update();
    this.composer.render();
    this.placeTags(width, height);
  }

  /** Name tags follow their parts on screen: the narrated ones (or all / none, as the viewer chooses). */
  private placeTags(w: number, h: number) {
    const p = new THREE.Vector3(), b = new THREE.Box3(), placed: number[][] = [];
    const first = (id: string) => (this.selected === id || this.state.highlight.has(id) ? 0 : this.state.focus.has(id) ? 1 : 2);
    for (const [id, el] of [...this.tags].sort(([a], [c]) => first(a) - first(c))) { // the narrated part's tag wins a crowded spot
      const l = this.live.get(id)!, want = this.view.labels === "all" || (this.view.labels === "auto" &&
        (this.state.highlight.has(id) || this.state.focus.has(id) || this.selected === id || (!this.state.highlight.size && !this.state.focus.size)));
      let shown = false;
      if (want && l.obj.visible) {
        b.setFromObject(l.obj); if (b.isEmpty()) l.obj.getWorldPosition(p); else { b.getCenter(p); p.y = b.max.y; }
        p.project(this.camera);
        const x = ((p.x + 1) / 2) * w, y = ((1 - p.y) / 2) * h, tw = (el.textContent?.length ?? 0) * 7 + 14;
        const r = [x - tw / 2, y - 34, x + tw / 2, y - 12];
        shown = p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05 && !placed.some((q) => r[0] < q[2] && q[0] < r[2] && r[1] < q[3] && q[1] < r[3])
          && (w >= 600 || placed.length < 5); // a phone shows at most 5 names at once
        if (shown) placed.push(r);
        if (shown) el.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, -130%)`;
      }
      el.style.display = shown ? "" : "none";
      el.classList.toggle("hl", this.state.highlight.has(id) || this.selected === id);
    }
  }

  private pick(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObject(this.root, true).find((x) => {
      let o: THREE.Object3D | null = x.object; while (o) { if (!o.visible) return false; o = o.parent; } return !(x.object.userData.fx || x.object instanceof THREE.Points || x.object instanceof THREE.Line); // moving dots and trails are not parts
    });
    this.selected = (hit?.object.userData.partId as string) ?? "";
    this.paint();
    this.onSelect(this.selected ? this.live.get(this.selected)!.part : null);
  }

  private clear() {
    this.root.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose()); } });
    this.root.clear(); this.live.clear(); this.flows = []; this.rolls = []; this.selected = "";
    for (const el of this.tags.values()) el.remove();
    this.tags.clear();
  }

  /** A still of the current view at any resolution (default 4K UHD, 3840×2160) as PNG, for slides, print or posters. */
  snapshot(width = 3840, height = 2160): Promise<Blob | null> {
    const size = this.renderer.getSize(new THREE.Vector2()), ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1); this.renderer.setSize(width, height, false); this.composer.setPixelRatio(1); this.composer.setSize(width, height);
    this.camera.aspect = width / height; this.camera.updateProjectionMatrix();
    this.composer.render();
    const done = new Promise<Blob | null>((ok) => this.canvas.toBlob(ok, "image/png"));
    this.renderer.setPixelRatio(ratio); this.renderer.setSize(size.x, size.y, false); this.composer.setPixelRatio(ratio); this.composer.setSize(size.x, size.y);
    this.camera.aspect = size.x / size.y; this.camera.updateProjectionMatrix();
    return done;
  }
  destroy() { cancelAnimationFrame(this.raf); this.clear(); this.controls.dispose(); this.composer.dispose(); this.renderer.dispose(); }
}
