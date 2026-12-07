# LiveBoard — live AI teaching board

The teacher talks; the board draws. LiveBoard listens to a live lesson (up to 60 minutes), decides when a visual would
help, asks an LLM for a **structured scene plan** (JSON, validated), and animates it on a shared SVG board that every
student sees in real time. It does not generate video and never runs model-written code.

```
 Teacher browser                         LiveBoard server (one Node process)                 AI providers
 ┌──────────────────────┐   WebSocket   ┌──────────────────────────────────────────┐        ┌──────────────┐
 │ mic → speech-to-text ├──transcript──►│ triggers.ts  cheap local rules: commands, │        │ Gemini       │
 │ (browser or Whisper) │               │              skip filler/repeats, cue score│        │ Groq         │
 │ buttons / templates  ├──controls────►│ sessions.ts  rate limit + budget per lesson├─plan──►│ OpenRouter   │
 │ SVG board (GSAP)     │◄──scene ops───│ planner.ts   prompt + compact lesson state │◄─JSON──│ Cloudflare   │
 └──────────────────────┘               │ router.ts    fallback, cooldowns, quotas   │        └──────────────┘
 Student browsers (read-only board) ◄───│ schema.ts    validate → scene.ts apply ops │
   WebSocket, or HTTP polling fallback  └──────────────────────────────────────────┘
```

## What works today (MVP)

| Area | Status |
|---|---|
| Start a lesson with consent notice, teacher link + student link | ✅ |
| Speech capture: browser Web Speech API, or server Whisper (Groq) in 10 s clips, silent clips skipped | ✅ (needs a real mic; not covered by automated tests) |
| Typed transcript fallback | ✅ |
| Trigger detection: voice commands, filler/admin/repeat skipping, visual-cue score, min interval, pending buffer | ✅ tested |
| Multi-provider router (Gemini, Claude Haiku via the official Anthropic SDK, OpenAI-compatible): order, per-provider cooldowns (Retry-After, auth, transient back-off), daily budgets, bad-output fallback | ✅ tested with mocked HTTP |
| Scene schema v1: 7 primitives + 22 templates, 6 ops, 9 effects; lenient validation (bad ops dropped, rest kept) | ✅ tested |
| SVG + GSAP renderer: in-place updates, tweened changes, line drawing, flow animation, reduced-motion support | ✅ e2e-tested in Chromium |
| Teacher controls: pause/resume listening, simplify, redraw, clear, step ◀ ▶, "ask for a visual", manual templates, end | ✅ |
| Student view, live via WebSocket; reconnect with resync; polling fallback | ✅ |
| Rolling lesson summary + compact board state in every prompt | ✅ |
| Lesson ends at the time limit (5-minute warning) or by the teacher; summary page + JSON download | ✅ tested (simulated 60-minute lesson) |
| Crash recovery: snapshots every 20 s, sessions restored after a restart | ✅ tested |
| Works with **no AI at all** (templates + 5 ready-made example scenes + the whole course library) | ✅ |
| **Course library**: 14 premade courses (incl. Python, SQL, Django, Generative AI, Cloud & DevOps), taught beat by beat or rehearsed alone | ✅ tested (structure, visuals, quizzes, code outputs, prerequisites) |
| **Jupyter notebooks**: 86 executed notebooks, one per coding lesson, download or "Open in Colab" from the lesson | ✅ tested (fresh, served, linked) |
| **Workbench**: pick a topic, the AI drafts a whole lesson in the course format, checked beat by beat, then teach it | ✅ tested with mocked AI (needs a real key to use) |
| **Live quizzes**: anonymous student answers, teacher-only tally, reveal with explanation, results in the summary | ✅ tested (unit + e2e) |
| **Word bank**: the teacher's own topics, dragged onto the board (AI draws it, or it becomes the board title) | ✅ e2e-tested |
| Real AI calls | ⚠️ Not tested here: no provider keys were available. The adapters are tested against mocked responses in each provider's documented format. Try it with your keys before a real class. |

## Quick start

```bash
cd liveboard
npm install
cp .env.example .env    # add at least one AI key (optional — without keys you get templates only)
npm run build
npm start               # http://localhost:8080
```

**AI keys.** For free testing put a Google AI Studio key in `GEMINI_API_KEY`. To use Claude Haiku later, set
`ANTHROPIC_API_KEY` (and put `anthropic` first in `AI_PROVIDERS` if it should be tried before Gemini); with both set,
the router falls back from one to the other. Keys are read only by the server and never sent to browsers.

Development with hot reload: `npm run dev` (server on 8080, Vite on 5173 proxying `/api` and `/ws`).

Requirements: Node ≥ 22.18 (runs the TypeScript server directly; no build step for the server). Chrome or Edge
for browser speech recognition; any modern browser for students.

### Tests

```bash
npm test            # unit + integration (node:test): schema, renderer maths, router, planner, triggers, sessions
npm run typecheck
npm run build && npm run e2e   # real browser: templates, steps, a course beat, live quiz, word bank, library, end
```

The session test simulates a full 60-minute lesson with fake timers: speech every 8 s, AI calls rate-limited to one
per 15 s and capped per session, 5-minute warning, automatic end with a summary, and no unsaved speech left on disk.

## Course library, word bank and live quizzes

Teachers have two ways to teach, and can switch at any moment:

- **Workbench (AI lesson drafts):** type a topic (or pick one from the word bank), a level, a length and an audience;
  the server's AI router drafts a full lesson — a "Recap: what you need to know" beat, the fundamentals, then current
  industry practice — with visuals, talking points and quizzes. Every beat goes through the same checks as premade
  courses; visuals or quizzes that fail are dropped (and counted), and code walkthroughs show **no output** because AI
  code is never run. Preview it, **Teach this lesson** with the normal lesson player, keep it under *My lessons*
  (this browser) or download it as JSON. Up to `AI_LESSONS_PER_SESSION` (10) drafts per session; AI keys stay on the server.
- **Custom (live):** speak or type and the AI draws; or drag a topic from **My word bank** onto the board. The
  word bank holds the teacher's own topics on their device (browser storage, up to 200). With AI available a dropped
  topic is explained visually; without AI it becomes the board title so the teacher can talk over it and add templates.
- **Premade course:** pick a course in the teacher view. Each lesson is a sequence of *beats*: a board visual (shown
  to students automatically), the teacher's talking points (teacher only), key terms (one click adds them to the word
  bank) and often a **❓ Ask the class** quiz. Students answer anonymously on their own screens; the teacher sees the
  running tally and reveals the answer with an explanation.

Browse at `/courses`; rehearse any lesson alone at `/courses/<course>/<lesson>` (step through code, see quiz answers).
Start a live lesson straight into a course with `/?course=<id>&lesson=<lesson-id>`.

| Course | Takes first | Modules | Lessons | Beats | Quizzes | Runnable programs | Notebooks |
|---|---|---|---|---|---|---|---|
| Freelancing | – | 5 | 11 | 29 | 11 | 2 | 2 |
| Content creation | – | 5 | 12 | 29 | 12 | 1 | 1 |
| Digital marketing (SEO, PPC, social, influencer, email, content, affiliate, CRO, analytics) | – | 7 | 16 | 35 | 16 | 5 | 5 |
| Marketing fundamentals (4Ps/7Ps, STP, pricing, brand, B2B/B2C, traditional/guerrilla, growth) | – | 6 | 16 | 37 | 16 | 2 | 2 |
| Data analytics (spreadsheets, SQL, pandas, statistics, storytelling) | – | 6 | 17 | 39 | 17 | 18 | 10 |
| Data science and machine learning | Python, Data analytics | 8 | 15 | 33 | 15 | 17 | 13 |
| Front-end web development | – | 8 | 17 | 37 | 18 | 13 | 0 |
| Back-end development | – | 7 | 11 | 25 | 11 | 9 | 2 |
| Full-stack web development | Front-end, Back-end | 6 | 11 | 25 | 11 | 6 | 0 |
| **Python** (basics → classes, type hints, generators, asyncio, packaging, pytest) | – | 7 | 17 | 35 | 17 | 22 | 15 |
| **SQL in depth** (joins, aggregation, CTEs, recursive CTEs, window functions, transactions, indexes, JSON) | – | 7 | 16 | 38 | 16 | 25 | 14 |
| **Django 6** (ORM, N+1, views, templates, forms, auth, security, DRF APIs, testing, deployment) | Python, SQL | 7 | 16 | 32 | 16 | 13 | 11 |
| **Generative AI engineering** (tokens, prompting, structured output, RAG, tool use, agents/MCP, evals, safety, cost) | Python | 7 | 16 | 32 | 16 | 10 | 9 |
| **Cloud & DevOps** (Linux, Git, Docker, CI/CD, cloud, Terraform, Kubernetes, observability, DevSecOps) | Python | 7 | 15 | 32 | 15 | 3 | 2 |
| **Total** | | **93** | **206** | **458** | **207** | **146** | **86** |

Every new course opens with a **refresher module** ("Recap: what you need to know first") and its outline page lists
the courses to take first. Each moves from fundamentals to what the industry uses today (e.g. Django 6's tasks and
CSP support, `uv`, Ruff, OpenTelemetry, MCP).

**Code walkthroughs are real.** A `code` visual shows the whole program, then highlights one line per step with a
note on what it does, then the output. Every runnable program (Python, JavaScript, SQL, HTML) is executed by
`npm run courses:run`, which stores its actual output and a hash of the source in `courses/outputs.json`; the course
test fails if any code changed without re-running. Snippets that can't run alone (CSS, JSX, shell, YAML) are marked
and shown without output. Python examples need `pandas`, `numpy`, `scikit-learn`, `pydantic`, `django` and
`djangorestframework` installed when you re-run them. Django examples are real Django (in-memory SQLite); the hidden
setup stands in for `settings.py` and `migrate`. Generative-AI snippets that call a hosted model are shown but not run
(they need a key and their output varies); every local example (embeddings maths, RAG retrieval, validation) runs.

**Jupyter notebooks.** `npm run notebooks` turns every lesson with Python or SQL programs into
`courses/notebooks/<course>/<lesson>.ipynb` — talking points, each program (SQL via Python's `sqlite3`), a line-by-line
explanation — and **executes** it with `nbclient`, so all outputs are real. The lesson player links to each notebook
(**Download .ipynb**, or **Open in Colab** straight from this public GitHub repo). A test fails if a notebook is
missing or out of date. Needs `nbformat`, `nbclient` and `ipykernel` (plus the libraries above) when you rebuild.

**Content honesty.** Examples use sample data labelled as such; tax, legal, platform and privacy rules are described
as country- and platform-specific rather than quoted as numbers. The courses were written for this release and
checked automatically (structure, nothing truncated, nothing off the board, valid quizzes, real outputs), but not yet
reviewed by subject experts. Have a specialist review a course before selling it.

### Adding or editing a course

Courses are TypeScript files in `courses/` built with the helpers in `courses/kit.ts` (`board`, `process`, `table`,
`code`, `quiz`…). After editing code examples run `npm run courses:run`, check the outputs still match your notes,
then `npm run notebooks` and `npm test`. List prerequisite course ids in `prerequisites` (the test rejects unknown ids
and cycles).

## Deploying

LiveBoard needs a **long-running process with WebSockets** — serverless hosts (Vercel/Netlify functions) won't work
for the live part. One container serves the API, WebSocket and frontend.

- **Docker** (anywhere: a VPS, Fly.io, Railway, Cloud Run with session affinity):
  `docker build -t liveboard . && docker run -p 8080:8080 --env-file .env -v liveboard-data:/data liveboard`
- **An institution (app + PostgreSQL)**: `docker-compose.yml`. Set `POSTGRES_PASSWORD` and an AI key in `.env`, then
  `docker compose up -d --build`, create the institution and seats with
  `docker compose exec app node scripts/admin.ts …` (see the file's header), and check the deployment with
  `SMOKE_URL=https://your-host SMOKE_SEAT=lbs_… npm run smoke` (starts and ends one lesson, runs a lab, checks the
  sandbox blocks ATTACH; needs no AI key). PostgreSQL is not published outside the compose network.
- **Render** (one click): [Deploy to Render](https://render.com/deploy?repo=https://github.com/Dhruv-patel0506/visual-e-learning)
  uses `render.yaml` at the repo root (Docker, free plan) and asks for `GEMINI_API_KEY`. Free instances sleep
  when idle and lose `/data` on redeploy — fine for a pilot, not for daily classes.
- Put it behind HTTPS (browsers only allow microphone access on HTTPS or localhost). Set `TRUST_PROXY=true` behind a
  proxy so rate limits see real client IPs.
- One process holds all sessions in memory. That comfortably covers dozens of classes; for more, run several instances
  and route each session to one instance (sticky by session id) — the code has no shared state between instances.

## How a visual is chosen (and why it doesn't burn your quota)

1. Speech arrives in chunks of ~8 s (browser) or ~10 s (Whisper).
2. `triggers.ts` decides locally, for free: voice commands ("clear the board", "next step") run immediately; short
   chunks, classroom admin and speech that repeats what's on the board are skipped; otherwise a cue score (words like
   *process, equation, cycle, force, graph…*, numbers, new terms) must reach a threshold.
3. At most one automatic AI call per session every `AI_MIN_INTERVAL_SEC` (15 s). Speech in between is buffered and
   sent with the next call; only one call per session is in flight.
4. Each lesson has an AI budget (`AI_MAX_CALLS_PER_SESSION`, default 120). Teacher button presses still work after it.
5. The prompt carries a compact state, not the whole transcript: rolling summary (≤ 600 chars), recent concepts, a
   text description of the current board, and the new speech (≤ 2,500 chars). ≈ 1.3K input tokens + 300–800 output
   tokens per call.
6. Fresh scenes are cached (same key words → same scene, no call).
7. The router tries providers in order, skipping any that is cooling down or over **our** daily budget, and moves on
   after rate limits, timeouts, server errors, auth errors or invalid output. No retry loops.

Worst case per lesson: 120 calls ≈ 160K input + 100K output tokens. Typical lessons trigger far fewer (cue rules
skip a lot); watch `/api/admin/providers` for real numbers.

## Honest assessment: one-hour lessons on free tiers

Free quotas change often and differ by account, region and model. **Treat every number below as an assumption to
re-check** on the provider's page before relying on it (checked in late 2026; sources conflict in places):

| Provider | Free tier as documented (assumption) | What it means for LiveBoard |
|---|---|---|
| Gemini API (AI Studio) | Per-model limits per project; Flash-Lite models have the most generous free requests/day (hundreds), larger Flash models far fewer. Free-tier prompts may be used to improve Google products. ai.google.dev/gemini-api/docs/rate-limits | One busy lesson can use 60–120 calls. Free Flash-Lite might cover a few lessons a day — not a school. |
| Groq | Per-model requests/day and tokens/minute; Whisper audio limited in audio-seconds/day. console.groq.com/docs/rate-limits | Good fallback and fast. Server STT for a full hour is ~360 clips/lesson, so only a few lessons/day fit on free limits. |
| OpenRouter `:free` models | ~20 requests/min and ~50 requests/day without credits (more after buying credits). openrouter.ai/docs/limits | Emergency fallback only. |
| Cloudflare Workers AI | A daily free allocation of "neurons"; larger models use many per request. developers.cloudflare.com/workers-ai/platform/pricing | Small extra fallback. |

**Conclusion:** free tiers are enough to build, demo and pilot with a few teachers. They are **not** a dependable
basis for an institution running many hour-long lessons a day: you will hit daily caps mid-lesson. LiveBoard handles
that gracefully (falls through providers, tells the teacher, keeps templates working), but for production budget for a
paid tier on at least one provider. Do not try to multiply free quotas by rotating keys or accounts — it breaks the
providers' terms. Browser speech recognition is free for you but sends audio to the browser vendor and is only
available in some browsers; Whisper on the server costs quota but works everywhere.

**Cost tips:** keep `AI_MIN_INTERVAL_SEC` at 15–30; put the cheapest reliable model first in `AI_PROVIDERS`; lower
`AI_MAX_CALLS_PER_SESSION`; teach teachers the voice commands and templates; prefer browser speech where allowed.

## Security and privacy checklist

- [x] API keys only in server environment variables; never sent to browsers, never logged; `/api/health` and the admin
      report show provider status only.
- [x] The model returns data, never code. Plans are validated against a closed schema; unknown types, fields, effects
      and operations are dropped; text is stripped of markup/control characters and length-limited; coordinates clamped.
- [x] The renderer creates SVG elements from a fixed list and sets text with `textContent` — no `innerHTML`.
- [x] Math expressions use a small whitelist parser (no `eval`, no prototype lookups).
- [x] Strict Content-Security-Policy (`script-src 'self'`), `frame-ancestors 'none'`, nosniff, referrer policy.
- [x] Teacher key: random 192-bit, stored hashed, compared in constant time, sent in the WebSocket's first message and
      an HTTP header — never in a URL that reaches the server (the share link keeps it in the `#fragment`).
- [x] Students are read-only and never receive transcript text. Public summary endpoint never includes the transcript.
- [x] Rate limits: per IP for the API and session creation, per IP and session for socket messages, per session for audio clips.
      Payload limits on JSON, audio (6 MB) and WebSocket frames (64 KB).
- [x] Audio is never stored. Transcript text is kept only in memory (last few chunks) unless the teacher opts in;
      crash-recovery snapshots exclude unsaved speech; lesson speech is not logged unless `LOG_TRANSCRIPTS=true`.
- [x] Consent notice before the microphone starts, naming where audio and text go.
- [ ] Not done: teacher accounts/SSO, an institution admin console, data-retention automation for `data/summaries`,
      a formal data-processing review. LiveBoard does not claim compliance with any law (FERPA, GDPR, DPDP, …) —
      your institution must assess that, including each AI provider's data-use terms for the tier you use.

## Supported visuals

Primitives: `text`, `rect`, `circle`, `polygon`, `line`, `arrow` (between objects or points), `step` (numbered badge).

Templates: `process`, `timeline`, `flowchart`, `concept_map`, `function_graph`, `number_line`, `bar_chart`, `sorting`
(bubble/selection/insertion, steppable), `linked_list`, `stack_queue`, `tree`, `circuit`, `forces`, `wave`,
`photosynthesis`, `cell` (plant/animal), `circulation`, `food_chain`, `code` (line-by-line walkthrough + output,
steppable), `table` (row highlight, steppable), `funnel` (steppable), `compare` (two columns).

Operations: `add`, `update`, `remove`, `clear`, `step`, `animate` with `draw`, `fade_in`, `fade_out`, `pulse`,
`highlight`, `move`, `grow`, `shake`, `flow`.

Example plans: [`examples/`](examples) (photosynthesis, circuit, function graph, sorting, circulation).

### Adding a template

1. `shared/schema.ts`: add a `z.strictObject` with `type: z.literal("…")` and bounded fields to `Templates`.
2. `shared/draw.ts`: add an expander to `EXPANDERS` that returns shapes inside the template's box.
3. `server/planner.ts`: add one line to the catalogue in `SYSTEM_PROMPT` (a test fails if you forget).
4. Optionally a quick builder in `web/src/TemplatePicker.tsx`. Run `npm test`.

## Project layout

```
shared/   schema.ts (scene schema + validation)  scene.ts (apply ops)  draw.ts (objects → shapes)  expr.ts (math parser)
server/   index.ts (HTTP + WebSocket)  sessions.ts  triggers.ts  planner.ts  router.ts  stt.ts  config.ts
web/src/  pages/ (Home, Teacher, Student, Summary, Courses)  renderer/SceneRenderer.ts  live.ts  speech.ts
          TemplatePicker.tsx  LessonPlayer.tsx  WordBank.tsx  Quiz.tsx
courses/  one file per course  kit.ts (builders)  check.ts (beat checks)  index.ts (catalogue)
          outputs.json (real program outputs)  notebooks.ts + notebooks/ (executed Jupyter notebooks)
server/lessons.ts  Workbench lesson generator (prompt, checks, salvage)   web/src/Workbench.tsx (its panel)
scripts/  run-course-code.ts (runs every course program)  build-notebooks.ts + execute_notebooks.py
          shoot-course.mjs (screenshots a lesson)
tests/    *.test.ts (node:test)  e2e/smoke.mjs (Playwright)
examples/ ready-made scene plans
```

## 3D overlays, whiteboard and read-aloud

- **3D overlay:** on any beat press **🧊 3D overlay**. Workbench lessons carry their own overlays (the AI writes them
  with the lesson); for premade course beats the AI router (Gemini first, Claude Haiku when its key is set) makes one
  from the beat's talking points. Every student sees it over the board (Three.js, loaded only when needed) and can
  drag to turn it. Overlays are a closed set of shapes, colours and animations, validated like board visuals; the same
  beat is generated once and then served from a cache for free. `AI_OVERLAYS_PER_SESSION` caps new ones per lesson.
- **Whiteboard:** pen (pressure-sensitive with a stylus; touches are ignored while a pen is in use), highlighter,
  line, arrow, rectangle, ellipse, eraser, 8 colours plus any custom colour, line width, undo, clear. Students see each
  finished stroke.
- **Saved to the device:** ending the lesson saves the board on the teacher's device (a PNG with the board, the 3D
  frame and the ink, plus a JSON file with the same data). **💾 Save** does it any time; students have the same button.
- **🔊 Read aloud** reads the beat's talking points with the device's own voice (speech synthesis; nothing is sent).

## Three teaching modes

The teacher page opens with three modes: **🧩 Course Mat**, **🎬 Live Tutor** (the Live Explainer below) and
**🖊 Live Board** (voice-driven board, premade courses, whiteboard, labs, quizzes, Workbench).

**Course Mat**, for teachers who want to teach rather than write content: every lesson of the course library is a
card. Drag cards onto the mat (or tap +), drag them into any order (or use ↑ ↓), and add your own topics, which the
AI drafts as full lessons when you confirm. "✓ Confirm the flow" lays the flow out with everything inside each
lesson: talking points, the code with its notes and real outputs, tables, diagrams and quiz questions. "▶ Teach this
flow" opens it in the lesson player (students see each beat's visual). The mat is kept in the browser.

## Class notes and the review link

Share one link with students (`/s/<id>`). During class it shows the live board; once the lesson ends, the same link
shows **that day's notes**: a short summary, each topic's key points and formulas, key terms, examples and practice
questions (answers hidden until clicked), plus the final board. Students can print or save them as PDF. Claude writes
the notes from everything taught (Live Tutor parts, lecture transcripts, board topics). The teacher can paste a
lecture transcript on the summary page to rewrite them (up to 5 times, within 30 minutes of the end). Notes never
contain names of people in the room.

## LiveBoard Buddy: help on the student's own screen

Students open **🖥 Help on my screen** on the class page (or `/buddy/<class code>`), share a window or their whole
screen (Chrome or Edge, Windows or Mac; nothing to install) and ask by voice or typing: "why is this red?", "where do I
click to export?". The buddy answers aloud and draws on the shared screen: it flies to the thing to click, frames and
circles areas, draws arrows, writes notes, lists steps ("next" advances), and when a 3D model explains it better (an
object, a machine, a process in space or time) puts the live 3D model over the screen. The screenshot goes to this server's AI
providers for that one answer and is never stored or logged; the class's current lesson is added so answers connect to
it. `AI_BUDDY_PER_SESSION` (default 600) caps a class's questions; 0 turns the buddy off. 3D models reuse the per-topic
cache, so a topic built once costs nothing the next time.

## Demo mode and spending safety (no keys, no spend)

With no AI key, LiveBoard runs in **demo mode**: lessons, courses, 3D models, the screen buddy, code walks, labs and
the live board answer from the sample files in `demo/` and `examples/` (plain JSON; `{{topic}}` becomes the topic).
Demo answers are free, never billed and never saved as a topic's lesson, so real lessons are made fresh once keys
are added. Workbench lesson packs and small 3D overlays have no sample yet and say so.

- **AI mode** (admin page, usage tab; default from `AI_DEMO`): *auto* = demo until a key is added, *on* = always
  demo (safe for sales demos even with keys), *off* = real AI only.
- **Monthly budget**: once this month's cost reaches it, paid AI and video clips stop with a clear
  message until next month or until it is raised. 0 = no cap.
- **Free key checks**: the Test buttons and `npm run check-keys` only list the models and voices a key can use; they
  never generate anything. Run `npm run check-keys` after adding keys: it prints OK / !! per service.

## Admin: keys, who does what, usage and billing

`/admin` (needs `ADMIN_TOKEN`) is the owner's page:

- **💰 Usage & billing**: every AI call this month by provider, model and job, with tokens, our cost (from the price
  list) and what to charge (cost × markup, default 1.5); per institution in institutions mode; CSV for invoices. Reused
  lessons, scenes and 3D models are free and don't appear. The ledger is `DATA_DIR/usage.json`.
- **🔑 API keys**, in two groups, each with free **Test** buttons (they list the models a key can use; nothing is
  generated):
  - 🧠 *Teaching*: Claude teaches (explaining, the buddy, notes); Gemini builds the 3D models and is the backup. Also
    optional: OpenAI (GPT-6 Sol), Groq, OpenRouter, Cloudflare.
  - 🎬 *Video*: Google Veo Fast on the Gemini key (default; `VEO_MODEL` from the Test list), or Higgsfield
    (`VIDEO_PROVIDER=higgsfield`).
  Narration uses the device's own voice, which is free.
  Keys and models are stored AES-256-GCM encrypted (`DATA_DIR/keys.enc`) with `KEYS_SECRET`, which only the host's environment
  holds; the page only ever sees "set …abcd". Keys in the environment still work and are overridden by saved ones.
- **🧭 Who does what**: for each job (LiveBoard Buddy, explaining, 3D models) the provider tried first and second;
  the rest follow when it is busy or out of budget.
- **🏷 Prices**: USD per million tokens per model (defaults checked December 2026; confirm before quoting). Video
  models are priced per second of clip (first number; Seedance 2.0 defaults to an estimated $0.25/s).

## Cinematic clips (Higgsfield)

In the Live Tutor, "🎬 Cinematic clip" under a part asks Higgsfield for a 5-second, 720p video of that part's topic.
The AI writes the shot description, Higgsfield renders it (1–5 minutes; the button shows progress), and the server
downloads the file to `DATA_DIR/clips/` (Higgsfield's own links expire). The same topic is never paid for twice: every
later class gets the saved file at once. Set `HIGGSFIELD_API_KEY` (key id), `HIGGSFIELD_API_SECRET` and optionally
`HIGGSFIELD_VIDEO_PATH` (default `bytedance/seedance-2.0/text-to-video`) on the admin page. At most
`CLIPS_PER_SESSION` (default 10) new clips per lesson and 3 at a time per server; each one shows on the usage page by
its seconds. Clips are made ahead of time, not live: the drawing and 3D model teach live, the clip is the cutaway.

## Live Explainer: the AI teaches by drawing

**Prepared in the background, presented when ready.** As soon as a topic is given, the drawing (Claude), the 3D model
(Gemini) and the video (Veo Fast or Higgsfield) are made at the same time, for the current part and the next two
(or the whole course with ⚡ Prepare class). While the teacher introduces the topic, the player shows what is still
being made (✏️ · 🧊 · 🎬); a video takes 1–5 minutes. Once all three are done it shows **✅ Ready to present**, and
the teacher presses **Start**. A piece that fails does not block the rest.

Hotkeys while the tutor is on screen: `Space` (or `S`) start/stop, `→`/`←` next/back (presentation clickers work
too), `1`–`4` drawing + 3D / drawing / 3D / video, `W` the whiteboard, `T` back to the tutor where it stopped, `C`
explain code. Going to the whiteboard stops the narration.

A narrated, animated whiteboard that teaches on its own, like a live explainer video (Teacher page, "🎬 Live Explainer").

- **Topic → course**: a topic and a length (15 minutes to 4 hours) become a sequential plan of ~5-minute parts, from
  what a non-specialist knows to how professionals use it (for algorithms: intuition → by hand → each stage → maths
  in plain words → code line by line → what the library does inside → a project → pitfalls).
- **Transcript → course**: paste or open a lecture transcript (`.txt`, `.srt`, `.vtt`) in any language. It is cleaned
  and translated into English (chunks in parallel, usually seconds), names of people in the room become roles, and you
  get the English text, a key-concept table, and a course flow where each part is taught from its own paragraphs.
- **Quick explain**: one topic or question, one part. "🎬 Explain live" on any premade course beat does the same.
- **Explain my code**: paste any program. Python is **run for real in the browser** (Pyodide, CPython in WebAssembly:
  no server, no files, no network; stopped after 15 s), every executed line is recorded with its variables and
  output, and the AI narrates the real run: why the program exists, each line and the reason it is written that way,
  loops with their real values, errors and how to fix them. The line, variables and output on screen always come
  from the run, never from the AI. Programs that call `input()` take their input from a box. `import numpy` /
  `pandas` loads the package from the Pyodide CDN (cdn.jsdelivr.net) on first use. Other languages get an AI
  walk-through, marked as not run.

**Deep courses and code labs.** "Deep" (on by default) plans about 15 minutes per numbered point (1.1, 1.2, …) and
teaches each one like a university tutorial (16-20 steps: history and the problem it solves, intuition, definition,
every formula term by term, a worked example with every number, edge cases, professional use, mistakes). With "Code
labs" (on for programming topics) every point also gets **🧪 Lab**: the AI writes a program for the point, it runs for
real in the browser, a failed run goes back to the AI with the real error to fix (up to twice), and the real run is
walked line by line; and **🚀 Better code**: the AI rewrites the lab's program as a professional would, it runs again,
and the narration explains what changed and why it is better.

**Realistic 3D.** Hot and glowing things bloom like a camera sees them, and natural phenomena are built from particle
clouds (thousands of glowing points: stars, ejecta, nebulae, galaxies, fire, plasma, sprays) with "expand" blasts and
shock waves, "orbit" motion and a space backdrop with stars. Every model is built for the topic taught: its own
parts, and the stages the narration describes.

**The player.** Each step shows a lesson card beside the visual, in the format of a good tutorial: where you are
(part · step x of N), a heading, a coloured phase (why it matters, what it is, how it works, worked example, code,
under the hood, common mistake, recap), the key idea, the narration, bullets, a **real-world case** (where this is
used and why it was invented) and a question for the class with the answer behind a click. A progress bar runs across
the course; Back / Play / Next and step dots sit below. Drawings can hold **live charts**: real data points, formula
curves, and a line that learns the points by gradient descent while the class watches the cost fall (computed in the
browser; click to replay). **📷 4K** saves the drawing (3840×2304) or the 3D view (3840×2160) as a PNG.

Each part is a scene: 6-14 narrated steps and a drawing that builds up with them: freehand outlines of the real thing
(an aircraft, a heart and its vessels), animated flow lines (air, blood, data), tables, NumPy-style arrays, and, for
programming topics only, a program walked line by line with the variables after each line. Scenes can carry a 3D model
and a quiz question for the class. Narration uses the device's own voices (choose voice and speed; nothing is sent
anywhere); "Show on students' screens" puts the drawing and caption on every student's device. The next two parts are
drawn in the background while one plays, a busy AI is retried automatically, and a question typed mid-course is answered
with its own drawing before the course continues. Courses are kept in the browser and can be downloaded and reopened.

**The 3D engine.** Every part also gets an interactive 3D model, built by the AI on the spot for whatever was asked
(no premade models): real structure and moving parts (fans and gears spin, pistons move, valves swing), and flows
along paths for anything that moves (air, blood, current, data packets, tokens on a conveyor). Abstract topics become
machines. The model follows the narration: each step moves the camera to the part being explained, reveals parts,
makes shells see-through, pulls the object apart and highlights. Viewers drag to turn, scroll to zoom, use x-ray,
explode and labels, and click any part to read what it does or to ask about it (answered with a new drawing and model,
then the course continues). Students see the same model in step with the teacher. The 2D drawing usually appears
first and the 3D model a few seconds later; choose 2D + 3D, 2D or 3D.

**Made once, reused.** Every scene and model is saved on the server once made (PostgreSQL in institutions mode,
otherwise `DATA_DIR/cache`), keyed by the exact request: teaching the same part again, in any class, costs no AI call
and appears at once. "⚡ Prepare class" draws every part of a course, 2D and 3D, before the lesson starts, so a long
class never waits; "Download course" keeps it all in one file that opens again offline from AI costs.

, not a run, and the player says so. The narration language is English.
Drawing quality depends on the model; check facts before class. `AI_SCENES_PER_SESSION` (default 150) caps scenes per
lesson; `SESSION_MAX_MINUTES` now defaults to 240 so a long course fits in one live lesson.

## Institutions, seats and SQL labs

**Institutions mode** (set `DATABASE_URL`, PostgreSQL 14+): starting a lesson needs a seat key from the institution's
administrator, and every AI call (board visuals, Workbench drafts) and lab run is recorded per institution. When the
monthly token allowance is used up, AI stops for that institution with a clear message; templates and courses keep
working. Without `DATABASE_URL` LiveBoard runs in open mode as before.

```bash
npm run admin -- institution:create demo-uni "Demo University" department 10 2000000
```
```bash
npm run admin -- seat:issue demo-uni "CS dept - seat 1"
```
```bash
npm run admin -- usage
```

Seats are licences, not people: a seat has a label and a secret key (`lbs_…`) that is printed once; only its SHA-256
hash is stored. `seat:revoke`, `suspend` and `activate` take effect on the next request. No student data is stored.
`GET /api/admin/institutions` (admin token) returns the same monthly report.

**SQL labs:** every SQL walkthrough in the course library is also a lab. The teacher presses *Open lab for class* on the
beat; students edit the query and run it, and see whether their result matches the lesson's. The teacher sees
anonymous counts (runs, matched, errors). Each run gets a fresh in-memory SQLite database built from the course's own
setup (never from the request) in a separate process with CPU, memory, step and output limits, no file writes, and
ATTACH, PRAGMA (except schema lookups) and extensions blocked. Python labs are not offered: running student Python
safely needs container isolation (or in-browser Pyodide); the notebooks cover Python practice for now.

**From a syllabus:** in the Workbench, paste one unit of your syllabus (up to 12,000 characters). The AI drafts a lesson
that follows it, simplified and linked to current practice; for SQL topics it adds hands-on labs. Every lab is run in
the lab sandbox before you see it (setup and solution under the same limits as student queries); failures get one
repair attempt and are dropped if they still fail. "Passed" means the SQL runs and returns rows, not that it is the
right answer: read it before class. In institutions mode, **Share with my institution** puts a lesson in a library
that only that institution's seats can see.

## Known limitations / next steps

- Browser speech recognition stops after silences in Chrome; LiveBoard restarts it, but gaps of a second can occur.
- Accuracy of AI visuals depends on the model; teachers must be able to correct (redraw/simplify/clear/templates).
- Single-process state; horizontal scaling needs sticky routing by session id.
- No teacher accounts or history browser yet; summaries are JSON files in `data/summaries`.
- Multilingual speech works where the speech engine supports the language; the planner prompt is English.
- Courses are in English and not yet expert-reviewed. CSS, JSX, shell and YAML snippets are shown but not executed.
- AI keys are configured once on the server (`.env`); per-teacher "bring your own key" is not built yet.
- Workbench drafts are AI-written: facts can be wrong and code in them is not run. Teachers must review them; they
  are stored only in the teacher's browser (or a downloaded JSON file).
- Gemini is tested live (OpenAI-compatible endpoint); the Claude adapter only against mocked responses.
- The word bank lives in one browser; it is not synced across a teacher's devices (no teacher accounts yet).
