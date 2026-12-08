import { AUTHORED } from "../content/lessons";
import { findLesson } from "../content/curricula";
import type { LessonT } from "../shared/lessonSchema";
import { store } from "./store";
import { api, backend } from "./api";

/** Resolve a lesson: hand-authored → generated on this device → generated on the server. */
export async function getLesson(id: string): Promise<LessonT | null> {
  if (AUTHORED[id]) return AUTHORED[id];
  const local = store.generated(id);
  if (local) return local;
  if ((await backend()) !== null) {
    try {
      const l = await api.lesson(id);
      store.setGenerated(l);
      return l;
    } catch {
      /* not generated yet */
    }
  }
  return null;
}

export const lessonStatus = (id: string): "authored" | "generated" | "todo" =>
  AUTHORED[id] ? "authored" : store.generated(id) ? "generated" : "todo";

export const meta = (id: string) => findLesson(id);
