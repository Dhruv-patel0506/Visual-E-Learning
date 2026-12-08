import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// Source layout (tsx) or the project root (Vercel functions run with cwd = project root).
const dir = [path.resolve(here, "../../skills"), path.resolve(process.cwd(), "skills")].find((d) => fs.existsSync(d)) ?? path.resolve(process.cwd(), "skills");

/** Loads a SKILL.md body (frontmatter stripped) to use as a stable, cacheable system prompt. */
export type SkillName =
  | "course-architect-grilling"
  | "visual-orchestrator-router"
  | "live-overlay-compiler"
  | "lesson-author"
  | "ask-tutor"
  | "flow-planner"
  | "template-designer";

export function skill(name: SkillName): string {
  const raw = fs.readFileSync(path.join(dir, name, "SKILL.md"), "utf8");
  return raw.replace(/^---[\s\S]*?---\s*/, "");
}

/** Domain-expert skill for one curriculum (skills/curricula/<id>.md); empty if none. */
export function curriculumSkill(id: string): string {
  const f = path.join(dir, "curricula", `${id.replace(/[^a-z0-9-]/g, "")}.md`);
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").replace(/^---[\s\S]*?---\s*/, "") : "";
}
