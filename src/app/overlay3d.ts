import type { SceneT, LiveOverlayRequestT } from "../shared/types";
import { api, backend, engines } from "./api";
import { detectTierSafe, viewport } from "./device";
import { esc, icon, toast } from "./ui";

/**
 * The HeyClicky-style layer: a transparent 3D canvas that floats over whatever is on screen
 * (lesson, whiteboard, practice). There are no prebuilt scenes: every scene is generated at
 * runtime by the server's API-key engines (Gemini / Qwen first, Claude and GPT Sol as fallbacks).
 */
let layer: HTMLElement | null = null;
let engine: import("../engine/OverlayEngine").OverlayEngine | null = null;
let reqSeq = 0;

export const OFFLINE_3D =
  "3D views are generated live by your AI engine (Gemini, Qwen, Claude or GPT Sol). Connect the CourseCanvas server with an API key to see them.";

/** Short label for the engine that will build the next scene. */
export function engineLabel(route: "live" | "lesson" = "live") {
  const e = engines();
  return (route === "lesson" ? e?.lesson_scene_engines[0] : e?.scene_engines[0]) ?? "your AI engine";
}

async function ensure() {
  if (layer && engine) return { layer, engine };
  const [{ OverlayEngine }, { detectTier }] = await Promise.all([import("../engine/OverlayEngine"), import("../engine/deviceTier")]);
  layer = document.createElement("div");
  layer.className = "ov3d";
  layer.innerHTML = `
    <div class="ov3d-host"></div>
    <div class="ov3d-wait" hidden><div class="spinner"></div><span></span></div>
    <div class="ov3d-top"><span class="ov3d-badge">${icon("cube", 16)} <b class="ov3d-title"></b> <em class="ov3d-src"></em></span>
      <button class="icon-btn" data-close aria-label="Close 3D overlay (Esc)">${icon("close")}</button></div>
    <div class="ov3d-bottom"><button class="ghost sm" data-prev>${icon("prev", 14)} Back</button><div class="ov3d-cap" aria-live="polite"></div><button class="ghost sm" data-next>Next ${icon("next", 14)}</button><button class="ghost sm" data-reset>Reset view</button></div>`;
  document.body.appendChild(layer);
  engine = new OverlayEngine(layer.querySelector(".ov3d-host")!, detectTier());
  const cap = layer.querySelector<HTMLElement>(".ov3d-cap")!;
  engine.onStep = (i, n, label, caption) => (cap.innerHTML = `<b>${i + 1}/${n} · ${esc(label)}</b><span>${esc(caption)}</span>`);
  layer.querySelector("[data-close]")!.addEventListener("click", close3D);
  layer.querySelector("[data-prev]")!.addEventListener("click", () => engine?.prev());
  layer.querySelector("[data-next]")!.addEventListener("click", () => engine?.next());
  layer.querySelector("[data-reset]")!.addEventListener("click", () => engine?.resetCamera());
  return { layer, engine };
}

export const is3DOpen = () => !!layer?.classList.contains("open");

function waiting(text: string | null) {
  const w = layer?.querySelector<HTMLElement>(".ov3d-wait");
  if (!w) return;
  w.hidden = text === null;
  if (text) w.querySelector("span")!.textContent = text;
}

export async function open3D(scene: SceneT, source = "lesson") {
  try {
    const { layer, engine } = await ensure();
    waiting(null);
    layer.querySelector(".ov3d-title")!.textContent = scene.title;
    layer.querySelector(".ov3d-src")!.textContent = source;
    engine.load(scene);
    engine.goTo(0);
    engine.start();
    layer.classList.add("open");
    document.body.classList.add("has-ov3d");
  } catch (e) {
    toast(`3D isn't available on this device: ${(e as Error).message}`);
  }
}

export function close3D() {
  reqSeq++;
  layer?.classList.remove("open");
  document.body.classList.remove("has-ov3d");
  engine?.stop();
}

export function step3D(d: 1 | -1) {
  if (!is3DOpen()) return false;
  d > 0 ? engine?.next() : engine?.prev();
  return true;
}

/** Opens the overlay in a "building" state, then shows whatever the engine returns. */
async function build(title: string, fetcher: (signal: AbortSignal) => Promise<{ scene: SceneT; engine: string; ms?: number; cached?: boolean }>, timeoutMs = 50_000) {
  if ((await backend()) === null) return void toast(OFFLINE_3D, 5000);
  const seq = ++reqSeq;
  try {
    const { layer, engine } = await ensure();
    engine.stop();
    layer.querySelector(".ov3d-title")!.textContent = title;
    layer.querySelector(".ov3d-src")!.textContent = "";
    layer.querySelector(".ov3d-cap")!.textContent = "";
    waiting(`Building 3D with ${engineLabel()}…`);
    layer.classList.add("open");
    document.body.classList.add("has-ov3d");
  } catch (e) {
    return void toast(`3D isn't available on this device: ${(e as Error).message}`);
  }
  try {
    const r = await fetcher(AbortSignal.timeout(timeoutMs));
    if (seq !== reqSeq) return;
    await open3D(r.scene, r.cached ? `by ${r.engine} · saved` : `by ${r.engine}${r.ms ? ` in ${(r.ms / 1000).toFixed(1)} s` : ""}`);
  } catch (e) {
    if (seq !== reqSeq) return;
    close3D();
    toast(`Couldn't build the 3D view: ${(e as Error).message}`, 6000);
  }
}

/** X / "Show in 3D": a free-form request, compiled live by the API engine. */
export function ask3D(req: LiveOverlayRequestT) {
  return build(req.request || req.teacher_context_summary || "3D view", (signal) => api.live(req, signal));
}

/** A lesson's 3D segment, fullscreen. Shares the server cache with the inline view. */
export function openSegment3D(lessonId: string, index: number, title: string) {
  return build(title, (signal) => api.scene({ lessonId, index, aspect: viewport(), tier: detectTierSafe() }, signal), 120_000);
}
