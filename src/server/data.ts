import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Tiny JSON-file persistence. Swap for Postgres when you deploy for many institutes. */
const here = path.dirname(fileURLToPath(import.meta.url));
// On Vercel only /tmp is writable (and per-instance): cached scenes and assignments there are temporary.
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? (process.env.VERCEL ? "/tmp/coursecanvas" : path.join(here, "../../data")));
for (const d of ["lessons", "scenes"]) fs.mkdirSync(path.join(DATA_DIR, d), { recursive: true });

const safe = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 120);

export function readJson<T>(rel: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, rel), "utf8")) as T;
  } catch {
    return fallback;
  }
}
export function writeJson(rel: string, v: unknown) {
  const f = path.join(DATA_DIR, rel);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}
export const lessonPath = (id: string) => `lessons/${safe(id)}.json`;
export const scenePath = (key: string) => `scenes/${safe(key)}.json`;
