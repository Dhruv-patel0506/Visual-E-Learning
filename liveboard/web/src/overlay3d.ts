// Builds and animates a 3D overlay with Three.js (loaded only when an overlay is shown). Everything created here is
// disposed when the overlay changes, so a long lesson doesn't leak GPU memory.
import * as THREE from "three";
import type { Overlay, Primitive } from "../../shared/overlay.ts";
import { PALETTE } from "../../shared/draw.ts";

const STAGE = { x: 2.3, y: 1.25, z: 1 }; // unit stage -> world units (the board is 5:3)

function labelSprite(text: string, color: string): THREE.Sprite {
  const c = document.createElement("canvas"), ctx = c.getContext("2d")!, px = 44;
  ctx.font = `600 ${px}px system-ui, sans-serif`;
  c.width = Math.ceil(ctx.measureText(text).width) + 28; c.height = px + 24;
  ctx.font = `600 ${px}px system-ui, sans-serif`;
  ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.beginPath(); ctx.roundRect(0, 0, c.width, c.height, 14); ctx.fill();
  ctx.fillStyle = color; ctx.textBaseline = "middle"; ctx.fillText(text, 14, c.height / 2 + 2); // textual only: no markup
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const h = 0.16; s.scale.set((h * c.width) / c.height, h, 1); s.renderOrder = 10;
  return s;
}

/** Half width and half height of a shape on screen (world units), for label placement and arrow ends. */
function extent(p: Primitive): [number, number] {
  const s = p.size;
  switch (p.shape) {
    case "node": return [s * 0.9, s * 0.4];
    case "stack": return [s * 0.8, s * 0.55];
    case "torus": return [s / 2 + s / 7, s / 2 + s / 7];
    case "label": return [0.3, 0.08];
    default: return [s / 2, s / 2];
  }
}

/** `beside`: put the label next to the shape instead of below it ("right" or "left": away from its arrows), because an
 *  arrow leaves it at an angle and a label below would sit on that arrow. */
function mesh(p: Primitive, beside: "" | "left" | "right"): THREE.Object3D {
  const color = PALETTE[p.color], mat = () => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.1, transparent: true, opacity: 0.92 });
  const s = p.size, g = new THREE.Group();
  switch (p.shape) {
    case "box": g.add(new THREE.Mesh(new THREE.BoxGeometry(s, s, s), mat())); break;
    case "sphere": g.add(new THREE.Mesh(new THREE.SphereGeometry(s / 2, 32, 16), mat())); break;
    case "cylinder": g.add(new THREE.Mesh(new THREE.CylinderGeometry(s / 2, s / 2, s, 32), mat())); break;
    case "cone": g.add(new THREE.Mesh(new THREE.ConeGeometry(s / 2, s, 32), mat())); break;
    case "torus": g.add(new THREE.Mesh(new THREE.TorusGeometry(s / 2, s / 7, 16, 48), mat())); break;
    case "node": g.add(new THREE.Mesh(new THREE.BoxGeometry(s * 1.8, s * 0.8, s * 0.5), mat())); break;
    case "stack": {
      const n = p.layers ?? 3, h = s / n * 0.8;
      for (let i = 0; i < n; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(s * 1.6, h, s), mat()); m.position.y = (i - (n - 1) / 2) * h * 1.25; g.add(m); }
      break;
    }
  }
  if (p.label) {
    const l = labelSprite(p.label, "#111827"), [hw, hh] = extent(p);
    if (p.shape === "label") { /* the label is the shape */ }
    else if (beside === "right") { l.center.set(0, 0.5); l.position.x = hw + 0.08; }
    else if (beside === "left") { l.center.set(1, 0.5); l.position.x = -(hw + 0.08); }
    else l.position.y = -(hh + 0.12);
    g.add(l);
  }
  g.position.set(p.x * STAGE.x, p.y * STAGE.y, p.z * STAGE.z);
  g.userData = { base: g.position.clone(), animate: p.animate, phase: Math.random() * Math.PI * 2 };
  return g;
}

/** Distance from a shape's centre to its edge along a direction (so arrows start and end at the edge). */
function edge(p: Primitive, d: THREE.Vector3): number {
  const [hw, hh] = extent(p), ax = Math.abs(d.x) || 1e-6, ay = Math.abs(d.y) || 1e-6;
  return Math.min(hw / ax, hh / ay) + 0.04;
}

function arrow(a: Primitive, b: Primitive, from: THREE.Vector3, to: THREE.Vector3, hex: string): THREE.Object3D {
  const unit = to.clone().sub(from).normalize(), start = edge(a, unit), end = edge(b, unit);
  const dir = to.clone().sub(from), len = Math.max(0.14, dir.length() - start - end), g = new THREE.Group();
  // drawn over labels (and shapes) so a label can never hide the flow
  const m = new THREE.MeshBasicMaterial({ color: hex, depthTest: false });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, Math.max(0.01, len - 0.12), 12), m); shaft.position.y = (len - 0.12) / 2;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.12, 16), m); head.position.y = len - 0.06;
  shaft.renderOrder = head.renderOrder = 20;
  g.add(shaft, head);
  g.position.copy(from.clone().add(unit.clone().multiplyScalar(start)));
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return g;
}

export class OverlayScene {
  private renderer: THREE.WebGLRenderer; private scene = new THREE.Scene(); private camera = new THREE.PerspectiveCamera(40, 5 / 3, 0.1, 50);
  private root = new THREE.Group(); private frame = 0; private still: boolean; private drag = { yaw: 0, pitch: 0 };
  constructor(canvas: HTMLCanvasElement) {
    // preserveDrawingBuffer: so "Save board" can copy the current 3D frame into the saved image
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.camera.position.set(0, 0.4, 5.2); this.camera.lookAt(0, 0, 0);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(2, 3, 4); this.scene.add(sun, this.root);
    this.still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = (t: number) => { this.animate(t / 1000); this.renderer.render(this.scene, this.camera); this.frame = requestAnimationFrame(tick); };
    this.frame = requestAnimationFrame(tick);
  }
  resize(w: number, h: number) { this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  rotate(dx: number, dy: number) { this.drag.yaw += dx * 0.01; this.drag.pitch = Math.max(-0.6, Math.min(0.6, this.drag.pitch + dy * 0.01)); }

  show(o: Overlay | null) {
    this.clear();
    if (!o) return;
    const prim = new Map(o.primitives.map((p) => [p.id, p])), byId = new Map<string, THREE.Object3D>();
    // For each shape: does an arrow leave it at an angle (not flat), and which way do its arrows point overall?
    const steep = new Set<string>(), pull = new Map<string, number>();
    for (const p of o.primitives) if (p.shape === "arrow") {
      const a = prim.get(p.from!)!, b = prim.get(p.to!)!, dx = (b.x - a.x) * STAGE.x, dy = (b.y - a.y) * STAGE.y;
      if (Math.abs(dy) > 0.45 * Math.abs(dx)) { steep.add(a.id); steep.add(b.id); }
      pull.set(a.id, (pull.get(a.id) ?? 0) + dx); pull.set(b.id, (pull.get(b.id) ?? 0) - dx);
    }
    const side = (id: string) => (!steep.has(id) ? "" : (pull.get(id) ?? 0) > 0.01 ? "left" : "right");
    for (const p of o.primitives) if (p.shape !== "arrow") { const m = mesh(p, side(p.id)); byId.set(p.id, m); this.root.add(m); }
    for (const p of o.primitives) if (p.shape === "arrow")
      this.root.add(arrow(prim.get(p.from!)!, prim.get(p.to!)!, byId.get(p.from!)!.position, byId.get(p.to!)!.position, PALETTE[p.color]));
  }

  private animate(t: number) {
    this.root.rotation.y = this.drag.yaw + (this.still ? 0 : Math.sin(t * 0.3) * 0.25); // a gentle sway shows depth
    this.root.rotation.x = this.drag.pitch;
    if (this.still) return;
    for (const o of this.root.children) {
      const { base, animate, phase } = o.userData as { base?: THREE.Vector3; animate?: string; phase: number };
      if (!base) continue;
      if (animate === "spin") o.rotation.y = t * 1.2;
      else if (animate === "pulse") o.scale.setScalar(1 + 0.1 * Math.sin(t * 3 + phase));
      else if (animate === "float") o.position.y = base.y + 0.08 * Math.sin(t * 1.5 + phase);
      else if (animate === "orbit") o.position.set(base.x * Math.cos(t * 0.6) - base.z * Math.sin(t * 0.6), base.y, base.x * Math.sin(t * 0.6) + base.z * Math.cos(t * 0.6));
    }
  }

  private clear() {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const mat of ([] as THREE.Material[]).concat(m.material ?? [])) { (mat as THREE.SpriteMaterial).map?.dispose(); mat.dispose(); }
    });
    this.root.clear();
  }
  destroy() { cancelAnimationFrame(this.frame); this.clear(); this.renderer.dispose(); }
}
