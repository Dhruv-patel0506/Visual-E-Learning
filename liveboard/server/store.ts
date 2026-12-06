// Where generated teaching content is kept for reuse (Live Explainer scenes and 3D models): PostgreSQL in institutions
// mode, otherwise files under DATA_DIR/cache. Keys are SHA-256 hashes of the request, so a repeat costs no AI call,
// across sessions, classes and restarts. Content is re-validated when read: the store is never trusted blindly.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Tenants } from "./tenants.ts";

export type Kind = "scene" | "model";
export interface ContentStore { get(kind: Kind, key: string): Promise<unknown>; put(kind: Kind, key: string, title: string, body: unknown): Promise<void> }
const KEY = /^[0-9a-f]{64}$/;

export class FileStore implements ContentStore {
  private dir: string;
  constructor(dir: string) { this.dir = dir; for (const k of ["scene", "model"]) mkdirSync(join(dir, k), { recursive: true }); }
  async get(kind: Kind, key: string) {
    if (!KEY.test(key)) return null;
    try { return JSON.parse(readFileSync(join(this.dir, kind, `${key}.json`), "utf8")); } catch { return null; }
  }
  async put(kind: Kind, key: string, _title: string, body: unknown) {
    if (!KEY.test(key)) return;
    const file = join(this.dir, kind, `${key}.json`), tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(body)); renameSync(tmp, file); // atomic: a reader never sees half a file
  }
}

export const dbStore = (t: Tenants): ContentStore => ({ get: (k, key) => t.cacheGet(k, key), put: (k, key, title, body) => t.cachePut(k, key, title, body) });
