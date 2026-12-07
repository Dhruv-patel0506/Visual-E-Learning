// Saves the board to this device: a PNG (board + 3D overlay frame + ink) and a JSON file with the same data, which
// can be reopened later. Nothing is uploaded; the files go to the browser's downloads folder.
import type { SceneState } from "../../shared/scene.ts";
import type { Stroke } from "../../shared/ink.ts";
import type { Overlay } from "../../shared/overlay.ts";
import { SceneRenderer } from "./renderer/SceneRenderer.ts";
import { drawStroke } from "./ink.ts";

const FONT_CSS = `.board-text{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;dominant-baseline:middle}
.board-text.mono{font-family:ui-monospace,Menlo,Consolas,monospace;white-space:pre;font-weight:500}`;

export function download(blob: Blob, name: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** The board as an SVG string, rendered from data (works after the live board has gone from the screen). */
function boardSvg(scene: SceneState): string {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 1000 600"); svg.setAttribute("width", "1000"); svg.setAttribute("height", "600");
  svg.style.cssText = "position:fixed;left:-20000px;top:0"; // laid out (text needs measuring) but off screen
  document.body.appendChild(svg);
  const r = new SceneRenderer(svg);
  try {
    r.load(scene);
    const style = document.createElementNS("http://www.w3.org/2000/svg", "style"); style.textContent = FONT_CSS; svg.prepend(style);
    svg.removeAttribute("style"); svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    return new XMLSerializer().serializeToString(svg);
  } finally { r.destroy(); svg.remove(); }
}

export async function saveBoard(o: { subject: string; scene: SceneState; ink: Stroke[]; overlay: Overlay | null; overlayCanvas?: HTMLCanvasElement | null }) {
  const name = `liveboard-${(o.subject || "lesson").replace(/[^\w-]+/g, "-").toLowerCase().slice(0, 40)}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
  download(new Blob([JSON.stringify({ format: "liveboard-board/1", savedAt: new Date().toISOString(), subject: o.subject, scene: o.scene, ink: o.ink, overlay: o.overlay }, null, 1)],
    { type: "application/json" }), `${name}.json`);
  const c = document.createElement("canvas"); c.width = 2000; c.height = 1200;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height);
  try { ctx.drawImage(await svgImage(boardSvg(o.scene)), 0, 0, c.width, c.height); } catch { /* still save the 3D frame and ink */ }
  if (o.overlay && o.overlayCanvas?.width) ctx.drawImage(o.overlayCanvas, 0, 0, c.width, c.height);
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  for (const s of o.ink) drawStroke(ctx, s);
  const png = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (png) download(png, `${name}.png`);
}

/** An SVG string as an image. A data: URL, because the page's CSP allows data: images but not blob: ones. */
async function svgImage(svg: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  return img;
}

const SKETCH_CSS = `svg{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}.hand{font-family:"Segoe Print","Bradley Hand","Comic Sans MS","Chalkboard SE",cursive}
.mono{font-family:ui-monospace,Menlo,Consolas,monospace}`;
/** A live explainer drawing (an <svg> on screen) as a PNG at any size: 3840 px wide by default (4K). */
export async function sketchPng(svg: SVGSVGElement, width = 3840): Promise<Blob | null> {
  const clone = svg.cloneNode(true) as SVGSVGElement, [, , vw, vh] = svg.getAttribute("viewBox")!.split(" ").map(Number);
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style"); style.textContent = SKETCH_CSS; clone.prepend(style);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg"); clone.setAttribute("width", String(vw)); clone.setAttribute("height", String(vh));
  const c = document.createElement("canvas"); c.width = width; c.height = Math.round((width * vh) / vw);
  c.getContext("2d")!.drawImage(await svgImage(new XMLSerializer().serializeToString(clone)), 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}
