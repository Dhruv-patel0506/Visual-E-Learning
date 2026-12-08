import type { SegmentT } from "../../shared/lessonSchema";
import type { SceneT } from "../../shared/types";
import { esc, icon, copyText } from "../ui";
import { highlight } from "./highlight";
import { renderTemplate, wireTemplates } from "./template";
import { evaluate, fmt } from "../calc";
import { api, backend } from "../api";
import { detectTierSafe, viewport } from "../device";
import { OFFLINE_3D, engineLabel } from "../overlay3d";

/**
 * Each lesson segment becomes an animated "scene". The player drives it beat by beat
 * (one beat per narration line), so visuals reveal in sync with what is being said,
 * like an explainer video, but every frame stays interactive.
 */
export interface StageScene {
  el: HTMLElement;
  beat(i: number, n: number): void;
  /** Current visible code (for the tutor and the 3D compiler). */
  code?: () => string;
  dispose?(): void;
}

const portion = (i: number, n: number, len: number) => Math.min(len, Math.max(1, Math.ceil(((i + 1) / Math.max(1, n)) * len)));

function div(cls: string, html: string) {
  const el = document.createElement("div");
  el.className = `scene ${cls}`;
  el.innerHTML = html;
  return el;
}

export function buildScene(seg: SegmentT, ctx: { accent: string; accent2: string; lessonId: string; index: number; onOpen3D?: (scene: SceneT, title: string) => void }): StageScene {
  switch (seg.kind) {
    case "hook": {
      const el = div("s-hook", `
        <div class="kicker">${icon("spark", 16)} Real-world case</div>
        <h2>${esc(seg.title)}</h2>
        <p class="story">${esc(seg.story)}</p>
        <div class="stats">${seg.stats.map((s, i) => `<div class="stat" data-i="${i}"><b>${esc(s.value)}</b><span>${esc(s.label)}</span></div>`).join("")}</div>`);
      const stats = [...el.querySelectorAll<HTMLElement>(".stat")];
      return { el, beat: (i, n) => stats.forEach((s, k) => s.classList.toggle("on", k < portion(i, n, stats.length))) };
    }
    case "concept": {
      const el = div(`s-concept v-${seg.visual}`, `
        <div class="kicker">${icon("layers", 16)} Concept</div>
        <h2>${esc(seg.title)}</h2>
        <ol class="points">${seg.points.map((p, i) => `<li data-i="${i}"><span class="num">${i + 1}</span><div><b>${esc(p.head)}</b><p>${esc(p.body)}</p></div></li>`).join("")}</ol>`);
      const pts = [...el.querySelectorAll<HTMLElement>(".points li")];
      return {
        el,
        beat(i, n) {
          const k = portion(i, n, pts.length);
          pts.forEach((p, j) => {
            p.classList.toggle("on", j < k);
            p.classList.toggle("now", j === k - 1);
          });
        },
      };
    }
    case "code": {
      const lines = highlight(seg.code, seg.language);
      const el = div("s-code", `
        <div class="kicker">${icon("text", 16)} Code walkthrough <span class="lang">${esc(seg.language)}</span>${seg.verified ? `<span class="verified" title="This code was executed and its output checked">${icon("check", 14)} verified run</span>` : ""}</div>
        <h2>${esc(seg.title)}</h2>
        <div class="code-grid">
          <div class="editor">
            <div class="editor-bar"><i></i><i></i><i></i><button class="ghost sm" data-copy>${icon("copy", 14)} Copy</button></div>
            <pre class="code"><code>${lines.map((l, k) => `<span class="ln" data-ln="${k + 1}"><em>${k + 1}</em>${l || " "}</span>`).join("")}</code></pre>
          </div>
          <div class="explain">
            <ol class="walk">${seg.walkthrough.map((w, k) => `<li data-k="${k}"><span class="range">L${w.lines[0]}${w.lines.length > 1 ? `–${w.lines[w.lines.length - 1]}` : ""}</span>${esc(w.explain)}</li>`).join("")}</ol>
            <div class="terminal"><div class="term-bar">output</div><pre>${esc(seg.output)}</pre></div>
          </div>
        </div>`);
      const lnEls = [...el.querySelectorAll<HTMLElement>(".ln")];
      const walk = [...el.querySelectorAll<HTMLElement>(".walk li")];
      const term = el.querySelector<HTMLElement>(".terminal")!;
      const focus = (k: number) => {
        const w = seg.walkthrough[k];
        if (!w) return;
        const [a, b] = [w.lines[0], w.lines[w.lines.length - 1]];
        lnEls.forEach((l, j) => {
          l.classList.toggle("hot", j + 1 >= a && j + 1 <= b);
          l.classList.toggle("dim", !(j + 1 >= a && j + 1 <= b));
        });
        walk.forEach((x, j) => x.classList.toggle("on", j === k));
        walk[k].scrollIntoView({ block: "nearest", behavior: "smooth" });
        el.querySelector(`.ln[data-ln="${a}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      };
      walk.forEach((w, k) => w.addEventListener("click", () => focus(k)));
      el.querySelector("[data-copy]")!.addEventListener("click", () => copyText(seg.code));
      return {
        el,
        code: () => seg.code,
        beat(i, n) {
          const k = portion(i, n, seg.walkthrough.length) - 1;
          // typing reveal: lines up to the end of the current walkthrough block
          const upto = Math.max(...seg.walkthrough.slice(0, k + 1).flatMap((w) => w.lines), 0);
          lnEls.forEach((l, j) => l.classList.toggle("typed", j + 1 <= (i === n - 1 ? lnEls.length : Math.max(upto, 1))));
          focus(k);
          term.classList.toggle("on", i === n - 1);
        },
      };
    }
    case "compare": {
      const side = (s: typeof seg.left, cls: string) => `<div class="side ${cls}"><h3>${esc(s.label)}</h3><p>${esc(s.body)}</p>${s.code ? `<pre class="code mini"><code>${highlight(s.code, "python").join("\n")}</code></pre>` : ""}</div>`;
      const el = div("s-compare", `
        <div class="kicker">${icon("grid", 16)} Compare</div>
        <h2>${esc(seg.title)}</h2>
        <div class="vs">${side(seg.left, "l")}<div class="vs-badge">vs</div>${side(seg.right, "r")}</div>
        <div class="verdict">${icon("check", 18)} ${esc(seg.verdict)}</div>`);
      return { el, beat: (i, n) => el.setAttribute("data-beat", String(i === n - 1 ? 2 : i === 0 ? 0 : 1)) };
    }
    case "system": {
      const W = 1000, H = 560;
      const nodeW = (label: string) => Math.max(120, label.length * 9 + 36);
      // keep every node fully inside the stage whatever coordinates the lesson gave
      const pos = new Map(seg.nodes.map((nd) => {
        const half = nodeW(nd.label) / 2 + 8;
        return [nd.id, { x: Math.min(W - half, Math.max(half, (nd.x / 100) * W)), y: Math.min(H - 40, Math.max(40, (nd.y / 100) * H)) }];
      }));
      const paths = seg.edges.map((e, k) => {
        const a = pos.get(e.from), b = pos.get(e.to);
        if (!a || !b) return "";
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - 24;
        return `<g class="edge" data-from="${esc(e.from)}" data-to="${esc(e.to)}"><path id="e-${k}" d="M${a.x},${a.y} Q${mx},${my} ${b.x},${b.y}"/>${e.label ? `<text x="${mx}" y="${my - 4}">${esc(e.label)}</text>` : ""}</g>`;
      });
      const nodes = seg.nodes.map((nd) => {
        const p = pos.get(nd.id)!;
        const w = nodeW(nd.label);
        return `<g class="node role-${nd.role}" data-id="${esc(nd.id)}" transform="translate(${p.x} ${p.y})">
          <rect x="${-w / 2}" y="-30" width="${w}" height="60" rx="${nd.role === "store" ? 26 : 14}"/>
          <text class="role" y="-8">${nd.role}</text><text y="14">${esc(nd.label)}</text></g>`;
      });
      const el = div("s-system", `
        <div class="kicker">${icon("flow", 16)} System design</div>
        <h2>${esc(seg.title)}</h2>
        <div class="sys-wrap"><svg viewBox="0 0 ${W} ${H}" class="sys"><g class="edges">${paths.join("")}</g><g class="packets"></g><g class="nodes">${nodes.join("")}</g></svg></div>
        <div class="sys-steps">${seg.steps.map((s, k) => `<button class="sys-step" data-k="${k}"><span>${k + 1}</span>${esc(s.explain)}</button>`).join("")}</div>`);
      const svg = el.querySelector("svg")!;
      const packets = el.querySelector(".packets")!;
      const stepBtns = [...el.querySelectorAll<HTMLElement>(".sys-step")];
      const show = (k: number) => {
        const f = new Set(seg.steps[k]?.focus ?? []);
        svg.querySelectorAll<SVGGElement>(".node").forEach((g) => g.classList.toggle("focus", f.has(g.dataset.id!)));
        let html = "";
        svg.querySelectorAll<SVGGElement>(".edge").forEach((g) => {
          const on = f.has(g.dataset.from!) || f.has(g.dataset.to!);
          g.classList.toggle("on", on);
          const id = g.querySelector("path")!.id;
          if (on) for (let p = 0; p < 3; p++) html += `<circle r="7" class="packet"><animateMotion dur="1.8s" begin="${p * 0.6}s" repeatCount="indefinite" rotate="auto"><mpath href="#${id}"/></animateMotion></circle>`;
        });
        packets.innerHTML = html;
        stepBtns.forEach((b, j) => b.classList.toggle("on", j === k));
      };
      stepBtns.forEach((b, k) => b.addEventListener("click", () => show(k)));
      return { el, beat: (i, n) => show(portion(i, n, seg.steps.length) - 1) };
    }
    case "template": {
      const el = div("s-template", `
        <div class="kicker">${icon("wand", 16)} Design templates <span class="muted">· click any text to edit · change the palette to test it</span></div>
        <h2>${esc(seg.title)}</h2>
        <div class="tpl-row">${seg.templates.map((t, k) => renderTemplate(t, k)).join("")}</div>`);
      wireTemplates(el);
      const cards = [...el.querySelectorAll<HTMLElement>(".tpl-card")];
      return { el, beat: (i, n) => cards.forEach((c, k) => c.classList.toggle("on", k < portion(i, n, cards.length))) };
    }
    case "calc": {
      const el = div("s-calc", `
        <div class="kicker">${icon("grid", 16)} Interactive model <span class="muted">· change any input</span></div>
        <h2>${esc(seg.title)}</h2>
        <div class="calc">
          <div class="inputs">${seg.inputs.map((x) => `<label><span>${esc(x.label)}${x.unit ? ` <em>${esc(x.unit)}</em>` : ""}</span><input type="number" inputmode="decimal" data-id="${esc(x.id)}" value="${x.value}" step="${x.step ?? "any"}"/></label>`).join("")}</div>
          <div class="outputs">${seg.outputs.map((o, k) => `<div class="out" data-k="${k}"><span>${esc(o.label)}</span><b>—</b>${o.good_if ? `<small>${esc(o.good_if)}</small>` : ""}<code>${esc(o.formula)}</code></div>`).join("")}</div>
        </div>`);
      const inputs = [...el.querySelectorAll<HTMLInputElement>("input")];
      const outs = [...el.querySelectorAll<HTMLElement>(".out")];
      const run = () => {
        const vars = Object.fromEntries(inputs.map((x) => [x.dataset.id!, Number(x.value)]));
        seg.outputs.forEach((o, k) => {
          let txt: string;
          try {
            txt = fmt(evaluate(o.formula, vars), o.digits ?? 2, o.unit);
          } catch (e) {
            txt = (e as Error).message;
          }
          const b = outs[k].querySelector("b")!;
          if (b.textContent !== txt) {
            b.textContent = txt;
            b.classList.remove("flash");
            void b.offsetWidth;
            b.classList.add("flash");
          }
        });
      };
      inputs.forEach((x) => x.addEventListener("input", run));
      run();
      return { el, beat: (i, n) => outs.forEach((o, k) => o.classList.toggle("on", k < portion(i, n, outs.length))) };
    }
    case "overlay3d": {
      // No prebuilt scene: the lesson only carries a brief. The server's API engine
      // chain (Qwen / Gemini → Claude → GPT Sol) builds the scene now, for this device's shape and tier.
      const el = div("s-3d", `
        <div class="kicker">${icon("cube", 16)} 3D view <span class="muted">· drag to rotate · pinch/scroll to zoom</span></div>
        <h2>${esc(seg.title)}</h2>
        <p class="why3d">${esc(seg.why_3d)}</p>
        <div class="three-host"><div class="three-loading"><div class="spinner"></div><p>Connecting to the 3D engine…</p></div></div>
        <div class="three-bar"><button class="ghost sm" data-prev>${icon("prev", 14)}</button><span class="three-cap"></span><button class="ghost sm" data-next>${icon("next", 14)}</button><button class="ghost sm" data-regen title="Ask the engine for a fresh scene">Rebuild</button><button class="ghost sm" data-full>${icon("cube", 14)} Fullscreen overlay</button></div>`);
      const host = el.querySelector<HTMLElement>(".three-host")!;
      const cap = el.querySelector<HTMLElement>(".three-cap")!;
      const full = el.querySelector<HTMLButtonElement>("[data-full]")!;
      const regen = el.querySelector<HTMLButtonElement>("[data-regen]")!;
      let engine: import("../../engine/OverlayEngine").OverlayEngine | null = null;
      let scene: SceneT | null = null;
      let beatAt: [number, number] = [0, 1];
      let disposed = false;
      const ac = new AbortController();
      const loading = (html: string) => {
        let l = host.querySelector<HTMLElement>(".three-loading");
        if (!l) host.append((l = Object.assign(document.createElement("div"), { className: "three-loading" })));
        l.innerHTML = html;
      };
      full.disabled = regen.disabled = true;
      const load = async (fresh = false) => {
        full.disabled = regen.disabled = true;
        if ((await backend()) === null) {
          return loading(`${icon("cube", 28)}<p>${esc(OFFLINE_3D)}</p><p class="brief">What it will show: ${esc(seg.brief)}</p>`);
        }
        loading(`<div class="spinner"></div><p>Building 3D with <b>${esc(engineLabel("lesson"))}</b>… (first build can take up to a minute; it's saved after)</p>`);
        try {
          const r = await api.scene({ lessonId: ctx.lessonId, index: ctx.index, aspect: viewport(), tier: detectTierSafe(), fresh }, ac.signal);
          if (disposed) return;
          const [{ OverlayEngine }, { detectTier }] = await Promise.all([import("../../engine/OverlayEngine"), import("../../engine/deviceTier")]);
          if (disposed) return;
          scene = r.scene;
          if (!engine) {
            engine = new OverlayEngine(host, detectTier());
            engine.onStep = (i, n, label, caption) => (cap.innerHTML = `<b>${i + 1}/${n} · ${esc(label)}</b> ${esc(caption)}`);
          }
          engine.load(scene);
          engine.start();
          engine.goTo(portion(beatAt[0], beatAt[1], scene.steps.length) - 1);
          host.querySelector(".three-loading")?.remove();
          el.querySelector(".kicker .muted")!.textContent = `· by ${r.engine} · drag to rotate · pinch/scroll to zoom`;
          full.disabled = regen.disabled = false;
        } catch (e) {
          if (disposed) return;
          regen.disabled = false;
          loading(`${icon("cube", 28)}<p>Couldn't build this 3D view: ${esc((e as Error).message)}</p><p class="brief">What it shows: ${esc(seg.brief)}</p>`);
        }
      };
      void load();
      el.querySelector("[data-prev]")!.addEventListener("click", () => engine?.prev());
      el.querySelector("[data-next]")!.addEventListener("click", () => engine?.next());
      regen.addEventListener("click", () => void load(true));
      full.addEventListener("click", () => scene && ctx.onOpen3D?.(scene, seg.title));
      return {
        el,
        beat(i, n) {
          beatAt = [i, n];
          if (scene) engine?.goTo(portion(i, n, scene.steps.length) - 1);
        },
        dispose() {
          disposed = true;
          ac.abort();
          engine?.dispose();
        },
      };
    }
    case "recap": {
      const el = div("s-recap", `
        <div class="kicker">${icon("check", 16)} Recap</div>
        <h2>${esc(seg.title)}</h2>
        <ul class="checks">${seg.points.map((p) => `<li>${icon("check", 18)}<span>${esc(p)}</span></li>`).join("")}</ul>
        <div class="next-up"><span>Next up</span><b>${esc(seg.next_up)}</b></div>`);
      const li = [...el.querySelectorAll<HTMLElement>(".checks li")];
      return { el, beat: (i, n) => li.forEach((x, k) => x.classList.toggle("on", k < portion(i, n, li.length))) };
    }
  }
}
