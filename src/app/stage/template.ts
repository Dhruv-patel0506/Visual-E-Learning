import type { TemplateSpecT } from "../../shared/lessonSchema";
import { esc } from "../ui";

/**
 * Renders a TemplateSpec (from a lesson, Claude, or a pluggable external design engine) into
 * a live, editable HTML design. Text blocks are contenteditable so students can remix them,
 * and the palette can be swapped to test contrast.
 */
const RATIO: Record<TemplateSpecT["format"], string> = {
  social_square: "1 / 1",
  story_9_16: "9 / 16",
  banner_16_9: "16 / 9",
  email: "3 / 4",
  landing_hero: "16 / 10",
  poster_a4: "1 / 1.414",
};
const FONTS: Record<TemplateSpecT["font_pair"], [string, string]> = {
  grotesk: ['"Inter", "Helvetica Neue", Arial, sans-serif', '"Inter", "Helvetica Neue", Arial, sans-serif'],
  editorial: ['Georgia, "Times New Roman", serif', '"Inter", system-ui, sans-serif'],
  mono_tech: ['ui-monospace, "SFMono-Regular", Menlo, monospace', 'ui-monospace, Menlo, monospace'],
  rounded: ['"Nunito", "Arial Rounded MT Bold", system-ui, sans-serif', 'system-ui, sans-serif'],
  condensed: ['"Oswald", "Arial Narrow", Impact, sans-serif', 'system-ui, sans-serif'],
};

export function renderTemplate(t: TemplateSpecT, idx = 0) {
  const [head, body] = FONTS[t.font_pair];
  const p = t.palette;
  const blocks = t.blocks
    .map((b, i) => {
      const al = b.align ? ` style="text-align:${b.align === "start" ? "left" : b.align === "end" ? "right" : "center"}"` : "";
      const ed = `contenteditable="true" spellcheck="false"`;
      const d = `style="--d:${i * 0.08}s"`;
      switch (b.type) {
        case "eyebrow": return `<div class="tb eyebrow" ${d} ${ed}${al}>${esc(b.text)}</div>`;
        case "headline": return `<h4 class="tb headline em-${b.emphasis ?? "high"}" ${d} ${ed}${al}>${esc(b.text)}</h4>`;
        case "body": return `<p class="tb body" ${d} ${ed}${al}>${esc(b.text)}</p>`;
        case "button": return `<div class="tb"${al} ${d}><span class="btn-t" ${ed}>${esc(b.text)}</span></div>`;
        case "price": return `<div class="tb price" ${d} ${ed}${al}>${esc(b.text)}</div>`;
        case "badge": return `<div class="tb"${al} ${d}><span class="badge-t" ${ed}>${esc(b.text)}</span></div>`;
        case "stat": return `<div class="tb stat" ${d} ${ed}${al}>${esc(b.text)}</div>`;
        case "divider": return `<hr class="tb divider" ${d}/>`;
        case "list": return `<ul class="tb list" ${d} ${ed}>${(b.items ?? []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
        case "shape": return `<div class="deco deco-${b.shape ?? "circle"}" aria-hidden="true"></div>`;
      }
    })
    .join("");
  return `<figure class="tpl-card">
    <div class="tpl fmt-${t.format}" data-tpl="${idx}" style="aspect-ratio:${RATIO[t.format]};--bg:${p.bg};--ink:${p.ink};--acc:${p.accent};--mut:${p.muted};--fh:${head};--fb:${body}">
      ${blocks}
    </div>
    <figcaption>
      <b>${esc(t.name)}</b> <span class="muted">· ${t.format.replace(/_/g, " ")} · ${t.font_pair}</span>
      <div class="swatches">${(["bg", "ink", "accent", "muted"] as const).map((k) => `<label title="${k}"><input type="color" data-k="${k}" value="${esc(p[k])}"/><span>${k}</span></label>`).join("")}</div>
      <ul class="why">${t.why_it_works.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
    </figcaption>
  </figure>`;
}

const VAR = { bg: "--bg", ink: "--ink", accent: "--acc", muted: "--mut" } as const;

/** Wire the color pickers so students can test palettes live. */
export function wireTemplates(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(".tpl-card").forEach((card) => {
    const tpl = card.querySelector<HTMLElement>(".tpl")!;
    card.querySelectorAll<HTMLInputElement>("input[type=color]").forEach((inp) =>
      inp.addEventListener("input", () => tpl.style.setProperty(VAR[inp.dataset.k as keyof typeof VAR], inp.value)),
    );
  });
}
