import * as THREE from "three";

/**
 * SpatialSpriteLabel — text rendered into a canvas texture on a THREE.Sprite.
 * No DOM nodes live in 3D space, so labels stay locked at 60 fps during pinch/orbit on
 * iOS WKWebView and Android WebView. (For very large label counts, swap the canvas for
 * troika-three-text SDF glyphs — same API.)
 */
const cache = new Map<string, THREE.CanvasTexture>();

export function makeLabel(
  text: string,
  opts: { color?: string; bg?: string; size?: number; scale?: number; pin?: boolean } = {},
): THREE.Sprite {
  const { color = "#e9f5ff", bg = "rgba(10,16,30,0.82)", size = 44, scale = 1, pin = false } = opts;
  const key = `${text}|${color}|${bg}|${size}|${pin}`;
  let tex = cache.get(key);
  if (!tex) {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    const font = `600 ${size}px Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
    ctx.font = font;
    const padX = size * 0.6;
    const w = Math.ceil(ctx.measureText(text).width + padX * 2);
    const h = Math.ceil(size * 1.7);
    c.width = w;
    c.height = h;
    ctx.font = font;
    ctx.fillStyle = bg;
    const r = h / 2;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.fill();
    if (pin) {
      ctx.strokeStyle = "rgba(255,209,102,0.95)";
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    ctx.fillText(text, padX, h / 2 + 2);
    tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    cache.set(key, tex);
  }
  const img = tex.image as HTMLCanvasElement;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
  const sprite = new THREE.Sprite(mat);
  const worldH = 0.42 * scale;
  sprite.scale.set((worldH * img.width) / img.height, worldH, 1);
  sprite.renderOrder = 999;
  return sprite;
}

/** Small numeric label used inside tensor cells. */
export function makeCellText(text: string, scale = 1): THREE.Sprite {
  const s = makeLabel(text, { bg: "rgba(0,0,0,0)", size: 40, scale: 0.75 * scale });
  return s;
}
