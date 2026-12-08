// LiveBoard server: JSON API, WebSocket for live scene updates, and the built frontend (dist/), in one process.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { ADMIN_SETTABLE, config, isSecret, KEY_GROUPS, providers } from "./config.ts";
import { KeyStore, Ledger, Settings, toCsv } from "./admin.ts";
import { clipConfig, Clips } from "./clips.ts";
import { demoProvider, useDemo } from "./demo.ts";
import { acceptNotes, addTaught, notesMaterial, NOTES_PROMPT } from "./notes.ts";
import { testService, TESTS } from "./keytest.ts";
import { OverlayMaker, parseOverlayRequest } from "./overlay.ts";
import { Explainer, MAX_TRANSCRIPT, parseCodeRequest, parseLabRequest, parseModelRequest, parsePlanRequest, parseSceneRequest, type ModelRequest } from "./explainer.ts";
import { FileStore, dbStore } from "./store.ts";
import { LEVELS } from "./lessons.ts";
import { generateLesson, parseLessonRequest, savedLessonProblem } from "./lessons.ts";
import { Planner, PlanCache } from "./planner.ts";
import { makeProvider, Router } from "./router.ts";
import { customLab, loadLabs, SqlSandbox } from "./sandbox.ts";
import { Sessions, type Meter, type Session } from "./sessions.ts";
import { acceptBuddy, BUDDY_MAX_BODY, buddyPrompt, classContext, parseBuddyRequest, type BuddyRequest } from "./buddy.ts";
import { Tenants } from "./tenants.ts";
import { SpeechToText } from "./stt.ts";

// Provider keys come from the environment, overridden by keys an admin entered on the admin page (stored encrypted).
const keyStore = new KeyStore(join(config.dataDir, "keys.enc"), config.keysSecret);
const storedKeys = () => { try { return keyStore.load(); } catch { console.error("keys.enc could not be read (KEYS_SECRET changed?): using environment keys only"); return {}; } };
const settings = new Settings(join(config.dataDir, "admin.json")), ledger = new Ledger(join(config.dataDir, "usage.json"));
/** The AI providers to use: the real ones with keys, or the free demo stand-in (admin page: demo auto/on/off). */
const aiProviders = () => {
  const real = providers(storedKeys()).map((p) => makeProvider(p));
  return useDemo(settings.value.demo, real.some((p) => p.configured)) ? [demoProvider()] : real;
};
const router = new Router(aiProviders(), config.disabledProviders);
router.roles = settings.value.roles; router.onUsage = (u) => { if (u.provider !== "demo") ledger.add(u); };
const overBudget = () => { // paid AI and video pause for the month at the admin's budget
  const cap = settings.value.budgetUsd;
  return cap > 0 && ledger.spentThisMonth(settings.value) >= cap ? `This month's AI budget (US$ ${cap}) is used up. The owner can raise it on the admin page.` : "";
};
router.paused = overBudget;

/** The class notes, written once the lesson ends (and again if the teacher adds a transcript afterwards). */
async function writeNotes(s: Session) {
  const material = notesMaterial(s);
  if (!material) return sessions.saveNotes(s.id, { notesStatus: "none" });
  s.notesRuns = (s.notesRuns ?? 0) + 1;
  sessions.saveNotes(s.id, { notesStatus: "making" });
  try {
    const r = await router.complete({ role: "explain", system: NOTES_PROMPT, user: material, maxTokens: 10_000, temperature: 0.3 }, acceptNotes, 180_000);
    if (s.institutionId) meter?.record(s, "lesson", { provider: r.provider, tokensIn: r.completion.tokensIn, tokensOut: r.completion.tokensOut });
    sessions.saveNotes(s.id, { notesStatus: "ready", notes: r.value, notesError: undefined });
  } catch (e) {
    console.error(`notes for ${s.id} failed:`, (e as Error).message);
    sessions.saveNotes(s.id, { notesStatus: "failed", notesError: router.whyUnavailable() || "The AI could not write the notes. The teacher can try again by adding the transcript." });
  }
}
const demoClips = new Map<string, number>(); // demo mode: topic -> when its sample video was asked for
const clips = new Clips(join(config.dataDir, "clips")); clips.onUsage = (u) => ledger.add(u);
const allKeys = (): Record<string, string | undefined> => ({ ...process.env, ...storedKeys() }); // admin page wins over env
const planner = new Planner(router, new PlanCache(), { timeoutMs: config.aiTimeoutMs, maxTokens: config.aiMaxOutputTokens });
// Institutions mode (DATABASE_URL set): lessons need a seat key and AI use is metered per institution.
const tenants = config.databaseUrl ? await Tenants.connect(config.databaseUrl) : null;
const meter: Meter | undefined = tenants ? {
  deny: (s) => tenants.denyAi(s.institutionId!),
  record: (s, kind, u) => void tenants.record(s.institutionId!, s.seatId, s.id, kind, u),
} : undefined;
const sessions = new Sessions(config, planner, () => router.anyAvailable, meter);
sessions.onEnd = (s) => void writeNotes(s); // the class notes (lessons that ended while the server was down get none)
const overlays = new OverlayMaker();
const explainer = new Explainer(tenants ? dbStore(tenants) : new FileStore(join(config.dataDir, "cache"))); // made once, reused by every class
const labs = await loadLabs(), sandbox = new SqlSandbox(config.sandboxConcurrency);
const stt = new SpeechToText(config.stt);
const DIST = resolve(import.meta.dirname, "..", "dist");
const NOTEBOOKS = resolve(import.meta.dirname, "..", "courses", "notebooks");
// Python in the browser ("Explain my code"): Pyodide's core files, served from the pinned npm package, nothing else.
const PYODIDE = resolve(import.meta.dirname, "..", "node_modules", "pyodide");
const PYODIDE_FILE = /^\/pyodide\/0\.29\.5\/(pyodide\.mjs|pyodide\.asm\.js|pyodide\.asm\.wasm|python_stdlib\.zip|pyodide-lock\.json)$/;
// Only notebooks listed in the generated index are served, so the URL can never reach any other file.
const NOTEBOOK_INDEX: Record<string, string[]> = existsSync(join(NOTEBOOKS, "index.json")) ? JSON.parse(readFileSync(join(NOTEBOOKS, "index.json"), "utf8")) : {};

// ------------------------------------------------------------------------------------------- rate limiting
const buckets = new Map<string, number[]>();
function allow(key: string, limit: number, windowMs: number): boolean {
  const t = Date.now(), hits = (buckets.get(key) ?? []).filter((h) => t - h < windowMs);
  if (hits.length >= limit) { buckets.set(key, hits); return false; }
  hits.push(t); buckets.set(key, hits); return true;
}
setInterval(() => { const t = Date.now(); for (const [k, h] of buckets) if (!h.some((x) => t - x < 600_000)) buckets.delete(k); }, 60_000).unref();
const ipOf = (req: IncomingMessage) =>
  (process.env.TRUST_PROXY === "true" ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "") || req.socket.remoteAddress || "?";

// ------------------------------------------------------------------------------------------- helpers
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
  "permissions-policy": "microphone=(self), camera=(), geolocation=()",
};
function cors(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin;
  if (origin && config.allowedOrigins.includes(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
    res.setHeader("access-control-allow-headers", "content-type, x-teacher-key, authorization");
    res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
  }
}
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS });
  res.end(JSON.stringify(body));
}
async function body(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw Object.assign(new Error("request too large"), { status: 413 }); chunks.push(c as Buffer); }
  return Buffer.concat(chunks);
}
async function jsonBody(req: IncomingMessage, max = 64_000): Promise<Record<string, unknown>> {
  try { const v = JSON.parse((await body(req, max)).toString("utf8") || "{}"); return v && typeof v === "object" ? v : {}; }
  catch (e) { throw Object.assign(new Error((e as { status?: number }).status ? (e as Error).message : "invalid JSON"), { status: (e as { status?: number }).status ?? 400 }); }
}
/** The checks every AI request passes: a provider is up, the per-session cap, the institution's quota. */
async function aiGate(s: Session, capped: string | false): Promise<{ status: number; error: string } | null> {
  const down = router.whyUnavailable();
  if (down) return { status: 503, error: down };
  if (capped) return { status: 429, error: capped };
  const denied = meter && s.institutionId ? await meter.deny(s) : "";
  return denied ? { status: 402, error: denied } : null;
}
const teacherOnly = (s: Session, req: IncomingMessage) => sessions.isTeacher(s, req.headers["x-teacher-key"]);

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain",
  ".mjs": "text/javascript", ".wasm": "application/wasm", ".zip": "application/zip", ".webmanifest": "application/manifest+json" };
function serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
  if (!existsSync(DIST)) return json(res, 404, { error: "Frontend not built. Run: npm run build (or use npm run dev)." });
  let file = normalize(join(DIST, decodeURIComponent(path)));
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html"); // SPA routes
  const ext = extname(file), html = ext === ".html", fixedName = html || ext === ".webmanifest" || /\/icon-\d+\.png$/.test(file); // not content-hashed
  res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream", ...SECURITY_HEADERS,
    "cache-control": fixedName ? "no-cache" : "public, max-age=31536000, immutable",
    ...(html ? { "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'" } : {}) });
  createReadStream(file).pipe(res);
}

// ------------------------------------------------------------------------------------------- HTTP API
async function handle(req: IncomingMessage, res: ServerResponse) {
  cors(req, res);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url ?? "/", "http://x"), path = url.pathname, ip = ipOf(req);
  const nb = path.match(/^\/notebooks\/([a-z-]{1,40})\/([\w-]{1,40})\.ipynb$/);
  if (nb && Object.hasOwn(NOTEBOOK_INDEX, nb[1]) && NOTEBOOK_INDEX[nb[1]].includes(nb[2])) {
    res.writeHead(200, { "content-type": "application/x-ipynb+json", "content-disposition": `attachment; filename="${nb[2]}.ipynb"`,
      "cache-control": "no-cache", ...SECURITY_HEADERS });
    return void createReadStream(join(NOTEBOOKS, nb[1], `${nb[2]}.ipynb`)).pipe(res);
  }
  const py = path.match(PYODIDE_FILE);
  if (py && existsSync(join(PYODIDE, py[1]))) {
    res.writeHead(200, { "content-type": MIME[extname(py[1])], "cache-control": "public, max-age=31536000, immutable", ...SECURITY_HEADERS });
    return void createReadStream(join(PYODIDE, py[1])).pipe(res);
  }
  const clip = path.match(/^\/clips\/([0-9a-f]{24})\.mp4$/);
  if (clip) { // saved cinematic clips (names are hashes, so they never change: cache for a year)
    const file = join(config.dataDir, "clips", `${clip[1]}.mp4`);
    if (!existsSync(file)) return json(res, 404, { error: "No such clip." });
    res.writeHead(200, { "content-type": "video/mp4", "content-length": statSync(file).size, "cache-control": "public, max-age=31536000, immutable", ...SECURITY_HEADERS });
    return void createReadStream(file).pipe(res);
  }
  if (!path.startsWith("/api/")) return serveStatic(req, res, path);
  // Generous: a whole school may share one IP.
  if (!allow(`api:${ip}`, 1200, 60_000)) return json(res, 429, { error: "Too many requests; slow down." });

  if (path === "/api/health") return json(res, 200, { ok: true, activeSessions: sessions.activeCount,
    ai: router.report().map(({ name, configured, available, status }) => ({ name, configured, available, status })), stt: stt.available, institutions: !!tenants,
    limits: { sessionMaxMinutes: config.sessionMaxMinutes, aiMinIntervalSec: config.aiMinIntervalSec } });

  if (path === "/api/sessions" && req.method === "POST") {
    if (!allow(`create:${ip}`, 30, 10 * 60_000)) return json(res, 429, { error: "Too many sessions started from here; wait a few minutes." });
    const b = await jsonBody(req);
    if (b.consent !== true) return json(res, 400, { error: "The teacher must accept the audio and privacy notice first." });
    const minutes = Number(b.minutes) > 0 ? Number(b.minutes) : config.sessionMaxMinutes;
    let seat: { institutionId: string; seatId: string } | undefined;
    if (tenants) {
      const found = await tenants.seat(String(req.headers.authorization ?? "").replace(/^Bearer /, ""));
      if (!found) return json(res, 401, { error: "Enter your institution's seat key to start a lesson." });
      if (!found.active) return json(res, 403, { error: "Your institution's licence is not active. Contact your administrator." });
      if (sessions.liveForSeat(found.seatId) >= config.seatsLiveMax) return json(res, 429, { error: `This seat already has ${config.seatsLiveMax} live lessons. End one first.` });
      seat = { institutionId: found.institutionId, seatId: found.seatId };
    }
    try {
      const { session, teacherKey } = sessions.create(String(b.subject ?? ""), minutes, b.saveTranscript === true, seat);
      return json(res, 201, { session: sessions.publicInfo(session), teacherKey });
    } catch (e) { return json(res, 503, { error: (e as Error).message }); }
  }

  if (path === "/api/labs/sql" && req.method === "POST") { // SQL labs (students and teachers)
    const b = await jsonBody(req), s = typeof b.session === "string" ? sessions.get(b.session) : undefined;
    const teacher = !!s && sessions.isTeacher(s, req.headers["x-teacher-key"]);
    // Course labs by id; AI-written labs by id once the teacher opened them, or sent in full by the teacher to try.
    const lab = typeof b.lab === "string" ? labs.get(b.lab) ?? s?.customLabs?.get(b.lab) : teacher ? customLab(b.custom) : undefined;
    if (!lab) return json(res, 404, { error: "Unknown lab." });
    if (typeof b.query !== "string" || !b.query.trim()) return json(res, 400, { error: "Write a query first." });
    if (s && s.status !== "live") return json(res, 409, { error: "This lesson has ended." });
    if (!s && tenants) return json(res, 403, { error: "Labs run inside a live lesson started with an institution seat." });
    // A whole class may share one IP, so live lessons are limited per session; practice outside a lesson per IP.
    if (!(s ? allow(`lab:${s.id}`, 600, 60_000) : allow(`lab:${ip}`, 30, 60_000))) return json(res, 429, { error: "Too many runs; wait a moment." });
    const r = await sandbox.run(lab, b.query);
    if (s && !teacher) sessions.labRun(s, lab.id, r); // class stats: students only
    if (s?.institutionId) meter?.record(s, "sandbox");
    return json(res, 200, r);
  }

  const m = path.match(/^\/api\/sessions\/([A-Za-z0-9_-]{6,40})(\/[a-z]+)?$/);
  if (m) {
    const s = sessions.get(m[1]), action = m[2] ?? "";
    if (action === "/summary") { // public by session id, so never includes the transcript (the teacher gets it over the socket)
      const sum = sessions.readSummary(m[1]) ?? (s?.status === "ended" ? sessions.summaryOf(s, false) : null); // the file has the notes
      return sum ? json(res, 200, { ...sum, transcript: undefined }) : json(res, 404, { error: "No summary for this session (yet)." }); }
    if (!s) return json(res, 404, { error: "Session not found or already closed." });
    if (action === "" && req.method === "GET") return json(res, 200, sessions.publicInfo(s));
    // Polling fallback for students whose network blocks WebSockets: the board, the live quiz, and voting.
    if (action === "/scene" && req.method === "GET") return json(res, 200, { session: sessions.publicInfo(s), scene: s.scene, quiz: sessions.quizFor(s), lab: s.lab ?? null,
      overlay: s.overlay ?? null, ink: s.ink ?? [], explain: s.explain ?? null, model3d: s.model3d ?? null });
    if (action === "/vote" && req.method === "POST") { const b = await jsonBody(req); sessions.vote(s, b.voter, b.id, b.choice); return json(res, 200, { ok: true }); }
    if ((action === "/buddy" || action === "/buddymodel") && req.method === "POST") { // LiveBoard Buddy: a student's question about their shared screen.
      // Open to anyone with the class code, like the board; AI_BUDDY_PER_SESSION caps the whole class (0 turns it off).
      if (s.status !== "live") return json(res, 410, { error: "This class has ended." });
      if (!allow(`buddy:${s.id}:${ip}`, 120, 60_000)) return json(res, 429, { error: "Too many questions; wait a moment." });
      const b = await jsonBody(req, action === "/buddy" ? BUDDY_MAX_BODY : 8_000);
      const r = action === "/buddy" ? parseBuddyRequest(b) : parseModelRequest({ topic: b.topic, question: b.question });
      if (typeof r === "string") return json(res, 400, { error: r });
      if (action === "/buddymodel") { const hit = await explainer.cachedModel(r as ModelRequest); if (hit) return json(res, 200, { model3d: hit, cached: true }); }
      const stop = await aiGate(s, (s.buddy ?? 0) >= config.buddyPerSession && (config.buddyPerSession ? `This class already asked the buddy ${config.buddyPerSession} questions.` : "LiveBoard Buddy is turned off on this server."));
      if (stop) return json(res, stop.status, { error: stop.error });
      s.buddy = (s.buddy ?? 0) + 1; s.aiCalls++;
      try { // the screenshots live only in this request: never stored or logged
        if (action === "/buddymodel") { // the 3D model the buddy puts over the screen: built once per topic, then reused
          const out = await explainer.model(router, r as ModelRequest);
          if (s.institutionId) meter?.record(s, "board", { provider: out.provider, tokensIn: out.tokensIn, tokensOut: out.tokensOut });
          return json(res, 200, { model3d: out.model3d, cached: out.cached });
        }
        const q = r as BuddyRequest, p = buddyPrompt(q, classContext(s));
        const out = await router.complete({ ...p, role: "buddy", images: q.images, maxTokens: 1500, temperature: 0.3 }, (t) => acceptBuddy(t, q.size), Math.max(config.aiTimeoutMs, 45_000));
        if (s.institutionId) meter?.record(s, "board", { provider: out.provider, tokensIn: out.completion.tokensIn, tokensOut: out.completion.tokensOut });
        return json(res, 200, { answer: out.value, provider: out.provider });
      } catch (e) { console.error("buddy failed:", (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not answer. Try again." }); }
    }
    if (!teacherOnly(s, req)) return json(res, 403, { error: "Teacher key required." });
    if (action === "/clip") { // a cinematic clip for a topic (Higgsfield): made once per topic, then reused by every class
      const topic = String((req.method === "POST" ? (await jsonBody(req, 4000)).topic : url.searchParams.get("topic")) ?? "").trim().slice(0, 160);
      if (topic.length < 2) return json(res, 400, { error: "Give the topic of the clip." });
      if (!clipConfig(allKeys()) && router.report().some((p) => p.name === "demo")) { // demo: a sample video after a short wait, free
        if (demoClips.size > 500) demoClips.clear();
        if (req.method === "POST" && !demoClips.has(topic)) demoClips.set(topic, Date.now());
        const t0 = demoClips.get(topic);
        return json(res, 200, !t0 ? { status: "none" } : Date.now() - t0 < 12_000 ? { status: "working" } : { status: "ready", url: "/demo/clip.mp4" });
      }
      const now = clips.state(topic);
      if (req.method !== "POST" || now?.status === "ready" || now?.status === "working") return json(res, 200, now ?? { status: "none" });
      const cfg = clipConfig(allKeys());
      if (!cfg) return json(res, 503, { error: "Videos need a Gemini key (Veo Fast) or a Higgsfield key: admin page → API keys." });
      if (overBudget()) return json(res, 429, { error: overBudget() });
      if ((s.clips ?? 0) >= config.clipsPerSession) return json(res, 429, { error: `This lesson already made ${config.clipsPerSession} new clips.` });
      const st = clips.start(topic, cfg, router, () => { if (s.institutionId) meter?.record(s, "board", { provider: cfg.provider, seconds: cfg.seconds }); });
      if (st.status === "working") s.clips = (s.clips ?? 0) + 1;
      return json(res, st.status === "failed" ? 502 : 202, st);
    }
    if (action === "/lesson" && req.method === "POST") { // Workbench: draft a whole lesson with the AI router
      const r = parseLessonRequest(await jsonBody(req));
      if (typeof r === "string") return json(res, 400, { error: r });
      const stop = await aiGate(s, (s.lessons ?? 0) >= config.lessonsPerSession && `This session already generated ${config.lessonsPerSession} lessons.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.lessons = (s.lessons ?? 0) + 1; s.aiCalls++; // counted on the session: a time-window limiter would reset when idle
      try {
        const out = await generateLesson(router, r, { sandbox, overlays });
        if (s.institutionId) meter?.record(s, "lesson", { provider: out.provider, tokensIn: out.tokensIn, tokensOut: out.tokensOut });
        return json(res, 200, { lesson: out.lesson, dropped: out.dropped, provider: out.provider, model: out.model });
      }
      catch (e) { console.error("lesson generation failed:", (e as Error).message); return json(res, 502, { error: "The AI could not produce a usable lesson. Try again or rephrase the topic." }); }
    }
    if (action === "/overlay" && req.method === "POST") { // AI 3D overlay for a beat (shown with the "overlay" WS message)
      const r = parseOverlayRequest(await jsonBody(req));
      if (typeof r === "string") return json(res, 400, { error: r });
      const hit = overlays.cached(r);
      if (hit) return json(res, 200, hit);
      const stop = await aiGate(s, (s.overlays ?? 0) >= config.overlaysPerSession && `This lesson already made ${config.overlaysPerSession} 3D overlays.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.overlays = (s.overlays ?? 0) + 1; s.aiCalls++;
      try {
        const out = await overlays.make(router, r);
        if (s.institutionId) meter?.record(s, "board", { provider: out.provider, tokensIn: out.tokensIn, tokensOut: out.tokensOut });
        return json(res, 200, out);
      } catch (e) { console.error("overlay failed:", (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not make a usable 3D overlay. Try again." }); }
    }
    if (action === "/explain" && req.method === "POST") { // Live Explainer: one narrated, animated part
      const r = parseSceneRequest(await jsonBody(req, 64_000));
      if (typeof r === "string") return json(res, 400, { error: r });
      const hit = await explainer.cachedScene(r);
      if (hit) { addTaught(s, hit); return json(res, 200, { scene: hit, provider: "cache", cached: true }); }
      const stop = await aiGate(s, (s.scenes ?? 0) >= config.scenesPerSession && `This lesson already made ${config.scenesPerSession} explainer parts.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.scenes = (s.scenes ?? 0) + 1; s.aiCalls++;
      try {
        const out = await explainer.scene(router, r);
        addTaught(s, out.scene);
        if (s.institutionId) meter?.record(s, "board", { provider: out.provider, tokensIn: out.tokensIn, tokensOut: out.tokensOut });
        return json(res, 200, { scene: out.scene, provider: out.provider, model: out.model, cached: false });
      } catch (e) { console.error("explainer scene failed:", (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not draw this part. Try again." }); }
    }
    if (action === "/codelab" && req.method === "POST") { // a program for a code lab: write it, fix it after a failed run, or improve it
      const r = parseLabRequest(await jsonBody(req, 64_000));
      if (typeof r === "string") return json(res, 400, { error: r });
      const stop = await aiGate(s, (s.scenes ?? 0) >= config.scenesPerSession && `This lesson already made ${config.scenesPerSession} explainer parts.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.scenes = (s.scenes ?? 0) + 1; s.aiCalls++;
      try {
        const { tokensIn, tokensOut, ...out } = await explainer.lab(router, r);
        if (s.institutionId) meter?.record(s, "board", { provider: out.provider, tokensIn, tokensOut });
        return json(res, 200, out);
      } catch (e) { console.error("code lab failed:", (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not write the program. Try again." }); }
    }
    if (action === "/codewalk" && req.method === "POST") { // "Explain my code": narrate a real run of the learner's program
      const r = parseCodeRequest(await jsonBody(req, 400_000));
      if (typeof r === "string") return json(res, 400, { error: r });
      const stop = await aiGate(s, (s.scenes ?? 0) >= config.scenesPerSession && `This lesson already made ${config.scenesPerSession} explainer parts.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.scenes = (s.scenes ?? 0) + 1; s.aiCalls++;
      try {
        const out = await explainer.codeWalk(router, r);
        if (!out.cached && s.institutionId) meter?.record(s, "board", { provider: out.provider, tokensIn: out.tokensIn, tokensOut: out.tokensOut });
        return json(res, 200, { scene: out.scene, provider: out.provider, cached: out.cached });
      } catch (e) { console.error("code walk failed:", (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not explain this code. Try again." }); }
    }
    if (action === "/model" && req.method === "POST") { // the 3D engine's model for a part, built on the spot (or reused)
      const r = parseModelRequest(await jsonBody(req, 64_000));
      if (typeof r === "string") return json(res, 400, { error: r });
      const hit = await explainer.cachedModel(r);
      if (hit) return json(res, 200, { model3d: hit, provider: "cache", cached: true });
      const stop = await aiGate(s, (s.scenes ?? 0) >= config.scenesPerSession && `This lesson already made ${config.scenesPerSession} explainer parts and 3D models.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.scenes = (s.scenes ?? 0) + 1; s.aiCalls++;
      try {
        const out = await explainer.model(router, r);
        if (s.institutionId) meter?.record(s, "board", { provider: out.provider, tokensIn: out.tokensIn, tokensOut: out.tokensOut });
        return json(res, 200, { model3d: out.model3d, provider: out.provider, model: out.model, cached: false });
      } catch (e) { console.error("3D model failed:", (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not build a usable 3D model. Try again." }); }
    }
    if ((action === "/plan" || action === "/transcript") && req.method === "POST") { // a course plan from a topic or a lecture transcript
      const b = await jsonBody(req, action === "/plan" ? 16_000 : MAX_TRANSCRIPT * 4);
      const level = LEVELS.find((l) => l === b.level) ?? "beginner";
      const plan = action === "/plan" ? parsePlanRequest(b) : null, text = typeof b.text === "string" ? b.text.trim() : "";
      if (typeof plan === "string") return json(res, 400, { error: plan });
      if (!plan && text.length < 40) return json(res, 400, { error: "Paste or upload a transcript (at least a few sentences)." });
      if (!plan && text.length > MAX_TRANSCRIPT) return json(res, 400, { error: `The transcript is too long (max ${MAX_TRANSCRIPT} characters, about 3 hours of speech). Split it.` });
      const stop = await aiGate(s, (s.lessons ?? 0) >= config.lessonsPerSession && `This session already planned ${config.lessonsPerSession} courses or lessons.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.lessons = (s.lessons ?? 0) + 1; s.aiCalls++;
      try {
        const { tokensIn, tokensOut, ...out } = plan ? await explainer.plan(router, plan) : await explainer.transcript(router, text, level);
        const paras = (out as { paragraphs?: string[] }).paragraphs; if (paras) (s.sources ??= []).push(paras.join("\n\n")); // the lecture, for the class notes
        if (s.institutionId) meter?.record(s, "lesson", { provider: out.provider, tokensIn, tokensOut });
        return json(res, 200, out);
      } catch (e) { console.error(`explainer ${action} failed:`, (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not build the course plan. Try again." }); }
    }
    if (action === "/grill" && req.method === "POST") { // 5 questions (with default answers) before a course is planned
      const b = await jsonBody(req, 4_000), r = parsePlanRequest(b);
      if (typeof r === "string") return json(res, 400, { error: r });
      const stop = await aiGate(s, (s.lessons ?? 0) >= config.lessonsPerSession && `This session already planned ${config.lessonsPerSession} courses or lessons.`);
      if (stop) return json(res, stop.status, { error: stop.error });
      s.aiCalls++;
      try {
        const { tokensIn, tokensOut, ...out } = await explainer.grill(router, r.topic, r.level);
        if (s.institutionId) meter?.record(s, "lesson", { provider: out.provider, tokensIn, tokensOut });
        return json(res, 200, out);
      } catch (e) { console.error("grill failed:", (e as Error).message); return json(res, 502, { error: router.whyUnavailable() || "The AI could not suggest questions. Plan without them, or try again." }); }
    }
    if (action === "/notes" && req.method === "POST") { // the teacher adds a lecture transcript to today's notes
      const text = String((await jsonBody(req, MAX_TRANSCRIPT * 4)).text ?? "").trim();
      if (text.length < 40 || text.length > MAX_TRANSCRIPT) return json(res, 400, { error: `Paste the lecture transcript (40 to ${MAX_TRANSCRIPT} characters).` });
      (s.sources ??= []).push(text);
      if (s.status !== "ended") return json(res, 200, { notesStatus: "later", note: "Added: the notes are written when the class ends." });
      if ((s.notesRuns ?? 0) >= 5) return json(res, 429, { error: "These notes were already rewritten 5 times." });
      void writeNotes(s);
      return json(res, 202, { notesStatus: "making" });
    }
    if (action === "/library") { // the institution's shared lessons (institutions mode only)
      const inst = s.institutionId;
      if (!tenants || !inst) return json(res, 404, { error: "The shared library needs institutions mode." });
      if (req.method === "GET") {
        const id = url.searchParams.get("id");
        if (!id) return json(res, 200, await tenants.listLessons(inst));
        const l = await tenants.lesson(inst, id);
        return l ? json(res, 200, l) : json(res, 404, { error: "No such lesson in your institution's library." });
      }
      if (req.method === "POST") {
        const b = await jsonBody(req, 400_000);
        if (typeof b.delete === "string") return json(res, 200, { deleted: await tenants.deleteLesson(inst, b.delete) });
        const problem = savedLessonProblem(b.lesson);
        if (problem) return json(res, 400, { error: `Can't share this lesson: ${problem}.` });
        await tenants.saveLesson(inst, s.seatId, b.lesson as { id: string; title: string });
        return json(res, 200, { ok: true });
      }
    }
    if (action === "/end" && req.method === "POST") return json(res, 200, sessions.end(s));
    if (action === "/transcribe" && req.method === "POST") {
      if (!allow(`stt:${s.id}`, 15, 60_000)) return json(res, 429, { error: "Too many audio chunks; wait a moment." });
      const mime = String(req.headers["content-type"] ?? "");
      if (!/^audio\/(webm|ogg|mp4|mpeg|wav)/.test(mime)) return json(res, 415, { error: "Send audio/webm, ogg, mp4 or wav." });
      const audio = await body(req, 6_000_000);
      try {
        const text = await stt.transcribe(audio, mime, url.searchParams.get("lang") ?? undefined);
        if (text) void sessions.transcript(s, text);
        return json(res, 200, { text });
      } catch (e) { return json(res, 502, { error: (e as Error).message }); }
    }
  }

  if (path.startsWith("/api/admin/")) {
    if (!config.adminToken || req.headers.authorization !== `Bearer ${config.adminToken}`) return json(res, 401, { error: "Admin token required." });
    if (path === "/api/admin/providers" && req.method === "GET") return json(res, 200, router.report());
    if (path === "/api/admin/keys") { // provider keys and models: values never leave the server, only whether each is set
      if (req.method === "PUT") { keyStore.save((await jsonBody(req, 16_000)).values as Record<string, unknown> ?? {}); router.replace(aiProviders()); }
      const stored = storedKeys();
      const group = (k: string) => Object.entries(KEY_GROUPS).find(([, ks]) => (ks as readonly string[]).includes(k))![0];
      return json(res, 200, { storeReady: keyStore.ready, providers: providers().map((p) => p.name), tests: TESTS,
        fields: ADMIN_SETTABLE.map((k) => { const v = stored[k] ?? process.env[k] ?? ""; return { name: k, group: group(k), secret: isSecret(k), set: !!v, from: stored[k] ? "admin page" : v ? "environment" : "",
          hint: !v ? "" : isSecret(k) ? `…${v.slice(-4)}` : v }; }) });
    }
    if (path === "/api/admin/test" && req.method === "POST") { // one live call to check a key
      const id = String((await jsonBody(req, 1000)).id ?? "");
      if (!TESTS.some((t) => t.id === id)) return json(res, 400, { error: "Unknown service." });
      if (!allow("admin-test", 30, 60_000)) return json(res, 429, { error: "Too many tests; wait a minute." });
      return json(res, 200, await testService(id, allKeys()));
    }
    if (path === "/api/admin/settings") { // who does what, prices, markup
      if (req.method === "PUT") { settings.update(await jsonBody(req, 64_000), providers().map((p) => p.name.split(":")[0])); router.roles = settings.value.roles; router.replace(aiProviders()); }
      return json(res, 200, settings.value);
    }
    if (path === "/api/admin/usage" && req.method === "GET") { // this month's (or ?month=YYYY-MM) AI use, cost and what to charge
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") ?? "") ? url.searchParams.get("month")! : new Date().toISOString().slice(0, 7);
      const r = ledger.report(month, settings.value), modelOf = new Map(router.report().map((p) => [p.name, p.model])), clip = clipConfig(allKeys());
      if (clip) modelOf.set(clip.provider, clip.path); // video is priced per second, under the clip model's price
      const institutions = tenants ? (await tenants.usageByProvider(month)).map((u) => {
        const [pin, pout] = settings.value.prices[modelOf.get(u.provider) ?? ""] ?? [0, 0], cost = (u.tokensIn * pin + u.tokensOut * pout) / 1e6 + u.seconds * pin;
        return { ...u, model: modelOf.get(u.provider) ?? "", costUsd: Math.round(cost * 1e4) / 1e4, chargeUsd: Math.round(cost * settings.value.markup * 1e4) / 1e4 };
      }) : null;
      if (url.searchParams.get("format") === "csv") {
        res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="liveboard-usage-${month}.csv"`, "cache-control": "no-store", ...SECURITY_HEADERS });
        return res.end(toCsv(institutions ?? r.rows));
      }
      return json(res, 200, { ...r, institutions });
    }
    if (path === "/api/admin/institutions" && req.method === "GET") return tenants ? json(res, 200, await tenants.report()) : json(res, 404, { error: "Institutions mode is off (no DATABASE_URL)." });
    const p = path.match(/^\/api\/admin\/providers\/([a-z]+)$/);
    if (p && req.method === "PUT") { const b = await jsonBody(req); return router.setEnabled(p[1], b.enabled === true) ? json(res, 200, router.report()) : json(res, 404, { error: "unknown provider" }); }
  }
  return json(res, 404, { error: "Not found" });
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    const status = (e as { status?: number }).status ?? 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) json(res, status, { error: status === 500 ? "Server error" : (e as Error).message }); else res.end();
  });
});

// A bug in one lesson must never take down the others.
process.on("unhandledRejection", (e) => console.error("unhandled rejection:", e));

// ------------------------------------------------------------------------------------------- WebSocket
// Students: read-only stream of the board. Teacher: authenticates with the teacher key in the first message
// (never in the URL, so it doesn't end up in logs), then sends transcript chunks and controls.
const wss = new WebSocketServer({ noServer: true, maxPayload: 64_000 });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x"), origin = req.headers.origin, host = req.headers.host;
  let sameOrigin = false;
  try { sameOrigin = !origin || (!!host && new URL(origin).host === host) || config.allowedOrigins.includes(origin); } catch { /* malformed Origin */ }
  if (url.pathname !== "/ws" || !sameOrigin) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws, url.searchParams.get("session") ?? "", ipOf(req)));
});

function onSocket(ws: WebSocket, sessionId: string, ip: string) {
  const s = sessions.get(sessionId);
  if (!s) { ws.close(4404, "session not found"); return; }
  let client: { role: "teacher" | "student"; send(m: object): void; close(c?: number, r?: string): void } | null = null;
  const send = (m: object) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  const authTimer = setTimeout(() => { if (!client) ws.close(4401, "join message expected"); }, 10_000);
  let alive = true;
  ws.on("pong", () => { alive = true; });
  const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 25_000);

  let msgs = 0; // per connection: a whole school often shares one IP, so per-IP limits would block real classes
  const msgReset = setInterval(() => { msgs = 0; }, 10_000);
  ws.on("message", (data) => {
    if (++msgs > (client?.role === "teacher" ? 300 : 40)) return send({ t: "error", text: "too many messages" }); // teachers: one message per pen stroke
    let m: Record<string, unknown>;
    try { m = JSON.parse(String(data)); } catch { return send({ t: "error", text: "invalid message" }); }
    if (!m || typeof m !== "object" || Array.isArray(m)) return send({ t: "error", text: "invalid message" });
    try { onMessage(m); } catch (e) { console.error(e); send({ t: "error", text: "server error" }); }
  });
  const onMessage = (m: Record<string, unknown>) => {
    if (!client) {
      if (m.t !== "join") return ws.close(4401, "join message expected");
      const role = m.role === "teacher" ? "teacher" : "student";
      if (role === "teacher" && !sessions.isTeacher(s, m.key)) return ws.close(4403, "wrong teacher key");
      client = { role, send, close: (c, r) => ws.close(c, r) };
      clearTimeout(authTimer);
      sessions.join(s, client);
      return;
    }
    if (m.t === "ping") return send({ t: "pong" });
    if (m.t === "sync") return send({ t: "snapshot", scene: s.scene });
    if (m.t === "vote") return client.role === "student" ? sessions.vote(s, m.voter, m.id, m.choice) : undefined;
    if (client.role !== "teacher") return; // students can only vote
    if (m.t === "transcript" && typeof m.text === "string") return void sessions.transcript(s, m.text);
    if (m.t === "control" && typeof m.action === "string") return void sessions.control(s, m.action, typeof m.text === "string" ? m.text : "");
    if (m.t === "manual") { const err = sessions.manual(s, m.plan); if (err) send({ t: "error", text: `Template not valid: ${err}` }); return; }
    if (m.t === "poll") { const err = sessions.startPoll(s, m.poll); if (err) send({ t: "error", text: `Quiz not valid: ${err}` }); return; }
    if (m.t === "reveal") return sessions.reveal(s);
    if (m.t === "poll_close") return sessions.closePoll(s);
    if (m.t === "capture") return sessions.setCapturing(s, m.on === true);
    if (m.t === "overlay") { const err = sessions.setOverlay(s, m.overlay ?? null); if (err) send({ t: "error", text: `3D overlay not valid: ${err}` }); return; }
    if (m.t === "explain") { const err = sessions.setExplain(s, m.scene ?? null, m.step); if (err) send({ t: "error", text: `Explainer scene not valid: ${err}` }); return; }
    if (m.t === "explain_step") return sessions.explainStep(s, m.step);
    if (m.t === "model3d") { const err = sessions.setModel(s, m.model ?? null); if (err) send({ t: "error", text: `3D model not valid: ${err}` }); return; }
    if (m.t === "ink") { const err = sessions.addInk(s, m.stroke); if (err) send({ t: "error", text: `Drawing not saved: ${err}` }); return; }
    if (m.t === "ink_erase") return sessions.eraseInk(s, m.ids);
    if (m.t === "ink_clear") return sessions.clearInk(s);
    if (m.t === "lab") { // open a course SQL lab on students' screens (null closes it)
      return sessions.setLab(s, (typeof m.lab === "string" ? labs.get(m.lab) : customLab(m.custom)) ?? null);
    }
    if (m.t === "end") return void sessions.end(s);
  };
  ws.on("close", () => { clearTimeout(authTimer); clearInterval(ping); clearInterval(msgReset); if (client) sessions.leave(s, client); });
  ws.on("error", () => ws.terminate());
}

server.listen(config.port, config.host, () => {
  const ai = router.report().filter((p) => p.configured).map((p) => `${p.name} (${p.model})`);
  console.log(`LiveBoard on http://localhost:${config.port}`);
  console.log(`AI providers: ${ai.join(" -> ") || "none configured (manual templates only)"}; speech-to-text: ${stt.available ? "Groq Whisper" : "browser only"}`);
});
export { server };
for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => { ledger.flush(); process.exit(0); }); // keep the last seconds of usage
