import type { Curriculum } from "../shared/lessonSchema";

/**
 * Animated SVG cover art per curriculum. Each motif is drawn from simple shapes so it
 * scales crisply, themes with the curriculum's accents and costs nothing to download.
 */
export function cover(c: Pick<Curriculum, "id" | "accent" | "accent2" | "motif">, opts: { size?: "card" | "hero" } = {}) {
  const a = c.accent;
  const b = c.accent2;
  const g = `g-${c.id}-${opts.size ?? "card"}`;
  const defs = `<defs>
    <linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
    <radialGradient id="${g}-glow" cx=".7" cy=".3" r=".8"><stop offset="0" stop-color="${b}" stop-opacity=".55"/><stop offset="1" stop-color="${a}" stop-opacity="0"/></radialGradient>
  </defs>`;
  const bg = `<rect width="320" height="180" fill="${a}" opacity=".16"/><rect width="320" height="180" fill="url(#${g}-glow)"/>`;
  const art = MOTIFS[c.motif](g, a, b);
  return `<svg class="cover" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" role="img" aria-hidden="true">${defs}${bg}${art}</svg>`;
}

const MOTIFS: Record<Curriculum["motif"], (g: string, a: string, b: string) => string> = {
  tensor: (g, a, b) => {
    // an isometric 4×3×3 block of cubes, one column pulsing
    let s = "";
    const cube = (x: number, y: number, hot: boolean, d: number) =>
      `<g transform="translate(${x} ${y})"><g class="${hot ? "pulse" : ""}" style="animation-delay:${d}s">
        <path d="M0 8 L14 0 L28 8 L14 16Z" fill="${hot ? b : a}" opacity=".95"/>
        <path d="M0 8 L14 16 L14 32 L0 24Z" fill="${a}" opacity=".75"/>
        <path d="M28 8 L14 16 L14 32 L28 24Z" fill="${a}" opacity=".5"/></g></g>`;
    for (let z = 2; z >= 0; z--)
      for (let r = 0; r < 3; r++)
        for (let col = 0; col < 4; col++)
          s += cube(150 + col * 14 - r * 14 + z * 0, 40 + col * 8 + r * 8 + z * 16, col === 2, col * 0.15 + r * 0.1);
    return `${s}<text x="24" y="150" font-family="ui-monospace,monospace" font-size="13" fill="url(#${g})">np.zeros((3, 4))</text>`;
  },
  bars: (g, a, b) => {
    const h = [40, 70, 55, 95, 80, 120];
    const bars = h.map((v, i) => `<rect class="grow" style="animation-delay:${i * 0.12}s" x="${60 + i * 34}" y="${150 - v}" width="22" height="${v}" rx="4" fill="url(#${g})"/>`).join("");
    return `${bars}<polyline class="draw" points="71,104 105,78 139,92 173,52 207,66 241,28" fill="none" stroke="${b}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <line x1="50" y1="150" x2="280" y2="150" stroke="${a}" opacity=".6"/>`;
  },
  funnel: (g, a, b) => `
    <path d="M70 30 H250 L210 80 H110Z" fill="url(#${g})" opacity=".95"/>
    <path d="M114 86 H206 L180 120 H140Z" fill="${a}" opacity=".8"/>
    <path d="M144 126 H176 L168 150 H152Z" fill="${b}"/>
    ${[0, 1, 2, 3, 4].map((i) => `<circle class="drop" style="animation-delay:${i * 0.4}s" cx="${110 + i * 25}" cy="20" r="4" fill="${b}"/>`).join("")}
    <text x="262" y="60" font-size="12" font-family="ui-sans-serif,system-ui" fill="${b}">CAC</text>
    <text x="214" y="146" font-size="12" font-family="ui-sans-serif,system-ui" fill="${a}">LTV</text>`,
  browser: (g, a, b) => `
    <rect x="60" y="26" width="200" height="130" rx="12" fill="#0b1020" opacity=".55" stroke="url(#${g})" stroke-width="2"/>
    <circle cx="76" cy="40" r="4" fill="${a}"/><circle cx="90" cy="40" r="4" fill="${b}"/><circle cx="104" cy="40" r="4" fill="#94a3b8"/>
    <rect class="grow-x" x="78" y="62" width="110" height="12" rx="6" fill="url(#${g})"/>
    <rect class="grow-x" style="animation-delay:.2s" x="78" y="84" width="164" height="8" rx="4" fill="${a}" opacity=".6"/>
    <rect class="grow-x" style="animation-delay:.35s" x="78" y="100" width="140" height="8" rx="4" fill="${a}" opacity=".45"/>
    <rect x="78" y="120" width="60" height="22" rx="8" fill="${b}"/>
    <text x="196" y="138" font-family="ui-monospace,monospace" font-size="14" fill="${b}">&lt;/&gt;</text>`,
  hex: (g, a, b) => {
    const hex = (x: number, y: number, f: string, cls = "") =>
      `<g transform="translate(${x} ${y})"><path class="${cls}" d="M0 -26 L22.5 -13 L22.5 13 L0 26 L-22.5 13 L-22.5 -13Z" fill="${f}"/></g>`;
    return `${hex(130, 70, `url(#${g})`, "spin-slow")}${hex(176, 70, a)}${hex(153, 110, b, "pulse")}${hex(199, 110, a)}${hex(107, 110, a)}
      <circle class="orbit" cx="153" cy="90" r="60" fill="none" stroke="${b}" stroke-dasharray="4 8" opacity=".7"/>`;
  },
  stack: (g, a, b) => {
    const layer = (y: number, f: string, d: number, label: string) =>
      `<g class="float" style="animation-delay:${d}s"><path d="M160 ${y} L250 ${y + 22} L160 ${y + 44} L70 ${y + 22}Z" fill="${f}"/>
       <text x="252" y="${y + 26}" font-size="11" font-family="ui-sans-serif,system-ui" fill="${b}">${label}</text></g>`;
    return layer(96, a, 0.4, "DB") + layer(64, `url(#${g})`, 0.2, "API") + layer(32, b, 0, "UI");
  },
  shield: (g, a, b) => `
    <path d="M160 22 L218 44 V92 C218 126 192 148 160 160 C128 148 102 126 102 92 V44Z" fill="url(#${g})"/>
    <path class="draw" d="M134 92 L152 110 L188 72" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    <circle class="orbit" cx="160" cy="92" r="78" fill="none" stroke="${b}" stroke-dasharray="2 10" opacity=".8"/>
    <text x="22" y="40" font-family="ui-monospace,monospace" font-size="10" fill="${a}" opacity=".9">' OR '1'='1</text>`,
  palette: (g, a, b) => `
    <circle class="float" cx="120" cy="90" r="46" fill="${a}" opacity=".9"/>
    <circle class="float" style="animation-delay:.3s;mix-blend-mode:screen" cx="180" cy="80" r="40" fill="${b}" opacity=".85"/>
    <circle class="float" style="animation-delay:.6s" cx="160" cy="122" r="32" fill="url(#${g})" opacity=".9"/>
    <text x="226" y="150" font-family="Georgia,serif" font-size="34" font-style="italic" fill="${b}">Aa</text>`,
};
