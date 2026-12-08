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

## D21 — Provider keys on an admin page, jobs per provider, a cost ledger
Owners bring their clients' keys, so keys can be pasted on `/admin` instead of only set as host env vars. They are
stored AES-256-GCM encrypted under KEYS_SECRET (scrypt-derived), which never leaves the host; without it the page
refuses to store keys rather than write them in clear. Only an allow-list of names can be set, and values never come
back to the browser. Each AI call carries its job (buddy / explain / model3d); the admin picks the provider tried
first per job, and the existing fallback chain does the rest. The router reports every billed completion (also ones
whose output was rejected, since they were paid for) to a monthly ledger file; cost = tokens x an editable price list,
charge = cost x markup. Per-institution billing uses the existing usage_events (provider -> current model price).
GPT-6 on api.openai.com is its own provider: it takes max_completion_tokens and reasoning_effort, not max_tokens or
temperature.

## D20 — LiveBoard Buddy is a web page, not an installed app
Students get help on their own screen in the browser: `/buddy/<class code>` shares a window or the screen
(getDisplayMedia, Chrome/Edge on Windows and Mac), and the AI answers aloud and draws on it: a flying pointer, boxes,
circles, arrows, notes, numbered steps, and a live 3D model over the screen (the 3D engine in a see-through overlay
mode). The design follows farzaa/clicky (MIT: answer + pointing protocol, curved-arc flight) but nothing is installed;
the Python Windows port tried first was removed. The answer is JSON (shared/buddy.ts), checked and clamped to the
screenshot; the server owns the prompt (the page cannot send instructions), adds the class's current lesson, and caps
questions per class (AI_BUDDY_PER_SESSION, 0 = off) and per IP. Screenshots live only in the request. 3D models come
from the same per-topic cache as the explainer, so a topic built once is free for every later class. Drawing over
other apps outside the browser needed a desktop wrapper (since removed: web only, see D26).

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

## D22 — Cinematic clips: made once per topic, kept on our server
Higgsfield video takes minutes and is billed per second, so it can't be the live layer: the live drawing and 3D model
stay the teacher; a clip is a cutaway the teacher asks for. Each clip is keyed by its topic (sha256 of the lowercased
title), downloaded to `DATA_DIR/clips` because Higgsfield's URLs expire, and served from `/clips/<hash>.mp4` to every
later class for free. Caps (per lesson, 3 jobs per server) bound spend; the ledger records seconds so the owner can
bill them. shortcut: running jobs live in memory, so a restart mid-render loses that job (the teacher clicks again;
Higgsfield's idempotency key is per attempt).

## D23 — Veo next to Higgsfield; a live Test per key (studio voice withdrawn, see D26)
Narration in the device's voice sounds robotic, so the Live Tutor can ask the server for a hosted voice (ElevenLabs or
Google Chirp 3 HD). Audio is cached per exact sentence and voice, which makes replays and repeat lessons free; a
per-lesson character cap bounds spend, and any failure falls back to the device voice. Veo is a second video
provider on the same Gemini key, opt-in because it bills per second. Model ids change often, so every model and voice
is a setting, and the admin page's Test buttons list what the key can really use. shortcut: the voice cache is never
pruned; at ~1 MB per minute of speech that is fine for years of lessons on one disk.

## D24 — Demo mode first, real AI by adding keys; a monthly budget cap
The owner wants to sell and test before paying for AI. The demo is a provider like any other (server/demo.ts) that
answers each job from editable sample files, so every screen, the 3D engine and the desktop overlay run end to end
with no key, and switching to real AI changes no code: keys in, demo off ("auto"). Demo answers are never cached,
billed or metered. Key checks are free model/voice listings, not generations. A monthly budget pauses paid
providers (router.paused) and the voice and video routes, so a bug or a busy month cannot run up a bill.

## D25 — (withdrawn) A desktop shell around the Buddy page
Withdrawn: LiveBoard is web only, nothing to download (see D26). Kept for history:
Drawing over other apps needs a native window, but the product should stay a website. So the desktop app is ~100
lines of Electron that loads the server's own page in a transparent, click-through, always-on-top window and adds
three things a browser can't: a screenshot without a share dialog (with its own window excluded via content
protection), letting clicks through except on the panel, and global shortcuts. All logic, AI and keys stay on the
server, so a server deploy updates every desktop, and the same page runs in a browser tab. The older
ai-tutor-platform/desktop app talks to a different backend and is left as it was.

## D26 — Web only; device voice; Claude teaches, Gemini builds 3D
The owner decided: nothing to download (the desktop app is removed; the buddy draws over the shared screen in the
browser), no paid voice (narration uses the device's free voice; ElevenLabs and Google TTS are removed), Claude for
teaching and Gemini for 3D models and backup (DEFAULT_ROLES, editable on the admin page), and video clips from Veo
Fast (default, Gemini key) or Higgsfield. Prompts describe the general rule for any topic; examples only show format.


## D27 — Class notes on the student link; every AI cost billed to the school
When a lesson ends, Claude writes the class notes (summary, sections with points and formulas, terms, examples,
practice questions) from what was taught: Live Tutor parts, lecture transcripts, live-board topics. They are saved
with the lesson, and the link students joined with shows them (and the final board) from then on. The teacher can
paste a transcript after class to rewrite them. In institutions mode every AI call, the notes and video clips (per
second) are recorded against the school, and the admin page shows what to invoice each one for the month.

## D28 — Make everything at once, present when ready
The Live Tutor asks for the drawing, the 3D model and the video of a part at the same time (at most 3 drawings and 3
models at once; code labs stay in order because each builds on the one before). A part is "ready" when all three are
done or failed. Quick explains no longer start talking on their own: the teacher introduces the topic while it is
made, then presses Start (Space). W/T switch between the whiteboard and the tutor at any time.

## D29 — Our own 3D engine renders JSON; the AI never writes 3D code
The AI returns a checked JSON scene (shared/model3d.ts) and our engine (web/src/engine3d.ts, three.js) draws it.
Teaching primitives were added: "grid" (tensors, matrices, images), "stack" (network or protocol layers), "surface"
(a loss or any f(x,z), with a "roll" animation that runs real gradient descent on it), "colorspace" (RGB/HSL/HSV)
and "panel" (a floating code or formula slate). The engine picks a device tier (phone, mid, desktop) for pixel
ratio, shadows, glow and particle counts, frames portrait screens wider, and shows at most 5 labels on phones.
Generated code (React Three Fiber, Remotion) was rejected: it cannot be checked, can break the page, and is slow
on phones.

## D30 — Grilling, multi-day courses and a visual mode per 5-minute part
Before planning, the AI asks 5 questions with suggested answers (can be switched off); the answers go into the plan
as a brief. A course can run 1-10 days: one call splits it into days, then every day is planned at the same time.
Each part gets a mode: draw, code, 3d or video3d. Only 3d/video3d parts get a 3D model, only video3d parts get a
video (no mode: both, as before), and a 3d part names the step ("view3d") where the player switches to the model,
which was made ahead so there is no wait. "Explain in 3D" (X) builds a model of the step on screen now, ahead of
the queue (about 5-15 s with a real AI). "♻️ Reuse saved designs" off gives every part a new design and a new way of
teaching (and its own saved copy); on (default) reuses what earlier classes made, at no cost.

## D31 — One installable web app for phones and computers
LiveBoard is installable from the browser (web manifest, icons, iOS meta tags) on Android, iOS, Windows and Mac: no
store, no download, one codebase. Not Tauri, Capacitor or Electron (D14: no desktop app). On iOS a web app cannot
draw over other apps.

## D32 — Monthly plans priced on the worst case
Plans sell "fresh hours" (teaching made new); reused designs are unlimited. Worst-case cost per fresh hour: $7.35 with
Veo Fast, $11.67 with Higgsfield (Sonnet teaching, Gemini Flash 3D, maximum output, retries, no reuse); defaults
cost $3.63. Starter $499 (25 h), School $1,499 (80 h), Institution $4,499 (250 h), extra hours $18: at least 1.4×
margin in the worst case. Details and assumptions: liveboard/docs/PRICING.md. Video and Gemini prices are estimates
until checked against real invoices.
