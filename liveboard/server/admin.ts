// The admin page's server side: provider keys entered in the browser (stored encrypted), which provider does which job,
// the price list, and the monthly usage ledger that turns every AI call into a cost the institution can be billed for.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ADMIN_SETTABLE } from "./config.ts";
import { ROLES, type Role, type UsageEvent } from "./router.ts";
import type { DemoMode } from "./demo.ts";

function writeAtomic(file: string, body: string) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, body, { mode: 0o600 }); renameSync(tmp, file);
}
const readJson = <T>(file: string, d: T): T => { try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return d; } };

/** Keys entered on the admin page, AES-256-GCM encrypted with a key derived from KEYS_SECRET (which only the host has). */
export class KeyStore {
  private key: Buffer | null; private file: string;
  constructor(file: string, secret: string) {
    this.file = file; this.key = secret.length >= 32 ? scryptSync(secret, "liveboard-keys-v1", 32) : null;
  }
  get ready() { return !!this.key; }
  load(): Record<string, string> {
    if (!this.key || !existsSync(this.file)) return {};
    const { iv, tag, data } = readJson(this.file, { iv: "", tag: "", data: "" });
    const d = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64")); d.setAuthTag(Buffer.from(tag, "base64"));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8")); // throws if KEYS_SECRET changed
  }
  /** Sets or clears ("") the given names; names outside ADMIN_SETTABLE are refused. Returns the new full map. */
  save(changes: Record<string, unknown>): Record<string, string> {
    if (!this.key) throw Object.assign(new Error("Set KEYS_SECRET (32+ random characters) on the server to store keys from this page."), { status: 409 });
    const next = this.load();
    for (const [k, v] of Object.entries(changes)) {
      if (!(ADMIN_SETTABLE as readonly string[]).includes(k)) throw Object.assign(new Error(`Unknown setting: ${k}`), { status: 400 });
      if (typeof v !== "string" || v.length > 400 || /[\s\0]/.test(v.trim())) throw Object.assign(new Error(`${k}: one value, no spaces`), { status: 400 });
      if (v.trim()) next[k] = v.trim(); else delete next[k];
    }
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(next), "utf8"), c.final()]);
    writeAtomic(this.file, JSON.stringify({ iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") }));
    return next;
  }
}

/** USD per million tokens (input, output). Checked December 2026 from vendors' and price trackers' pages: verify before
 *  quoting customers; the admin page edits them. Models not listed cost 0 (free tiers: Groq, OpenRouter :free, Cloudflare). */
export const DEFAULT_PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.10, 0.50], "claude-sonnet-5-5": [2, 10], "claude-opus-5-5": [4, 20],
  "gemini-3.5-flash-lite": [0.30, 2.50], "gemini-3.5-flash": [1.50, 9], "gpt-6-sol": [2, 10], "gpt-6.1-sol": [2, 10],
  // Video: [USD per second of clip, 0]. Estimates from third-party price pages (December 2026): check your own bills.
  "bytedance/seedance-2.0/text-to-video": [0.25, 0], "veo-3.1-fast-generate-preview": [0.10, 0],
};
/** demo: see demo.ts. budgetUsd: paid AI and video stop for the month once our cost reaches it (0 = no cap). */
/** The default jobs: Claude teaches; Gemini builds 3D models; each is the other's backup. The admin page changes it. */
export const DEFAULT_ROLES: AdminSettings["roles"] = { explain: ["anthropic", "gemini"], buddy: ["anthropic", "gemini"], model3d: ["gemini", "anthropic"] };
export interface AdminSettings { roles: Partial<Record<Role, string[]>>; prices: Record<string, [number, number]>; markup: number; demo: DemoMode; budgetUsd: number }

/** AI_DEMO in the environment sets the default (auto, on, off); the admin page overrides it. */
const envDemo = (): DemoMode => (["auto", "on", "off"].includes(process.env.AI_DEMO ?? "") ? process.env.AI_DEMO as DemoMode : "auto");

export class Settings {
  value: AdminSettings; private file: string;
  constructor(file: string) {
    this.file = file; const v = readJson<Partial<AdminSettings>>(file, {});
    this.value = { roles: v.roles ?? DEFAULT_ROLES, prices: { ...DEFAULT_PRICES, ...v.prices }, markup: v.markup ?? 1.5, demo: v.demo ?? envDemo(), budgetUsd: v.budgetUsd ?? 0 };
  }
  update(b: Record<string, unknown>, providers: string[]) {
    const bad = (m: string) => Object.assign(new Error(m), { status: 400 });
    if (b.roles !== undefined) {
      const roles: AdminSettings["roles"] = {};
      for (const [r, list] of Object.entries(b.roles as object)) {
        if (!(ROLES as readonly string[]).includes(r) || !Array.isArray(list) || list.some((n) => !providers.includes(n))) throw bad(`roles.${r}: unknown job or provider`);
        roles[r as Role] = [...new Set(list as string[])];
      }
      this.value.roles = roles;
    }
    if (b.prices !== undefined) {
      const prices: AdminSettings["prices"] = {};
      for (const [m, p] of Object.entries(b.prices as object)) {
        if (!/^[\w.:@/-]{1,80}$/.test(m) || !Array.isArray(p) || p.length !== 2 || p.some((x) => typeof x !== "number" || !(x >= 0 && x < 10_000))) throw bad(`prices.${m}: [input, output] USD per million tokens`);
        prices[m] = [p[0], p[1]];
      }
      this.value.prices = prices;
    }
    if (b.demo !== undefined) { if (!["auto", "on", "off"].includes(b.demo as string)) throw bad("demo: auto, on or off"); this.value.demo = b.demo as DemoMode; }
    if (b.budgetUsd !== undefined) { const n = Number(b.budgetUsd); if (!(n >= 0 && n <= 1_000_000)) throw bad("budgetUsd: 0 (no cap) to 1,000,000"); this.value.budgetUsd = n; }
    if (b.markup !== undefined) { const m = Number(b.markup); if (!(m >= 1 && m <= 20)) throw bad("markup: between 1 and 20"); this.value.markup = m; }
    writeAtomic(this.file, JSON.stringify(this.value));
    return this.value;
  }
}

export interface UsageRow { provider: string; model: string; role: string; requests: number; tokensIn: number; tokensOut: number; seconds?: number }
type Month = Record<string, UsageRow>; // key: provider|model|role

/** Per month, per provider/model/job: requests and tokens. Written a few seconds after a change (and on exit). */
export class Ledger {
  private months: Record<string, Month>; private timer: NodeJS.Timeout | null = null; private file: string; private now: () => Date;
  constructor(file: string, now = () => new Date()) { this.file = file; this.now = now; this.months = readJson(file, {}); }
  add(u: UsageEvent & { seconds?: number }) {
    const m = (this.months[this.now().toISOString().slice(0, 7)] ??= {}), k = `${u.provider}|${u.model}|${u.role}`;
    const r = (m[k] ??= { provider: u.provider, model: u.model, role: u.role, requests: 0, tokensIn: 0, tokensOut: 0 });
    r.requests++; r.tokensIn += u.tokensIn; r.tokensOut += u.tokensOut; if (u.seconds) r.seconds = (r.seconds ?? 0) + u.seconds; // video clips
    this.timer ??= setTimeout(() => this.flush(), 5000);
  }
  flush() { if (this.timer) clearTimeout(this.timer); this.timer = null; writeAtomic(this.file, JSON.stringify(this.months)); }
  /** Our cost so far this month (for the budget cap). */
  spentThisMonth(s: AdminSettings) { return this.report(this.now().toISOString().slice(0, 7), s).total.costUsd; }
  months_(): string[] { return Object.keys(this.months).sort().reverse(); }
  report(month: string, s: AdminSettings) {
    const rows = Object.values(this.months[month] ?? {}).map((r) => {
      const [pin, pout] = s.prices[r.model] ?? [0, 0], cost = (r.tokensIn * pin + r.tokensOut * pout) / 1e6 + (r.seconds ?? 0) * pin;
      return { ...r, priced: r.model in s.prices, costUsd: round(cost), chargeUsd: round(cost * s.markup) };
    }).sort((a, b) => b.costUsd - a.costUsd || b.requests - a.requests);
    const sum = (k: "requests" | "tokensIn" | "tokensOut" | "costUsd" | "chargeUsd") => rows.reduce((t, r) => t + r[k], 0);
    return { month, months: this.months_(), markup: s.markup, rows,
      total: { requests: sum("requests"), tokensIn: sum("tokensIn"), tokensOut: sum("tokensOut"), costUsd: round(sum("costUsd")), chargeUsd: round(sum("chargeUsd")) } };
  }
}
const round = (n: number) => Math.round(n * 1e4) / 1e4;

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]), cell = (v: unknown) => { const s = String(v ?? ""); const t = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }; // ' stops spreadsheet formulas
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}
