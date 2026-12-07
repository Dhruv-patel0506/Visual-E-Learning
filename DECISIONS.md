# Architecture decisions

## D1 — Declarative LessonSpec plus a vetted renderer (no model-written HTML)
**Context:** Lessons must look as good as the reference tutorial, and they must look consistent from one lesson to the next.
**Options:** (a) the LLM writes the whole HTML; (b) the LLM picks declarative blocks and a fixed runtime renders them.
**Decision:** (b). **Tradeoffs:** new kinds of visual need a new block in the runtime, but output is safe, consistent, cheap to re-theme and testable. **Revisit:** if teachers need fully bespoke simulations, add a sandboxed and reviewed "custom" block.

## D2 — Modular monolith, a DB-backed job queue and SQLite by default
**Context:** The initial host is a single Hostinger VPS, and throughput is bounded by LLM latency, not CPU.
**Decision:** a FastAPI app plus N worker processes claiming runs atomically from the DB. There is no Redis or Celery yet. SQLAlchemy keeps PostgreSQL a config change away.
**Revisit:** more than about 4 concurrent workers, or the move to PostgreSQL. At that point add Postgres row-level security and consider a broker.

## D3 — Claude for clean, translate, understand, research and compose; offline baseline otherwise
**Context:** The owner chose an LLM-first approach with option (b) translation to English. Strong Gujarati/Hindi/Hinglish handling plus web research is needed now; training custom models comes later.
**Decision:** a `ClaudeProvider` behind the `LLMProvider` interface, using `claude-opus-5-5`, adaptive thinking, `effort=high`, structured outputs, web search and server-side refusal fallbacks (`fallbacks: "default"`). There is never a silent fallback to a different provider. Without a key, the labelled offline baseline runs instead.
**Revisit:** cost per lecture once it has been measured. Options then are cheaper models for clean/translate and the Batches API for bulk backfills.

## D4 — Research sources are only kept if web search actually returned them
Prevents made-up citations. `intelligence.research` filters URLs against the search results.

## D6 — Students are anonymised at the refine stage
Real transcripts contain students' names, jobs and personal talk. Speaker names are kept only in the raw ingest artifact (institution-owned source). Every later artifact, the LLM prompts and the frontend package use role labels. The teacher is identified from `_batch.json` faculty ids.

## D7 — Own scraper instead of relying only on search snippets
Lessons and the future RAG librarian need full, citable source text. Discovery (Claude web search or Wikipedia) is separate from fetching. The scraper does SSRF checks on every redirect hop, respects robots.txt, rate-limits per host and caches in `web_documents`. Notes are grounded in the scraped text, and URLs that search didn't return are dropped.

## D8 — LessonPackage JSON is the product output; HTML is a preview
The frontend design is not final. The package is a versioned, frontend-agnostic contract (`docs/OUTPUT_PACKAGE.md`), so frontend work can proceed in parallel and re-theming never requires re-processing.

## D9 — Students pay for the librarian, not for their own lessons
Lessons of the courses a student is enrolled in stay free (the institution provides them). The AI librarian is the paid plan, because it has a running cost (LLM tokens and the scraped library). Razorpay was chosen because the business and students are in India (UPI, cards, netbanking). It sits behind a small provider interface, and plans are activated only from server-verified signatures (checkout or webhook).

## D10 — Training data only with institution opt-in
Exports include only institutions that opted in (audited), and are versioned with checksums and split by lecture. Rule-based baseline outputs are excluded by default, because training on them would teach the model the rules' mistakes.

## D11 — LiveBoard tenancy lives in PostgreSQL and is optional
Institutions, seats and usage events are three tables owned by LiveBoard (`liveboard/server/tenants.ts`). Seat tokens are
stored as SHA-256 hashes and shown once. Without `DATABASE_URL` the app runs in open mode, so single teachers and the
test suite need no database. Quotas are a soft cap checked before each AI call (calls already running finish), and
usage rows are append-only so the monthly total is a query, not a shared counter row under contention.

## D12 — SQL labs run in a throwaway Python process, not in the Node server
Each run is `python3 -I` with rlimits (CPU, memory, no file writes), a fresh in-memory SQLite, an authorizer and a VM
step budget; the lab setup and reference answer come from the course on the server. A process per run costs ~30 ms
but means a hostile or runaway query can't block the event loop or see other runs. Python labs wait for container
isolation.

## D13 — The syllabus compiler is the Workbench, not a separate service
Syllabus-to-lesson reuses the Workbench's AI router, checks and lesson format, so there is one lesson format and one
place to fix prompts. AI-written SQL labs run in the same sandbox as student queries, with their setup locked down too,
and get one batched repair call. Shared lessons are stored per institution (`lessons` table keyed by institution id
from the seat, never from the request).

## D14 — Deployment is one app container plus PostgreSQL; no Redis
Usage metering and quotas already live in PostgreSQL (append-only rows, D11), and live lessons are in-process state
that would need sticky routing anyway, so Redis would add a service without removing one. The image is the official
Python slim image plus the Node binary from the build stage (same Debian release): the SQL lab runner needs Python,
and this avoids installing packages at build time. Verified with `docker compose` and `npm run smoke`.

## D15 — The 3D overlay is in the browser, over the shared board
Teacher and students already share the board, so the overlay is a Three.js layer on it, driven by the same live
connection. Like board visuals, the AI returns data in a closed schema (shapes, palette colours, animations, bounded
numbers), validated on the server before anyone sees it; overlays are cached by beat so repeats cost nothing. The
desktop overlay over other apps (VS Code, DBeaver) and screen reading are not built (see the review of that design).

## D16 — The Live Explainer draws 2D scenes step by step, with 3D as a companion
Real-time teaching graphics (as in HeyClicky) are mostly diagrams that build up while a voice explains, so the core is a
narrated 2D scene: elements appear at their step and are drawn in, with flow lines, tables, arrays and code walks. The
AI returns data in a closed schema (shared/sketch.ts); freehand shapes are SVG path data limited to path commands and
numbers, rendered by React as an attribute, never markup. Parsing is lenient (bad elements are dropped, unknown keys
stripped) because small models vary, but a scene must have 6+ steps, and a shown program must be walked. Code is only
offered for programming topics (keyword check) and never executed; walks are labelled as predictions. Long courses are
planned up front and drawn part by part ahead of playback, which keeps each AI call small and lets teaching run for
hours. Narration is browser speech synthesis: free, private and instant, at the cost of voice quality.

## D17 — A 3D engine in the browser, driven by AI-written models; everything made once is saved
The AI writes a model as data (shared/model3d.ts: parts from 14 shapes incl. lathe, extrude, tube, gear and rotor; a
parent tree; spin/move/swing/pulse/blink/flow animations; one camera shot per narration step) and Three.js renders it
in the browser in milliseconds, so the only wait is the AI call (seconds), not rendering. Nothing is premade: any
topic gets its own model. Parents must precede children (no cycles), colours are palette names or #rrggbb, and a
model is trimmed to fit one 64 kB live message. Generated scenes and models are stored by request hash (PostgreSQL
`content_cache` or files) and re-validated on read, so repeats are free and "Prepare class" can build a course ahead.
Server-side video rendering was not built: live 3D is interactive (turn, zoom, x-ray, click) and costs nothing to run.

## D18 — "Explain my code" runs Python in the browser; the AI narrates, the run supplies the values
Pyodide 0.29.5 (pinned npm package) runs the learner's Python in a Web Worker with a `sys.settrace` tracer: per line,
the variables (repr, cut to 40 chars) and new output; 400 recorded lines, then the program finishes untraced; the
page kills the worker after 15 s. The core files are served by our own server (`/pyodide/0.29.5/…`, an allow-list of
five files), so a school network needs no CDN for plain Python; extra packages come from the Pyodide CDN on demand.
Running on the learner's device costs us nothing and isolates nothing of ours. The trace goes to the server, the AI
picks trace steps and writes the narration, and `shared/codewalk.ts` copies line, variables and output from the trace
into the scene, discarding any the AI wrote. Rejected: server-side execution (sandboxing arbitrary code, cost) and
AI-predicted values (wrong too often for teaching). Gemini overload: `GEMINI_FALLBACK_MODELS` (default
gemini-3.5-flash) is tried with the same key, transient cooldowns stop at 60 s, and a busy provider is reported as
busy with a retry time, not as a missing key.

## D20 — Desktop buddy: vendor clicky-windows, answer through the LiveBoard server
HeyClicky-style help on the student's own screen comes from vendoring clicky-windows (MIT, Python/PyQt6, a port of
farzaa/clicky, MIT) into `desktop-buddy/` rather than rewriting it: it already does screen capture, push-to-talk,
pointing (grid locator) and voice on Windows. (Neither project has a 3D engine: the "overlay" is a 2D pointer on a
transparent click-through window; our 3D stays in the web app.) The only coupling is a new AI provider that posts the
question and screenshots to `POST /api/sessions/<code>/buddy`, so schools pay for and keep the AI keys on their
server, quotas and metering apply, and answers know the class's current lesson. The route is open to anyone with the
class code (like the board itself), capped per class by AI_BUDDY_PER_SESSION and per IP; screenshots live only in the
request. The router gained `images` and `plain` (free-text) on CompletionRequest for this. The app keeps its upstream
name for now; it must be renamed before it ships to clients under our brand.

## D19 — Course Mat, deep code labs, particle 3D; no video-generation service in the live path
The teacher page is split into three modes. The Course Mat composes premade lessons (by reference; loaded from the
library when taught) plus AI-drafted topics into one course for the existing lesson player, so no new content
format was needed. Deep code labs reuse the browser Python runner and the code walk: write -> run -> fix from the
real error (max 2) -> narrate the real run; "Better code" improves the lab's program and runs it again. AI-written
programs run only inside the Pyodide worker (no access to the page, its storage or the teacher key; killed after
15 s). 3D realism comes from bloom post-processing, particle clouds, expand/orbit animations and backdrops, all
rendered on the device in real time. Video-generation services (e.g. Higgsfield via its MCP server or API) produce
flat clips asynchronously and charge credits per clip; they cannot be turned, zoomed or x-rayed and do not answer a
question within the live flow, so they are not in the live path. They could be added later as optional "cinematic
clips" made during "Prepare class" and saved like scenes.

## D5 — Vendored front-end libraries (Plotly 2.35.2, math.js 13.2.0, KaTeX 0.16.11)
Lessons work offline and on static hosts, and no third-party CDN is involved at view time. Math expressions are evaluated with math.js `compile`, after a symbol allow-list check on both the server and the client.
