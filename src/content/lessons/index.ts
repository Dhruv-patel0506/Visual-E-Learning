import type { LessonT } from "../../shared/lessonSchema.js";
import { lesson as numpyCreating } from "./numpy-creating-arrays.js";
import { lesson as sqlWindows } from "./sql-window-functions.js";
import { lesson as cacLtv } from "./cac-ltv-roas.js";
import { lesson as nodeLoop } from "./node-event-loop.js";
import { lesson as sqli } from "./sql-injection-defense.js";
import { lesson as color } from "./color-contrast-systems.js";

/** Fully authored, executed-and-verified lessons. Everything else in the catalog is generated on demand. */
export const AUTHORED: Record<string, LessonT> = Object.fromEntries(
  [numpyCreating, sqlWindows, cacLtv, nodeLoop, sqli, color].map((l) => [l.id, l]),
);
