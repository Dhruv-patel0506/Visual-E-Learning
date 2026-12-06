// The course library. Each course is its own module, so the browser only downloads the courses a teacher opens.
import type { Course } from "./kit.ts";

export const COURSES: Record<string, () => Promise<{ default: Course }>> = {
  freelancing: () => import("./freelancing.ts"),
  "content-creation": () => import("./content-creation.ts"),
  "digital-marketing": () => import("./digital-marketing.ts"),
  "marketing-fundamentals": () => import("./marketing-fundamentals.ts"),
  "data-analytics": () => import("./data-analytics.ts"),
  "data-science": () => import("./data-science.ts"),
  "web-frontend": () => import("./web-frontend.ts"),
  "web-backend": () => import("./web-backend.ts"),
  "full-stack": () => import("./full-stack.ts"),
  python: () => import("./python.ts"),
  django: () => import("./django.ts"),
  genai: () => import("./genai.ts"),
  devops: () => import("./devops.ts"),
  sql: () => import("./sql.ts"),
};
export const loadCourse = async (id: string): Promise<Course | null> => (Object.hasOwn(COURSES, id) ? (await COURSES[id]()).default : null);
export const loadAll = async () => (await Promise.all(Object.values(COURSES).map((l) => l()))).map((m) => m.default);
