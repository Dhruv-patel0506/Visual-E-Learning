import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { SceneT, CameraPoseT } from "../shared/types";
import { v3 } from "../shared/sceneSchema";
import { buildPrimitive, resetPalette, type EngineNode } from "./primitives";
import { makeLabel } from "./labels";
import { viewportAspect, type QualityProfile } from "./deviceTier";

/**
 * Transparent 3D overlay engine. One instance per player; it sits at z-index 10 above the
 * lecture layer with a fully transparent clear color, renders ONLY while open (battery on
 * phones), and interprets validated Scene JSON — never model-written code.
 */
export class OverlayEngine {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
  private controls: OrbitControls;
  private nodes = new Map<string, EngineNode>();
  private pins: THREE.Sprite[] = [];
  private root = new THREE.Group();
  private current: SceneT | null = null;
  private stepIndex = 0;
  private running = false;
  private t0 = performance.now();
  private lastFrame = performance.now();
  private elapsed = () => (performance.now() - this.t0) / 1000;
  private camTween: { from: CameraPoseT; to: CameraPoseT; t: number } | null = null;
  private ro: ResizeObserver;
  onStep?: (i: number, total: number, label: string, caption: string) => void;
  onStats?: (s: { drawCalls: number; triangles: number; fps: number }) => void;

  constructor(private host: HTMLElement, private q: QualityProfile) {
    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: q.antialias,
      powerPreference: "high-performance",
      premultipliedAlpha: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(q.dpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.canvas = this.renderer.domElement;
    this.canvas.className = "overlay-canvas";
    host.appendChild(this.canvas);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.minDistance = 2;
    this.controls.maxDistance = 40;
    this.controls.addEventListener("start", () => (this.camTween = null));

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(4, 8, 6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x88ccff, 0.6);
    rim.position.set(-6, 2, -4);
    this.scene.add(rim);
    this.scene.add(this.root);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  get stepCount() {
    return this.current?.steps.length ?? 0;
  }
  get step() {
    return this.stepIndex;
  }
  get title() {
    return this.current?.title ?? "";
  }

  /** Load (or hot-swap) a scene. Swapping keeps the overlay open — used when the model result replaces the instant local preview. */
  load(scene: SceneT) {
    this.clear();
    resetPalette();
    this.current = scene;
    for (const p of scene.primitives) {
      const n = buildPrimitive(p, this.q);
      this.nodes.set(n.id, n);
      this.root.add(n.group);
    }
    this.fitRootToView();
    this.setCamera(this.pose(scene.camera), false);
    this.goTo(0);
  }

  private pose(c: SceneT["camera"]): CameraPoseT {
    return this.frame(viewportAspect() === "9:16" ? c.mobile_9_16 : c.desktop_16_9, true);
  }

  /**
   * Model-chosen cameras are often too close or aimed off-centre. Keep the model's viewing
   * direction, but move the camera so the whole scene fits this screen's field of view.
   * Scene cameras aim at the scene's centre; step cameras keep their target and may zoom in.
   */
  private frame(p: CameraPoseT, whole: boolean): CameraPoseT {
    const sphere = new THREE.Box3().setFromObject(this.root).getBoundingSphere(new THREE.Sphere());
    if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) return p;
    const pos = new THREE.Vector3(...v3(p.position));
    const target = whole ? sphere.center.clone() : new THREE.Vector3(...v3(p.target));
    const dir = pos.clone().sub(new THREE.Vector3(...v3(p.target)));
    const modelDist = dir.length();
    if (modelDist < 1e-3) dir.set(0, 0.15, 1);
    dir.normalize();
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(this.camera.aspect, 0.1));
    const need = (sphere.radius * 0.9) / Math.sin(Math.min(vfov, hfov) / 2);
    const dist = THREE.MathUtils.clamp(modelDist, whole ? need : need * 0.55, need * 1.6);
    const camPos = target.clone().add(dir.multiplyScalar(dist));
    return { position: camPos.toArray() as [number, number, number], target: target.toArray() as [number, number, number] };
  }

  /** Safety net: if a model placed things far off-screen, scale the root so it fits. */
  private fitRootToView() {
    this.root.scale.setScalar(1);
    const box = new THREE.Box3().setFromObject(this.root);
    const size = box.getSize(new THREE.Vector3()).length();
    if (size > 26) this.root.scale.setScalar(26 / size);
  }

  goTo(i: number) {
    const s = this.current;
    if (!s || !s.steps.length) return;
    this.stepIndex = Math.max(0, Math.min(i, s.steps.length - 1));
    const step = s.steps[this.stepIndex];
    const focus = new Set(step.focus ?? []);
    const now = this.elapsed();

    // Visibility carries over across steps unless an action changes it; reset only on step 0.
    for (const n of this.nodes.values()) {
      if (this.stepIndex === 0) n.visTarget = 1;
      n.dimTarget = focus.size === 0 || focus.has(n.id) ? 1 : 0.18;
      n.setFlow?.(false);
    }
    // Replay "hide"/"reveal" from earlier steps so jumping backwards is consistent.
    for (let k = 0; k <= this.stepIndex; k++)
      for (const a of s.steps[k].animate ?? []) {
        const n = this.nodes.get(a.target);
        if (!n) continue;
        if (a.action === "hide") n.visTarget = 0;
        if (a.action === "reveal") n.visTarget = 1;
      }
    for (const a of step.animate ?? []) {
      const n = this.nodes.get(a.target);
      if (!n) continue;
      if (a.action === "pulse") n.pulseUntil = now + 2.4;
      if (a.action === "highlight") n.highlightUntil = now + 3;
      if (a.action === "dim") n.dimTarget = 0.18;
      if (a.action === "flow") n.setFlow?.(true);
      if (a.action === "descend") n.startDescent?.();
    }

    // Sprite pins (GPU labels), stacked when several target the same node.
    for (const p of this.pins) this.root.remove(p);
    this.pins = [];
    const perTarget = new Map<string, number>();
    this.root.updateMatrixWorld(true);
    for (const pin of step.pins) {
      const n = this.nodes.get(pin.target);
      if (!n) continue;
      const k = perTarget.get(pin.target) ?? 0;
      perTarget.set(pin.target, k + 1);
      const sprite = makeLabel(pin.text, { pin: true, size: 42, scale: this.q.labelScale });
      const world = n.anchor.clone().applyMatrix4(n.group.matrixWorld);
      this.root.worldToLocal(world);
      sprite.position.copy(world).add(new THREE.Vector3(0, 0.35 + k * 0.55, 0));
      this.root.add(sprite);
      this.pins.push(sprite);
    }

    if (step.camera) this.setCamera(this.frame(viewportAspect() === "9:16" ? step.camera.mobile_9_16 : step.camera.desktop_16_9, false), true);
    this.onStep?.(this.stepIndex, s.steps.length, step.label, step.caption);
  }

  next() {
    this.goTo(this.stepIndex + 1);
  }
  prev() {
    this.goTo(this.stepIndex - 1);
  }

  private setCamera(p: CameraPoseT, animate: boolean) {
    const from: CameraPoseT = {
      position: this.camera.position.toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number],
    };
    if (!animate) {
      this.camera.position.set(...v3(p.position));
      this.controls.target.set(...v3(p.target));
      this.controls.update();
      return;
    }
    this.camTween = { from, to: p, t: 0 };
  }

  resetCamera() {
    if (this.current) this.setCamera(this.pose(this.current.camera), true);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    let frames = 0;
    let acc = 0;
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      if (document.hidden) return;
      const nowMs = performance.now();
      const dt = Math.min((nowMs - this.lastFrame) / 1000, 0.05);
      this.lastFrame = nowMs;
      const t = this.elapsed();
      this.tick(t, dt);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      frames++;
      acc += dt;
      if (acc > 1) {
        const info = this.renderer.info.render;
        this.onStats?.({ drawCalls: info.calls, triangles: info.triangles, fps: Math.round(frames / acc) });
        frames = 0;
        acc = 0;
      }
    };
    loop();
  }

  stop() {
    this.running = false;
  }

  private tick(t: number, dt: number) {
    if (this.camTween) {
      const tw = this.camTween;
      tw.t = Math.min(1, tw.t + dt / 0.9);
      const e = 1 - Math.pow(1 - tw.t, 3);
      const lerp = (a: number[], b: number[]) => v3(v3(a).map((v, i) => v + ((b[i] ?? 0) - v) * e));
      this.camera.position.set(...lerp(tw.from.position, tw.to.position));
      this.controls.target.set(...lerp(tw.from.target, tw.to.target));
      if (tw.t >= 1) this.camTween = null;
    }
    for (const n of this.nodes.values()) {
      n.vis += (n.visTarget - n.vis) * Math.min(1, dt * 6);
      n.dim += (n.dimTarget - n.dim) * Math.min(1, dt * 6);
      const o = n.vis * n.dim;
      for (const { m, base } of n.materials) m.opacity = base * o;
      n.group.visible = n.vis > 0.01;
      const pulse = t < n.pulseUntil ? 1 + Math.sin(t * 9) * 0.06 : 1;
      n.group.scale.setScalar(pulse);
      if (t < n.highlightUntil) {
        for (const { m } of n.materials) {
          const sm = m as unknown as THREE.MeshStandardMaterial;
          if (sm.emissiveIntensity !== undefined) sm.emissiveIntensity = 1 + Math.sin(t * 6) * 0.6;
        }
      }
      n.update?.(t, dt);
    }
  }

  resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Portrait: widen FOV a bit so side-by-side structures don't clip.
    this.camera.fov = w < h ? 58 : 45;
    this.camera.updateProjectionMatrix();
  }

  private clear() {
    for (const p of this.pins) this.root.remove(p);
    this.pins = [];
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((mm) => mm.dispose());
    });
    this.root.clear();
    this.nodes.clear();
    this.current = null;
  }

  dispose() {
    this.stop();
    this.clear();
    this.ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
