// Live teaching sessions: authoritative scene state, transcript pipeline, AI planning (rate-limited, one call at a
// time), manual templates, timers, and persistence of compact summaries. A session keeps running for its full
// length whether or not any AI provider is reachable: the board simply stays as it is or uses manual templates.
import { MAX_STROKES, Stroke } from "../shared/ink.ts";
import { parseOverlay, type Overlay } from "../shared/overlay.ts";
import { parseScene, type Scene } from "../shared/sketch.ts";
import { parseModel, type Model3D } from "../shared/model3d.ts";
import type { Lab } from "./sandbox.ts";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { Label, type Op, parsePlan, type ScenePlan, SCHEMA_VERSION, sanitizeText } from "../shared/schema.ts";
import { applyOps, applyPlan, describeScene, emptyScene, type SceneState, steppable } from "../shared/scene.ts";
import type { Config } from "./config.ts";
import { keywords, type PlanMode, type Planner } from "./planner.ts";
import { AllProvidersFailed } from "./router.ts";
import { decide } from "./triggers.ts";

export interface Client { role: "teacher" | "student"; send(msg: object): void; close(code?: number, reason?: string): void }
type AiStatus = "idle" | "thinking" | "unavailable";

export interface Session {
  id: string; keyHash: string; subject: string; createdAt: number; endsAt: number; endedAt: number;
  status: "live" | "ended"; scene: SceneState; summary: string; concepts: string[];
  history: { at: number; topic: string; decision: string; source: string; provider?: string }[];
  saveTranscript: boolean; transcript: string[];       // transcript kept only if the teacher opted in
  pending: string; lastPlanAt: number; lastKeywords: string[]; aiCalls: number; ai: AiStatus; aiNote: string;
  lab?: { id: string; starter: string } | null;       // the SQL lab open for the class, if any
  customLabs?: Map<string, Lab>;
  overlay?: Overlay | null;                           // the 3D overlay over the board, if any
  overlays?: number;                                  // AI overlays generated this lesson (cache misses)
  explain?: { scene: Scene; step: number } | null;    // the Live Explainer scene on every screen, and its step
  model3d?: Model3D | null;                           // the 3D engine's model beside the explainer scene
  scenes?: number;                                    // Live Explainer scenes generated (cache misses)
  ink?: Stroke[];                                     // the teacher's whiteboard strokes                      // AI-written labs the teacher opened in this lesson
  labStats?: Record<string, { runs: number; errors: number; matched: number }>; // anonymous counts per lab
  institutionId?: string; seatId?: string;            // set when the lesson was started with an institution seat
  taught?: string[];                                  // Live Tutor parts taught, as text (for the class notes)
  sources?: string[];                                 // lecture transcripts the teacher gave (cleaned English), for the notes
  notesRuns?: number;                                 // class notes written (capped)
  clips?: number;                                     // cinematic clips started this lesson
  buddy?: number;                                     // desktop buddy questions this lesson (whole class)
  lessons?: number;                                   // Workbench drafts generated (counted for the per-session cap)
  planning: boolean; capturing: boolean; clients: Set<Client>; timers: NodeJS.Timeout[];
  holdTimer?: NodeJS.Timeout;                           // a deferred AI call waiting for the rate limit
  poll?: Poll;                                          // the live quiz question, if any (memory only)
  quizzes: { question: string; answered: number; correct: number }[]; // anonymous results for the summary
}
/** A quick check-for-understanding question. Votes are anonymous: keyed by connection, never by name. */
interface Poll { id: string; question: string; options: string[]; answer: number; why: string; revealed: boolean; votes: Map<string, number> }
/** A random id each student tab makes for itself, so a reconnect doesn't count twice. Never linked to a name. */
const VOTER = /^[\w-]{8,40}$/;
// shortcut: anyone can mint voter ids, so a determined student could vote more than once (as with opening more tabs).
// Fine for anonymous classroom checks; the cap only bounds memory.
const MAX_VOTERS = 1000;
export const PollInput = z.strictObject({ question: Label(200), options: z.array(Label(100)).min(2).max(6),
  answer: z.number().int().min(0).max(5), why: Label(300).default("") }).refine((p) => p.answer < p.options.length, "answer must be one of the options");

/** Institution metering (tenants.ts): may this session's institution make an AI call, and record what one used. */
export interface Meter {
  deny(s: Session): Promise<string>;
  record(s: Session, kind: "board" | "lesson" | "sandbox", u?: { provider?: string; tokensIn?: number; tokensOut?: number; seconds?: number }): void;
}

const MAX_PENDING = 3000, MAX_CONCEPTS = 20, MAX_HISTORY = 100;
const hash = (s: string) => createHash("sha256").update(s).digest();
const now = () => Date.now();

export class Sessions {
  private map = new Map<string, Session>();
  private cfg: Config; private planner: Planner; private aiAvailable: () => boolean; meter?: Meter;
  constructor(cfg: Config, planner: Planner, aiAvailable: () => boolean, meter?: Meter) {
    this.cfg = cfg; this.planner = planner; this.aiAvailable = aiAvailable; this.meter = meter;
    mkdirSync(join(cfg.dataDir, "live"), { recursive: true });
    mkdirSync(join(cfg.dataDir, "summaries"), { recursive: true });
    this.restore();
    setInterval(() => this.snapshotAll(), 20_000).unref();
    setInterval(() => this.reap(), 60_000).unref();
  }

  get activeCount() { return [...this.map.values()].filter((s) => s.status === "live").length; }

  create(subject: string, minutes: number, saveTranscript: boolean, seat?: { institutionId: string; seatId: string }): { session: Session; teacherKey: string } {
    if (this.activeCount >= this.cfg.maxActiveSessions) throw new Error("The server is at its live-session limit; try again soon.");
    const id = randomBytes(9).toString("base64url"), teacherKey = randomBytes(24).toString("base64url");
    const s: Session = { id, keyHash: hash(teacherKey).toString("hex"), subject: sanitizeText(subject, 80), createdAt: now(),
      endsAt: now() + Math.min(minutes, this.cfg.sessionMaxMinutes) * 60_000, endedAt: 0, status: "live", scene: emptyScene(),
      summary: "", concepts: [], history: [], saveTranscript, transcript: [], pending: "", lastPlanAt: 0, lastKeywords: [],
      aiCalls: 0, ai: "idle", aiNote: "", planning: false, capturing: false, clients: new Set(), timers: [], quizzes: [], ...seat };
    this.map.set(id, s);
    this.arm(s);
    this.snapshot(s);
    return { session: s, teacherKey };
  }

  get(id: string) { return this.map.get(id); }
  liveForSeat(seatId: string) { return [...this.map.values()].filter((s) => s.status === "live" && s.seatId === seatId).length; }

  isTeacher(s: Session, key: unknown): boolean {
    if (typeof key !== "string" || !key) return false;
    const a = hash(key), b = Buffer.from(s.keyHash, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  publicInfo(s: Session) {
    return { id: s.id, subject: s.subject, status: s.status, createdAt: s.createdAt, endsAt: s.endsAt, endedAt: s.endedAt,
      students: [...s.clients].filter((c) => c.role === "student").length };
  }
  status(s: Session) {
    return { t: "status", ai: this.aiAvailable() ? s.ai : "unavailable", note: s.aiNote, capturing: s.capturing,
      students: this.publicInfo(s).students, aiCalls: s.aiCalls, endsAt: s.endsAt };
  }

  join(s: Session, c: Client) {
    if (s.clients.size >= this.cfg.maxClientsPerSession) { c.close(4429, "session is full"); return false; }
    s.clients.add(c);
    c.send({ t: "hello", role: c.role, session: this.publicInfo(s), scene: s.scene, summary: c.role === "teacher" ? s.summary : undefined });
    this.broadcast(s, this.status(s));
    if (s.lab) c.send({ t: "lab", lab: s.lab });
    if (s.overlay) c.send({ t: "overlay", overlay: s.overlay });
    if (s.explain) c.send({ t: "explain", ...s.explain });
    if (s.model3d) c.send({ t: "model3d", model: s.model3d });
    if (s.ink?.length) c.send({ t: "ink_all", strokes: s.ink });
    if (s.poll) { c.send(this.pollMsg(s.poll)); if (s.poll.revealed) c.send(this.revealMsg(s.poll)); }
    if (s.status === "ended") c.send({ t: "ended", summary: this.summaryOf(s, c.role === "teacher") });
    return true;
  }
  leave(s: Session, c: Client) { s.clients.delete(c); if (s.status === "live") this.broadcast(s, this.status(s)); }

  broadcast(s: Session, msg: object, role?: "teacher" | "student") {
    for (const c of s.clients) if (!role || c.role === role) { try { c.send(msg); } catch { /* client gone */ } }
  }

  // -------------------------------------------------------------------------------- scene changes
  private commit(s: Session, plan: ScenePlan, source: string, provider?: string) {
    const { state, applied, rejected } = applyPlan(s.scene, plan);
    if (plan.summary) s.summary = plan.summary;
    if (plan.topic && plan.decision !== "none") {
      s.concepts = [...s.concepts.filter((c) => c !== plan.topic), plan.topic].slice(-MAX_CONCEPTS);
      s.history = [...s.history, { at: now(), topic: plan.topic, decision: plan.decision, source, provider }].slice(-MAX_HISTORY);
    }
    if (plan.decision === "none") return;
    s.scene = state;
    this.broadcast(s, { t: "scene", version: state.version, decision: plan.decision, ops: applied, topic: state.topic,
      caption: state.caption, a11y: state.a11y, source, provider });
    if (rejected.length) this.broadcast(s, { t: "note", text: `${rejected.length} drawing step(s) skipped`, detail: rejected.slice(0, 5) }, "teacher");
  }

  private local(s: Session, ops: Op[], source: string) {
    const { state, applied } = applyOps(s.scene, ops);
    if (!applied.length) return;
    s.scene = state;
    this.broadcast(s, { t: "scene", version: state.version, decision: "update", ops: applied, topic: state.topic, caption: state.caption, a11y: state.a11y, source });
  }

  /** Teacher control buttons and voice commands. Local ones need no AI. */
  async control(s: Session, action: string, text = "") {
    if (s.status !== "live") return;
    const st = steppable(s.scene);
    switch (action) {
      case "clear": return this.local(s, [{ op: "clear" }], "teacher");
      case "next": if (st) this.local(s, [{ op: "step", id: st.id, n: st.value + 1 }], "teacher"); return;
      case "prev": if (st) this.local(s, [{ op: "step", id: st.id, n: Math.max(0, st.value - 1) }], "teacher"); return;
      case "simplify": return this.runPlanner(s, "simplify", "", "Simplify the board.", true);
      case "redraw": return this.runPlanner(s, "redraw", s.transcript.slice(-3).join(" ") || s.pending, text || "Redraw this more clearly.", true);
      case "request": if (text.trim()) return this.runPlanner(s, "request", s.pending, text, true); return;
    }
  }

  /** A manual template/plan from the teacher (works with every AI provider offline). */
  manual(s: Session, raw: unknown): string | null {
    const { plan, dropped } = parsePlan({ ...(raw as object), schemaVersion: SCHEMA_VERSION });
    if (!plan || dropped.length) return dropped.join("; ") || "invalid plan"; // a template must be fully valid
    this.commit(s, plan, "manual");
    return null;
  }

  // -------------------------------------------------------------------------------- quizzes
  startPoll(s: Session, raw: unknown): string | null {
    if (s.status !== "live") return "the lesson has ended";
    const p = PollInput.safeParse(raw);
    if (!p.success) return p.error.issues[0]?.message ?? "invalid question";
    s.poll = { ...p.data, id: randomBytes(4).toString("hex"), revealed: false, votes: new Map() };
    this.broadcast(s, this.pollMsg(s.poll));
    return null;
  }
  /** A student's answer (callers only pass students). Re-voting with the same voter id changes the answer. */
  vote(s: Session, voter: unknown, id: unknown, choice: unknown) {
    const p = s.poll;
    if (!p || p.id !== id || p.revealed || typeof voter !== "string" || !VOTER.test(voter)) return;
    if (!Number.isInteger(choice) || (choice as number) < 0 || (choice as number) >= p.options.length) return;
    if (!p.votes.has(voter) && p.votes.size >= MAX_VOTERS) return;
    p.votes.set(voter, choice as number);
    this.broadcast(s, { t: "tally", id: p.id, ...this.counts(p) }, "teacher");
  }
  reveal(s: Session) {
    const p = s.poll;
    if (!p || p.revealed) return;
    p.revealed = true;
    const { counts, total } = this.counts(p);
    s.quizzes = [...s.quizzes, { question: p.question, answered: total, correct: counts[p.answer] }].slice(-50);
    this.broadcast(s, this.revealMsg(p));
  }
  closePoll(s: Session) { s.poll = undefined; this.broadcast(s, { t: "poll", poll: null }); }
  private counts(p: Poll) {
    const counts = p.options.map(() => 0);
    for (const v of p.votes.values()) counts[v]++;
    return { counts, total: p.votes.size };
  }
  /** The live quiz for students on the HTTP polling fallback (no answer until the reveal). */
  quizFor(s: Session) { return s.poll ? { poll: this.pollMsg(s.poll).poll, reveal: s.poll.revealed ? this.revealMsg(s.poll) : null } : null; }
  private pollMsg(p: Poll) { return { t: "poll", poll: { id: p.id, question: p.question, options: p.options } }; }
  private revealMsg(p: Poll) { return { t: "reveal", id: p.id, answer: p.answer, why: p.why, ...this.counts(p) }; }

  // -------------------------------------------------------------------------------- transcript pipeline
  async transcript(s: Session, raw: string) {
    if (s.status !== "live") return;
    const text = sanitizeText(raw, 2000);
    if (!text) return;
    if (s.saveTranscript) s.transcript.push(text);
    else s.transcript = [...s.transcript, text].slice(-3); // a little recent context for "redraw", never stored
    this.broadcast(s, { t: "transcript", text }, "teacher");
    s.pending = (s.pending + " " + text).trim().slice(-MAX_PENDING);
    const d = decide(text, { lastPlanAt: s.lastPlanAt, lastKeywords: s.lastKeywords, concepts: s.concepts }, now(), this.cfg.aiMinIntervalSec * 1000);
    if (d.action === "command") return this.control(s, d.command);
    if (d.action === "skip") {
      if (keywords(s.pending).length > 120) s.pending = s.pending.slice(-1500); // keep the buffer small
      this.broadcast(s, { t: "trigger", decision: "skip", reason: d.reason }, "teacher");
      return;
    }
    if (d.action === "hold") {
      this.broadcast(s, { t: "trigger", decision: "hold", reason: d.reason }, "teacher");
      const wait = s.lastPlanAt + this.cfg.aiMinIntervalSec * 1000 - now();
      s.holdTimer ??= setTimeout(() => { s.holdTimer = undefined; void this.runPlanner(s, "auto", s.pending, ""); }, Math.max(500, wait));
      return;
    }
    this.broadcast(s, { t: "trigger", decision: "plan", reason: d.reason }, "teacher");
    return this.runPlanner(s, "auto", s.pending, "");
  }

  private async runPlanner(s: Session, mode: PlanMode, speech: string, request: string, byTeacher = false) {
    if (s.status !== "live") return;
    if (s.planning) { s.aiNote = "busy: your latest words will be included in the next drawing"; this.broadcast(s, this.status(s)); return; }
    if (!byTeacher && s.aiCalls >= this.cfg.aiMaxCallsPerSession) {
      s.aiNote = "AI budget for this session used up: use templates or teacher requests"; this.broadcast(s, this.status(s)); return;
    }
    if (!this.aiAvailable()) { // nothing to call: don't spend the session budget or log failures
      s.aiNote = "AI is busy or not set up right now: use templates, or ask again in a minute."; this.broadcast(s, this.status(s)); return;
    }
    s.planning = true; s.ai = "thinking"; s.aiNote = ""; s.lastPlanAt = now(); s.aiCalls++;
    this.broadcast(s, this.status(s));
    const usedSpeech = speech;
    try {
      const denied = this.meter && s.institutionId ? await this.meter.deny(s) : "";
      if (denied) { s.ai = "idle"; s.aiNote = denied; s.aiCalls--; return; }
      const r = await this.planner.plan(mode, usedSpeech, { subject: s.subject, summary: s.summary, concepts: s.concepts, board: describeScene(s.scene) }, request);
      if (!r.cached && s.institutionId) this.meter?.record(s, "board", { provider: r.provider, tokensIn: r.tokensIn, tokensOut: r.tokensOut });
      if (s.status !== "live") return;
      s.pending = s.pending.startsWith(usedSpeech) ? s.pending.slice(usedSpeech.length).trim() : ""; // speech after the call stays queued
      s.ai = "idle"; s.aiNote = r.plan.decision === "none" ? "no new visual needed" : r.cached ? "reused a saved scene" : "";
      this.commit(s, r.plan, "ai", r.provider);
      s.lastKeywords = keywords(`${s.scene.topic} ${describeScene(s.scene)}`); // "repeat" = repeats what the board shows
      if (r.dropped.length) this.broadcast(s, { t: "note", text: `${r.dropped.length} unsupported drawing step(s) skipped`, detail: r.dropped.slice(0, 5) }, "teacher");
    } catch (e) {
      s.ai = "unavailable";
      s.aiNote = e instanceof AllProvidersFailed ? "AI is unavailable right now (all providers busy or out of quota). The lesson continues; use templates." : "AI request failed";
      console.error(`[session ${s.id}] planner failed: ${(e as Error).message}`);
    } finally {
      s.planning = false;
      if (s.status === "live") this.broadcast(s, this.status(s));
    }
  }

  /** Shows (or removes, with null) a 3D overlay on every screen. Returns a problem message for an invalid one. */
  setOverlay(s: Session, v: unknown): string {
    if (v === null) { s.overlay = null; this.broadcast(s, { t: "overlay", overlay: null }); return ""; }
    const r = parseOverlay(v);
    if ("error" in r) return r.error;
    s.overlay = r.overlay; this.broadcast(s, { t: "overlay", overlay: r.overlay }); return "";
  }

  /** Shows (or removes, with null) a Live Explainer scene on every screen at a step. Returns a problem message. */
  setExplain(s: Session, scene: unknown, step: unknown): string {
    if (scene === null) { s.explain = null; s.model3d = null; this.broadcast(s, { t: "explain", scene: null, step: 0 }); return ""; }
    const r = parseScene(scene);
    if ("error" in r) return r.error;
    const at = Math.min(r.scene.steps.length - 1, Math.max(0, Math.floor(Number(step)) || 0));
    s.explain = { scene: r.scene, step: at }; s.model3d = null; this.broadcast(s, { t: "explain", ...s.explain }, "student"); return "";
  }
  /** Shows (or removes) the 3D model for the current scene on every screen; it follows the scene's step. */
  setModel(s: Session, v: unknown): string {
    if (v === null) { s.model3d = null; this.broadcast(s, { t: "model3d", model: null }, "student"); return ""; }
    if (!s.explain) return "show an explainer scene first";
    const r = parseModel(v);
    if ("error" in r) return r.error;
    s.model3d = r.model; this.broadcast(s, { t: "model3d", model: r.model }, "student"); return "";
  }
  /** Moves the shown scene to another step (cheap: no scene resent). */
  explainStep(s: Session, step: unknown) {
    if (!s.explain) return;
    s.explain.step = Math.min(s.explain.scene.steps.length - 1, Math.max(0, Math.floor(Number(step)) || 0));
    this.broadcast(s, { t: "explain_step", step: s.explain.step }, "student");
  }

  // Whiteboard ink: finished strokes only (bounded per lesson); students get each one as it lands.
  addInk(s: Session, v: unknown): string {
    const r = Stroke.safeParse(v);
    if (!r.success) return r.error.issues[0].message;
    const ink = (s.ink ??= []);
    if (ink.length >= MAX_STROKES) return `the board holds at most ${MAX_STROKES} strokes: clear some first`;
    if (ink.some((x) => x.id === r.data.id)) return "";
    ink.push(r.data); this.broadcast(s, { t: "ink", stroke: r.data }); return "";
  }
  eraseInk(s: Session, ids: unknown) {
    if (!Array.isArray(ids) || !s.ink) return;
    const gone = new Set(ids.filter((x) => typeof x === "string").slice(0, 500));
    s.ink = s.ink.filter((x) => !gone.has(x.id));
    this.broadcast(s, { t: "ink_erase", ids: [...gone] });
  }
  clearInk(s: Session) { s.ink = []; this.broadcast(s, { t: "ink_all", strokes: [] }); }

  /** Opens (or closes, with null) a SQL lab on every student's screen. */
  setLab(s: Session, lab: Lab | null) {
    if (lab?.untrusted) { // AI-written: remember it so students' runs can find it (bounded per lesson)
      const m = (s.customLabs ??= new Map());
      if (!m.has(lab.id) && m.size >= 50) m.delete(m.keys().next().value!);
      m.set(lab.id, lab);
    }
    s.lab = lab && { id: lab.id, starter: lab.reference };
    this.broadcast(s, { t: "lab", lab: s.lab });
  }
  /** Counts a lab run (no student identity) and shows the teacher where the class is stuck. */
  labRun(s: Session, id: string, r: { ok: boolean; matchesReference?: boolean }) {
    const st = ((s.labStats ??= {})[id] ??= { runs: 0, errors: 0, matched: 0 });
    st.runs++; if (!r.ok) st.errors++; if (r.matchesReference) st.matched++;
    this.broadcast(s, { t: "labstats", id, ...st }, "teacher");
  }

  setCapturing(s: Session, on: boolean) { s.capturing = on; this.broadcast(s, this.status(s)); }

  // -------------------------------------------------------------------------------- lifecycle
  private arm(s: Session) {
    const left = s.endsAt - now();
    s.timers.push(setTimeout(() => this.broadcast(s, { t: "warn", text: "5 minutes left in this session" }), Math.max(0, left - 5 * 60_000)));
    s.timers.push(setTimeout(() => this.end(s, "time limit reached"), Math.max(0, left)));
  }

  end(s: Session, reason = "ended by the teacher") {
    if (s.status === "ended") return this.summaryOf(s);
    s.status = "ended"; s.endedAt = now(); s.timers.forEach(clearTimeout); s.timers = [];
    clearTimeout(s.holdTimer); s.holdTimer = undefined;
    const summary = { ...this.summaryOf(s), reason };
    writeAtomic(join(this.cfg.dataDir, "summaries", `${s.id}.json`), summary);
    rmSync(join(this.cfg.dataDir, "live", `${s.id}.json`), { force: true });
    this.broadcast(s, { t: "ended", summary }, "teacher");
    this.broadcast(s, { t: "ended", summary: { ...summary, transcript: undefined } }, "student"); // transcript: teacher only
    this.onEnd(s);
    return summary;
  }

  summaryOf(s: Session, withTranscript = true) {
    return { id: s.id, subject: s.subject, startedAt: s.createdAt, endedAt: s.endedAt || now(),
      minutes: Math.round(((s.endedAt || now()) - s.createdAt) / 60_000), lessonSummary: s.summary,
      visuals: s.history.filter((h) => h.decision !== "none").map((h) => ({ at: h.at, topic: h.topic, source: h.source })),
      aiCalls: s.aiCalls, quizzes: s.quizzes, labs: s.labStats ?? {}, finalScene: s.scene, transcript: withTranscript && s.saveTranscript ? s.transcript : undefined };
  }

  private snapshot(s: Session) {
    if (s.status !== "live") return;
    const { clients: _c, timers: _t, planning: _p, holdTimer: _h, poll: _q, ...rest } = s;
    // Crash recovery only. Speech the teacher didn't opt to keep is not written to disk.
    writeAtomic(join(this.cfg.dataDir, "live", `${s.id}.json`), { ...rest, pending: "", transcript: s.saveTranscript ? s.transcript : [] });
  }
  private snapshotAll() { for (const s of this.map.values()) this.snapshot(s); }

  /** After a restart: reload live sessions (clients reconnect and get the board back). */
  private restore() {
    for (const f of readdirSync(join(this.cfg.dataDir, "live"))) {
      try {
        const s = JSON.parse(readFileSync(join(this.cfg.dataDir, "live", f), "utf8")) as Session;
        Object.assign(s, { clients: new Set(), timers: [], planning: false, ai: "idle" as AiStatus, quizzes: s.quizzes ?? [] });
        this.map.set(s.id, s);
        if (s.endsAt <= now()) this.end(s, "time limit reached (server restarted)"); else this.arm(s);
      } catch (e) { console.error(`could not restore ${f}: ${(e as Error).message}`); }
    }
  }

  /** Drop ended sessions from memory after 30 minutes (their summary is on disk). */
  private reap() {
    for (const [id, s] of this.map) if (s.status === "ended" && now() - s.endedAt > 30 * 60_000) {
      for (const c of s.clients) c.close(1000, "session ended");
      this.map.delete(id);
    }
  }

  /** Called once when a lesson ends (index.ts writes the class notes). */
  onEnd: (s: Session) => void = () => {};

  /** Adds to a saved lesson summary (the class notes as they are written). */
  saveNotes(id: string, patch: Record<string, unknown>) {
    const cur = this.readSummary(id);
    if (cur) writeAtomic(join(this.cfg.dataDir, "summaries", `${id}.json`), { ...cur, ...patch });
  }

  readSummary(id: string) {
    if (!/^[A-Za-z0-9_-]{6,40}$/.test(id)) return null;
    try { return JSON.parse(readFileSync(join(this.cfg.dataDir, "summaries", `${id}.json`), "utf8")); } catch { return null; }
  }
}

function writeAtomic(path: string, data: unknown) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, path);
}
