import { store } from "./store";

/** Site themes. Each lesson also tints the UI with its curriculum's accents. */
export const THEMES = [
  { id: "studio", name: "Studio", desc: "Light, calm, for classrooms and projectors", swatch: ["#f7f7fb", "#4f46e5", "#0f172a"] },
  { id: "midnight", name: "Midnight", desc: "Dark and focused, easy on the eyes at night", swatch: ["#0b1020", "#7c9cff", "#e5e7eb"] },
  { id: "chalk", name: "Chalkboard", desc: "Green board, chalk-white text", swatch: ["#1f3b2d", "#facc15", "#f1f5f0"] },
  { id: "paper", name: "Paper", desc: "Warm print feel with serif headings", swatch: ["#fbf6ec", "#b45309", "#292524"] },
  { id: "neon", name: "Neon", desc: "High energy for workshops and demos", swatch: ["#0a0014", "#f0abfc", "#f5f3ff"] },
  { id: "contrast", name: "High contrast", desc: "Maximum legibility (WCAG AAA text)", swatch: ["#000000", "#ffff00", "#ffffff"] },
] as const;

export function applyTheme(id = store.theme()) {
  document.documentElement.dataset.theme = id;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute("content", THEMES.find((t) => t.id === id)?.swatch[0] ?? "#f7f7fb");
}

export function setAccent(a?: string, b?: string) {
  const s = document.documentElement.style;
  const theme = document.documentElement.dataset.theme;
  if (a && theme !== "contrast") {
    // dark themes lift curriculum accents toward white so text in them stays readable
    const lift = (c: string) => (theme === "midnight" || theme === "chalk" || theme === "neon" ? `color-mix(in srgb, ${c} 62%, white)` : c);
    s.setProperty("--cur", lift(a));
    s.setProperty("--cur2", lift(b ?? a));
  } else {
    s.removeProperty("--cur");
    s.removeProperty("--cur2");
  }
}
