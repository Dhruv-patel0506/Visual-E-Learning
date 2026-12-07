// Institutions, instructor seats and AI usage metering (PostgreSQL). Only active when DATABASE_URL is set; without it
// LiveBoard runs in open mode (anyone can start a lesson, server-wide budgets only).
// Seats are licences, not people: a seat has a label such as "CS dept - seat 3" and a secret token whose SHA-256 hash
// is stored (the token is shown once, when issued). No student data is stored here.
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

export const TIERS = ["pilot", "department", "campus_enterprise"] as const;
export type Tier = (typeof TIERS)[number];
export interface SeatInfo { seatId: string; institutionId: string; institution: string; active: boolean }
export interface Usage { provider?: string; tokensIn?: number; tokensOut?: number; seconds?: number } // seconds: video clips
export type UsageKind = "board" | "lesson" | "sandbox";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS institutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  tier text NOT NULL CHECK (tier IN ('pilot', 'department', 'campus_enterprise')),
  max_seats int NOT NULL CHECK (max_seats > 0),
  monthly_token_quota bigint NOT NULL CHECK (monthly_token_quota >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS seats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  token_hash text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS usage_events (
  id bigserial PRIMARY KEY,
  institution_id uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  seat_id uuid REFERENCES seats(id) ON DELETE SET NULL,
  session_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('board', 'lesson', 'sandbox')),
  provider text,
  tokens_in int NOT NULL DEFAULT 0 CHECK (tokens_in >= 0),
  tokens_out int NOT NULL DEFAULT 0 CHECK (tokens_out >= 0),
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE usage_events ADD COLUMN IF NOT EXISTS seconds real NOT NULL DEFAULT 0 CHECK (seconds >= 0);
CREATE INDEX IF NOT EXISTS usage_by_institution_time ON usage_events (institution_id, at);
CREATE TABLE IF NOT EXISTS lessons (
  institution_id uuid NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^ai-[0-9a-f]{12}$'),
  title text NOT NULL,
  body jsonb NOT NULL,
  seat_id uuid REFERENCES seats(id) ON DELETE SET NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institution_id, id)
);
CREATE TABLE IF NOT EXISTS content_cache (
  kind text NOT NULL CHECK (kind IN ('scene', 'model')),
  key text NOT NULL CHECK (key ~ '^[0-9a-f]{64}$'),
  title text NOT NULL,
  body jsonb NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, key)
);
`;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const MONTH = "date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'"; // quotas reset on the 1st, UTC

export class Tenants {
  private pool: pg.Pool;
  private constructor(pool: pg.Pool) { this.pool = pool; }

  /** Connects and creates the tables if they don't exist (additive only). */
  static async connect(url: string): Promise<Tenants> {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    pool.on("error", (e) => console.error("database pool error:", e.message)); // a dropped idle connection must not crash the server
    await pool.query(SCHEMA);
    return new Tenants(pool);
  }
  close() { return this.pool.end(); }

  async createInstitution(i: { slug: string; name: string; tier: Tier; maxSeats: number; monthlyTokenQuota: number }): Promise<string> {
    const r = await this.pool.query("INSERT INTO institutions (slug, name, tier, max_seats, monthly_token_quota) VALUES ($1, $2, $3, $4, $5) RETURNING id",
      [i.slug, i.name, i.tier, i.maxSeats, i.monthlyTokenQuota]);
    return r.rows[0].id;
  }
  async setActive(slug: string, active: boolean) { return (await this.pool.query("UPDATE institutions SET active = $2 WHERE slug = $1", [slug, active])).rowCount === 1; }

  /** Issues a seat if the institution has one free; returns the token (shown once) or an error message. */
  async issueSeat(slug: string, label: string): Promise<{ token: string; seatId: string } | string> {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      // Lock the institution row so two concurrent issues can't both take the last free seat.
      const inst = await c.query("SELECT id, max_seats FROM institutions WHERE slug = $1 FOR UPDATE", [slug]);
      if (!inst.rowCount) { await c.query("ROLLBACK"); return `no institution "${slug}"`; }
      const used = await c.query("SELECT count(*)::int AS n FROM seats WHERE institution_id = $1 AND revoked_at IS NULL", [inst.rows[0].id]);
      if (used.rows[0].n >= inst.rows[0].max_seats) { await c.query("ROLLBACK"); return `all ${inst.rows[0].max_seats} seats are in use; revoke one or raise the limit`; }
      const token = `lbs_${randomBytes(32).toString("base64url")}`;
      const r = await c.query("INSERT INTO seats (institution_id, label, token_hash) VALUES ($1, $2, $3) RETURNING id", [inst.rows[0].id, label, sha(token)]);
      await c.query("COMMIT");
      return { token, seatId: r.rows[0].id };
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  }
  async revokeSeat(seatId: string) {
    return (await this.pool.query("UPDATE seats SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [seatId])).rowCount === 1;
  }

  /** The seat for a token, or null if unknown or revoked. */
  async seat(token: unknown): Promise<SeatInfo | null> {
    if (typeof token !== "string" || !/^lbs_[\w-]{43}$/.test(token)) return null;
    const r = await this.pool.query(`SELECT s.id, s.institution_id, i.name, i.active FROM seats s JOIN institutions i ON i.id = s.institution_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL`, [sha(token)]);
    return r.rowCount ? { seatId: r.rows[0].id, institutionId: r.rows[0].institution_id, institution: r.rows[0].name, active: r.rows[0].active } : null;
  }

  /** Why the institution may not make another AI call right now, or "" if it may. Soft cap: calls already running finish. */
  async denyAi(institutionId: string): Promise<string> {
    const r = await this.pool.query(`SELECT i.active, i.monthly_token_quota::bigint AS quota,
        (SELECT coalesce(sum(tokens_in + tokens_out), 0) FROM usage_events u WHERE u.institution_id = i.id AND u.at >= ${MONTH})::bigint AS used
      FROM institutions i WHERE i.id = $1`, [institutionId]);
    if (!r.rowCount || !r.rows[0].active) return "This institution's licence is not active.";
    return Number(r.rows[0].used) >= Number(r.rows[0].quota) ? "Your institution's AI allowance for this month is used up. Templates and courses still work." : "";
  }

  /** Records one metered event. Never throws: losing a usage row must not break a live lesson (it's logged instead). */
  async record(institutionId: string, seatId: string | undefined, sessionId: string, kind: UsageKind, u: Usage = {}) {
    try {
      await this.pool.query("INSERT INTO usage_events (institution_id, seat_id, session_id, kind, provider, tokens_in, tokens_out, seconds) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [institutionId, seatId ?? null, sessionId, kind, u.provider ?? null, Math.max(0, u.tokensIn ?? 0), Math.max(0, u.tokensOut ?? 0), Math.max(0, u.seconds ?? 0)]);
    } catch (e) { console.error(`usage not recorded (${institutionId}, ${kind}):`, (e as Error).message); }
  }

  // The institution's shared lesson library (Workbench drafts its instructors chose to share). Every query is scoped by
  // institution id, which comes from the seat that started the lesson, never from the request.
  // Generated teaching content (Live Explainer scenes and 3D models), keyed by a hash of the request: generic teaching
  // material shared by every institution, so a scene or model is paid for once. Holds no personal data.
  async cacheGet(kind: string, key: string): Promise<unknown> {
    return (await this.pool.query("SELECT body FROM content_cache WHERE kind = $1 AND key = $2", [kind, key])).rows[0]?.body ?? null;
  }
  async cachePut(kind: string, key: string, title: string, body: unknown) {
    await this.pool.query("INSERT INTO content_cache (kind, key, title, body) VALUES ($1, $2, $3, $4) ON CONFLICT (kind, key) DO NOTHING",
      [kind, key, title, JSON.stringify(body)]);
  }

  async saveLesson(institutionId: string, seatId: string | undefined, lesson: { id: string; title: string }) {
    await this.pool.query(`INSERT INTO lessons (institution_id, id, title, body, seat_id) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (institution_id, id) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body, saved_at = now()`,
    [institutionId, lesson.id, lesson.title, JSON.stringify(lesson), seatId ?? null]);
  }
  async listLessons(institutionId: string): Promise<{ id: string; title: string; minutes: number; beats: number }[]> {
    return (await this.pool.query(`SELECT id, title, (body->>'minutes')::int AS minutes, jsonb_array_length(body->'beats') AS beats
      FROM lessons WHERE institution_id = $1 ORDER BY saved_at DESC LIMIT 200`, [institutionId])).rows;
  }
  async lesson(institutionId: string, id: string): Promise<object | null> {
    return (await this.pool.query("SELECT body FROM lessons WHERE institution_id = $1 AND id = $2", [institutionId, id])).rows[0]?.body ?? null;
  }
  async deleteLesson(institutionId: string, id: string) {
    return (await this.pool.query("DELETE FROM lessons WHERE institution_id = $1 AND id = $2", [institutionId, id])).rowCount === 1;
  }

  /** Tokens per institution and provider in a month ("YYYY-MM"), for the bill: the admin page prices them. */
  async usageByProvider(month: string) {
    const r = await this.pool.query(`SELECT i.slug, i.name, coalesce(u.provider, '') AS provider, sum(u.tokens_in)::bigint AS tokens_in, sum(u.tokens_out)::bigint AS tokens_out,
        sum(u.seconds)::float8 AS seconds, count(*)::int AS events FROM usage_events u JOIN institutions i ON i.id = u.institution_id
      WHERE u.at >= to_timestamp($1, 'YYYY-MM') AND u.at < to_timestamp($1, 'YYYY-MM') + interval '1 month' GROUP BY i.slug, i.name, u.provider ORDER BY i.slug`, [month]);
    return r.rows.map((x) => ({ slug: x.slug as string, name: x.name as string, provider: x.provider as string, tokensIn: Number(x.tokens_in), tokensOut: Number(x.tokens_out), seconds: Number(x.seconds), events: x.events as number }));
  }

  /** This month's usage per institution, for the admin report. */
  async report() {
    const r = await this.pool.query(`SELECT i.slug, i.name, i.tier, i.active, i.max_seats, i.monthly_token_quota::bigint AS quota,
        (SELECT count(*) FROM seats s WHERE s.institution_id = i.id AND s.revoked_at IS NULL)::int AS seats,
        coalesce(sum(u.tokens_in + u.tokens_out), 0)::bigint AS tokens,
        count(u.id) FILTER (WHERE u.kind = 'board')::int AS board_calls,
        count(u.id) FILTER (WHERE u.kind = 'lesson')::int AS lesson_drafts,
        count(u.id) FILTER (WHERE u.kind = 'sandbox')::int AS sandbox_runs,
        count(DISTINCT u.session_id)::int AS sessions
      FROM institutions i LEFT JOIN usage_events u ON u.institution_id = i.id AND u.at >= ${MONTH}
      GROUP BY i.id ORDER BY i.slug`);
    return r.rows.map((x) => ({ ...x, quota: Number(x.quota), tokens: Number(x.tokens) }));
  }
}
