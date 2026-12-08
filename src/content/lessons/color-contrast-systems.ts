import type { LessonT } from "../../shared/lessonSchema.js";

const CODE = `def luminance(hex_color):
    h = hex_color.lstrip("#")
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]

def contrast(a, b):
    hi, lo = sorted([luminance(a), luminance(b)], reverse=True)
    return round((hi + 0.05) / (lo + 0.05), 2)

print(contrast("#767676", "#ffffff"))  # lightest grey passing AA
print(contrast("#facc15", "#ffffff"))  # yellow button, white text
print(contrast("#111827", "#facc15"))  # same yellow, dark text`;

const OUT = `4.54
1.53
11.58`;

export const lesson: LessonT = {
  id: "color-contrast-systems",
  curriculum: "graphic-design",
  course: "design-systems",
  module: "Color",
  title: "Color systems and accessible contrast",
  level: "foundation",
  minutes: 45,
  objectives: [
    "Describe a color in RGB and HSL, and know when each model is easier to design with",
    "Compute a WCAG contrast ratio and apply the 4.5:1 and 3:1 thresholds",
    "Fix an inaccessible brand palette without losing the brand",
    "Build a small palette with roles: background, ink, accent, muted",
  ],
  prerequisites: [],
  market: {
    then: {
      period: "1990s–2000s",
      headline: "Color chosen for print and for 216 'web-safe' swatches",
      detail: "Brand colors were specified for print (Pantone, CMYK). Early screens could reliably show only 216 'web-safe' colors. Contrast for low-vision readers was rarely checked, even after WCAG 2.0 defined contrast ratios in 2008.",
    },
    now: {
      period: "Today",
      headline: "Accessible contrast is a legal and product requirement",
      detail: "WCAG 2.2 (2023) is the reference for accessibility law in many countries. The European Accessibility Act has applied to many digital products since 28 June 2025. Design systems ship color tokens with light and dark themes, and the APCA contrast method is being explored for the future WCAG 3.",
    },
    why_it_matters: "A beautiful palette that fails contrast excludes readers, hurts conversions on bright screens, and can create legal risk. Designers who can check and fix contrast keep the brand and the audience.",
    sources: [
      { label: "W3C WCAG 2.0 / 2.2 recommendations", as_of: "2008 / Oct 2023" },
      { label: "European Accessibility Act (Directive 2019/882)", as_of: "applies from 28 June 2025" },
      { label: "Ratios computed with the WCAG formula in this lesson", as_of: "this lesson" },
    ],
  },
  segments: [
    {
      kind: "hook",
      title: "The sunny yellow button nobody could read",
      story: "A snack brand launches a bright yellow 'Order now' button with white text. On a phone in daylight the label nearly disappears, and the contrast ratio is only 1.53:1. Swapping the text to near-black keeps the yellow and reaches 11.58:1.",
      stats: [
        { value: "1.53:1", label: "white on yellow #facc15" },
        { value: "4.5:1", label: "WCAG AA minimum for body text" },
        { value: "11.58:1", label: "dark ink on the same yellow" },
      ],
      narration: ["A bright yellow button with white text looks fun in a mock-up.", "Outside, on a phone, it's nearly invisible.", "Today you'll measure that and fix it without losing the yellow."],
    },
    {
      kind: "concept",
      title: "Two ways to describe a color",
      visual: "split",
      points: [
        { head: "RGB: how screens make it", body: "Red, green and blue light from 0–255 each. Precise for machines, but hard to adjust by eye." },
        { head: "HSL: how designers think", body: "Hue (angle 0–360°), Saturation (how vivid), Lightness (dark to light). To make a darker shade, lower L and keep H." },
        { head: "Relative luminance", body: "Perceived brightness. Green contributes most (71.5%), blue least (7.2%), which is why yellow looks so light." },
        { head: "Contrast ratio = (L1 + 0.05) / (L2 + 0.05)", body: "Ranges from 1:1 (same color) to 21:1 (black on white). AA needs 4.5:1 for body text and 3:1 for large text and UI components." },
      ],
      narration: ["Screens think in RGB; designers think in hue, saturation and lightness.", "Contrast compares luminance, and green dominates luminance.", "That's why yellow is light and white text on it fails."],
    },
    {
      kind: "overlay3d",
      title: "Color spaces in 3D",
      why_3d: "HSL is literally a cylinder and RGB a cube; seeing where the same colors sit explains why lightness, not hue, drives contrast.",
      brief:
        "Show the same three colors (#facc15 yellow, #111827 near-black, #767676 grey) placed inside an HSL cylinder and inside an RGB cube side by side. Step 1: hue is the angle around the cylinder, height is lightness. Step 2: yellow sits high, close to white, so yellow-on-white has low contrast; lightness, not hue, drives contrast.",
      narration: ["Here's HSL as a cylinder and RGB as a cube.", "Our yellow sits high up, close to white. That's the contrast problem, in one picture."],
    },
    {
      kind: "code",
      title: "Compute contrast like a checker does",
      language: "python",
      code: CODE,
      walkthrough: [
        { lines: [1, 3], explain: "Split the hex code into R, G and B, each scaled to 0–1." },
        { lines: [4], explain: "Undo the sRGB gamma curve so values are proportional to light (the WCAG formula)." },
        { lines: [5], explain: "Weight the channels by how sensitive our eyes are: green 0.7152, red 0.2126, blue 0.0722." },
        { lines: [7, 9], explain: "Contrast ratio uses the lighter color on top; adding 0.05 models screen flare." },
        { lines: [11, 13], explain: "#767676 is the lightest grey that passes AA on white (4.54). White on yellow fails badly (1.53); dark ink on yellow passes AAA (11.58)." },
      ],
      output: OUT,
      verified: true,
      narration: ["This is the exact formula accessibility checkers use.", "Run it, and the yellow problem becomes a number: one point five three."],
    },
    {
      kind: "template",
      title: "Same brand, accessible templates",
      templates: [
        {
          name: "Bold promo (dark ink on brand yellow)",
          format: "social_square",
          palette: { bg: "#facc15", ink: "#111827", accent: "#111827", muted: "#3f3f46" },
          font_pair: "condensed",
          blocks: [
            { type: "eyebrow", text: "Weekend drop" },
            { type: "headline", text: "Crunch, now in chili lime", emphasis: "high" },
            { type: "body", text: "Ink on yellow: 11.58:1 contrast." },
            { type: "button", text: "Order now" },
            { type: "shape", shape: "circle" },
          ],
          why_it_works: ["Keeps the brand yellow as the field", "Text and button use dark ink well above 4.5:1", "One focal message"],
        },
        {
          name: "Calm story (yellow as accent only)",
          format: "story_9_16",
          palette: { bg: "#111827", ink: "#f9fafb", accent: "#facc15", muted: "#9ca3af" },
          font_pair: "grotesk",
          blocks: [
            { type: "badge", text: "New flavor" },
            { type: "headline", text: "Chili lime is here", emphasis: "high" },
            { type: "list", items: ["Baked, not fried", "Ships nationwide"] },
            { type: "button", text: "Swipe up to order" },
            { type: "shape", shape: "arc" },
          ],
          why_it_works: ["Yellow on near-black is 11.58:1, passing even AAA", "Muted grey reserved for secondary text", "Dark field suits story formats viewed at night"],
        },
      ],
      narration: ["Here's the same brand, done accessibly.", "Either the yellow becomes the field with dark ink, or it becomes the accent on a dark background."],
    },
    {
      kind: "recap",
      title: "Your contrast checklist",
      points: ["Body text ≥ 4.5:1, large text and UI ≥ 3:1 (WCAG AA)", "Adjust lightness in HSL to fix contrast while keeping hue", "Yellow, lime and cyan are light: pair them with dark ink", "Give palette colors roles: bg, ink, accent, muted"],
      next_up: "Color psychology and brand palettes",
      narration: ["Measure, then adjust lightness, not hue.", "Next: how palettes signal personality, and how brands build them."],
    },
  ],
  terms: [
    { term: "HSL", short: "Hue, Saturation, Lightness: a cylinder-shaped color model.", deep: "Hue is an angle (0° red, 120° green, 240° blue), saturation is distance from the grey center, and lightness runs from black at the bottom to white at the top. It's easy for creating tints and shades, but L isn't perceptually uniform, so two colors with the same L can look different in brightness.", example: "hsl(48 96% 53%) is close to #facc15.", misconception: "Equal HSL lightness does not mean equal contrast; check luminance." },
    { term: "Relative luminance", short: "Perceived brightness of a color on a 0–1 scale.", deep: "Computed from linearized sRGB with weights 0.2126 R + 0.7152 G + 0.0722 B. It is the input to the WCAG 2 contrast ratio.", example: "White = 1.0, black = 0.0, #facc15 ≈ 0.64." },
    { term: "Contrast ratio", short: "(L1 + 0.05) / (L2 + 0.05), from 1:1 to 21:1.", deep: "WCAG 2 Level AA: 4.5:1 for normal text, 3:1 for large text (≥ 18pt, or 14pt bold) and for UI components and graphics. Level AAA: 7:1 and 4.5:1.", example: "#767676 on white = 4.54:1, just passing AA." },
    { term: "Design token", short: "A named, reusable design value such as a color, spacing or radius.", deep: "Tokens like color.bg or color.accent let products switch themes (light/dark, brand variants) consistently, and let contrast be checked once per pair.", example: "--accent: #facc15 in CSS, mapped to 'brand/yellow-400' in Figma." },
    { term: "APCA", short: "Advanced Perceptual Contrast Algorithm, a newer contrast model.", deep: "Accounts for text size, weight and polarity (dark-on-light vs light-on-dark) more accurately than WCAG 2's ratio. It is being explored for WCAG 3, which is still a draft, so WCAG 2.x remains the legal reference today.", example: "APCA scores light text on dark backgrounds differently than dark on light." },
  ],
  api: [],
  practice: [
    { type: "mcq", id: "q1", prompt: "What minimum contrast does WCAG AA require for normal body text?", options: ["3:1", "4.5:1", "7:1", "21:1"], answer: 1, explain: "4.5:1 for normal text; 3:1 for large text and UI components." },
    { type: "mcq", id: "q2", prompt: "Why does white text on yellow fail even though both look 'bright and happy'?", options: ["Yellow has low saturation", "Both have high luminance, mostly from the green channel", "Yellow isn't web-safe", "White isn't a brand color"], answer: 1, explain: "Yellow's luminance is high (lots of green), close to white's, so the ratio is low." },
    { type: "predict", id: "q3", prompt: "Using the lesson's function, what does contrast('#000000', '#ffffff') print?", code: "print(contrast('#000000', '#ffffff'))", answer: "21.0", explain: "(1 + 0.05) / (0 + 0.05) = 21." },
    { type: "task", id: "q4", prompt: "Design a social square for a cyan brand (#22d3ee) that passes AA for all text. Give your palette roles and ratios.", hints: ["Cyan is light; try dark ink like #0f172a", "Check both text and button label"], solution: "bg #22d3ee, ink #0f172a (9.88:1), button #0f172a with #ecfeff label (17.16:1), muted #164e63 for small text (5.04:1 on the cyan). All pass AA." },
  ],
};
