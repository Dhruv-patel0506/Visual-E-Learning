# CourseCanvas

A teaching website for institutes. It works in any modern browser on phones, tablets and laptops, with nothing to install. Teachers get a companion for running classes; students get in-depth lessons and a tutor beside them.

## What's inside

| Area | What it does |
|---|---|
| **Catalog** | 8 curricula: Data Science, Data Analytics, Digital Marketing, Web Development, Node.js, Full Stack, Cybersecurity and Graphic Design. Each has its own cover art, accents and teaching mix. Paced for depth: NumPy alone is a 6-week course, one function family per lesson. |
| **Lesson player** | Each lesson plays like an animated explainer, one narration line per beat, with captions and an optional browser voice. Scene types: real-world hook, concept, code walkthrough, compare, animated system-design diagram, editable design templates, live calculator, 3D view and recap. Side panel: objectives, **terms in depth** (definition → deep dive → example → misconception), **API reference with every parameter and default**, **market then vs now** with dated sources, and private notes. |
| **Live tutor** | <kbd>Ctrl/⌘+K</kbd> or the floating **Ask** button. Knows the lesson, the current part, the narration line and the code on screen. Streams Claude answers when the server is connected; otherwise answers from the lesson's own notes. **Show in 3D** opens the overlay. |
| **3D overlay** | <kbd>X</kbd> anywhere, or a lesson's 3D part. Nothing is hand-made: a lesson stores only a short **brief**, and the server's API engines (Gemini and Qwen first, Claude and GPT Sol as fallbacks) build the scene for the student's screen shape and device. Lesson scenes are pre-built after generation and cached. **Rebuild** asks for a fresh one. Renders validated scene JSON, never generated code. |
| **Whiteboard** | <kbd>W</kbd> or the floating **Board** button. Pen, highlighter, arrows, boxes, text, eraser, colors, undo. **Board** mode is a clean canvas; **Annotate** inks over the lesson. A hovering **Back to lesson** button returns to the course. Ink is saved per page. |
| **Workbench** | Drag topics from the catalog onto a board (mouse, pen or touch), connect them into a flow, and set depth, length, 3D, practice count and notes for Claude per topic. **Suggest a flow** builds one from a goal. **Generate content** has Claude write each lesson in teaching order. **Open as course** plays it. |
| **Practice & sharing** | After each lesson: multiple-choice, predict-the-output, short-answer and hands-on tasks. **Share with students** creates a link with a class name and due date. With the server, submissions are collected on a results page. |
| **Themes** | Studio, Midnight, Chalkboard, Paper, Neon and High contrast, plus per-curriculum accents. |

## Run it

```bash
npm install
npm run dev          # website on http://localhost:5173 (works offline with the ready lessons)
```

Everything model-made runs on the API server, with keys from its environment. Copy `.env.example` to `.env`, fill in the keys, then start it in a second terminal:

```bash
cp .env.example .env
```

```bash
npm run dev:server   # API on :8787; the dev site proxies /api to it
```

### Which API key does what

| Feature | Gemini (`GEMINI_API_KEY`) | Qwen3 Coder Flash (`QWEN_API_KEY`) | Claude (`ANTHROPIC_API_KEY`) | GPT Sol (`SOL_API_KEY`) |
|---|---|---|---|---|
| Live 3D: <kbd>X</kbd>, **Show in 3D** (latency first) | **1st** | 2nd | 3rd (`claude-haiku-5-5`) | 4th |
| Lesson 3D parts: pre-built once, cached (geometry first) | 2nd | **1st** | 3rd | 4th |
| Design and marketing templates | **1st** | not used | 2nd | 3rd |
| Lesson research and writing, live tutor, **Suggest a flow** | not used | not used | **Always** (`claude-sonnet-5-5`) | not used |

- Set any subset of keys. Engines without a key are skipped. Lessons, the tutor and flow suggestions need the Claude key.
- Reorder with `SCENE_ENGINES`, `LESSON_SCENE_ENGINES` and `TEMPLATE_ENGINES`, e.g. `gemini,claude`. If an engine fails or its output doesn't pass the scene schema, the next engine is tried.
- `npm run check:engines` sends one small real request per configured engine and prints speed and result.
- Keys stay on the server. `/api/health` reports only which engines are on and their model names.
- Every engine returns the same small, validated scene JSON (`src/shared/sceneSchema.ts`). No engine sends code to students' browsers. This keeps output short, which is cheaper and faster, and safe to render.
- **Pre-building:** after a lesson is generated, its 3D parts are built in the background for desktop (16:9) and phone (9:16). `npm run prebuild:3d` does the same for every ready and generated lesson, and skips scenes already built. Other screen shapes are built the first time someone opens them. Each scene is cached, so it costs one engine call in total.
- **Prompt caching:** the engine instructions and primitive library are a fixed system prompt that comes first in every call. Only the short per-request context changes, so the providers' prefix caching applies (Gemini's implicit caching, Claude's `cache_control`).
- **Provider details to confirm on your account:**
  - Gemini: native `generateContent` REST with `responseJsonSchema`. If a model rejects that field, the request is retried with the schema in the prompt. The default `GEMINI_MODEL` is `gemini-3.1-flash-lite`; set the exact ID you use. `GEMINI_API_STYLE=openai` switches to Gemini's OpenAI-compatible endpoint, which takes the key as `Authorization: Bearer`.
  - Qwen: Model Studio's OpenAI-compatible endpoint in JSON mode, with the schema in the prompt. The default `QWEN_BASE_URL` is the Singapore endpoint, and keys are region-specific.
  - GPT Sol: OpenAI-compatible `chat/completions` with a JSON-schema response format. `SOL_SERVICE_TIER` is sent as `service_tier`.

For production, `npm start` builds the site and serves both the site and the API from one port. To host the site separately (CDN, institute domain), set `VITE_API_BASE` at build time and `CORS_ORIGINS` on the server.

## Deploying on Vercel

The repo deploys as-is: `vercel.json` builds the site with Vite (`dist/`) and serves the API as one serverless function (`api/index.ts` → `src/server/app.ts`). Every push to `main` redeploys.

Set these in Vercel → Project → Settings → Environment Variables:

| Variable | Value |
|---|---|
| `GEMINI_API_KEY` | your Google AI Studio key (**secret**, add it yourself) |
| `GEMINI_API_STYLE` | `openai` |
| `GEMINI_MODEL` / `GEMINI_REASONING` | `gemini-3.1-flash-lite` / `low` (live 3D and tutor, ~2-5 s) |
| `GEMINI_LESSON_MODEL` | `gemini-3.5-flash` (lesson 3D parts, richer, built once) |
| `SCENE_DETAIL` | `max` |
| `TUTOR_ENGINE`, `SCENE_ENGINES`, `LESSON_SCENE_ENGINES`, `TEMPLATE_ENGINES` | `gemini` |
| `CLAUDE_ENGINE` | `off` until you add `ANTHROPIC_API_KEY` (lesson generation needs Claude) |

Serverless notes: the function's disk is temporary, so cached scenes and class assignments made on Vercel don't last. Lesson 3D scenes for the ready lessons ship in `prebuilt/scenes/` (made by Gemini with `DATA_DIR=prebuilt npm run prebuild:3d`). Move assignments to a database (e.g. Postgres or Redis from the Vercel Marketplace) before using them with a class.

## How a lesson is generated

`POST /api/lessons/generate` runs as a queued job (`GET /api/jobs/:id` reports the stage):

1. **Research.** Claude with the web search tool collects dated then-vs-now facts, current versions and a real case, each with a source.
2. **Write.** One structured call returns `Lesson` JSON (`src/shared/lessonSchema.ts`). The system prompt is the `lesson-author` skill, the curriculum's expert skill (`skills/curricula/*.md`) and a finished lesson from that curriculum as the quality bar. It is cached across calls.
3. **Verify.** Every Python and JavaScript sample is executed and its real stdout replaces the model's. `verified` is set only if the sample ran.
4. **Validate.** The lesson is schema-checked and saved to `data/lessons/`. A 3D part is stored as a brief only. Its scene is built later by the 3D engine, when someone opens it.

The Claude models are `claude-sonnet-5-5` for writing and tutoring (the course brain), and `claude-haiku-5-5` as a 3D and template fallback. Both can be overridden with `ORCHESTRATOR_MODEL`, `TUTOR_MODEL` and `LIVE_OVERLAY_MODEL`. Server-side refusal fallbacks are enabled.

### Plugging in another engine

- 3D scenes: set `SCENE_ENGINE_URL` (and `SCENE_ENGINE_TOKEN`). It goes first in the chain. It receives the live request and returns `{ scene }`.
- Design templates: set `TEMPLATE_ENGINE_URL` (and `TEMPLATE_ENGINE_TOKEN`). It goes first in the chain. It receives `{ brief, schema }` and returns `{ template }`.
- If an engine fails or returns invalid output, the next engine in the chain is tried.

Every engine's output is re-validated against the same schemas, so any provider can stand in.

## Ready-made lessons (verified)

| Curriculum | Lesson | Highlights |
|---|---|---|
| Data Science | Creating arrays: array, zeros, full, arange, linspace | NumPy 2.x signatures with every default, the arange float trap, 3D array view |
| Data Analytics | Window functions | Running totals and ranks, checked in SQLite; evaluation-order diagram |
| Digital Marketing | CAC, LTV and ROAS | Live calculator, the ATT data-flow change, two ad templates |
| Node.js | The event loop | Deterministic output order, 3D phase stack, `nextTick` vs `setImmediate` |
| Cybersecurity | SQL injection and parameterized queries | Sandboxed bypass and fix, MOVEit case, defense in depth |
| Graphic Design | Color systems and accessible contrast | WCAG math in code, HSL/RGB in 3D, accessible templates |

`npm run verify` re-runs every code sample, API example and predict question against the real interpreters. `npm test` runs the offline smoke tests.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Status and which engines are configured (never the keys) |
| POST | `/api/lessons/generate` | Queue generation `{ lessonId, depth, minutes, threeD, market, practice, notes, title?, curriculum? }` |
| GET | `/api/jobs/:id` | Job state, stage and the finished lesson |
| GET | `/api/lessons/:id` | Ready or generated lesson |
| POST | `/api/ask` | Tutor answer as server-sent events |
| POST | `/api/overlay/scene` | Build (or return the cached) scene for a lesson's 3D part `{ lessonId, index, aspect, tier, fresh? }` |
| POST | `/api/overlay/live` | Build a 3D scene for what's on screen |
| POST | `/api/flows/suggest` | Ordered lessons for a teacher's goal |
| POST | `/api/templates/generate` | One design template from a brief |
| POST | `/api/assignments` · GET `/:id` · POST `/:id/submit` · GET `/:id/results` | Shared practice and class results |

## Before production

- **Code execution.** Generated samples run in a temp directory with an empty environment and a 15 s timeout. On a shared server, run verification in an isolated container, or set `CODE_RUNNER=off`.
- **Storage.** Lessons and assignments are JSON files in `DATA_DIR`. Move them to a database for multi-institute use, and add authentication (teacher accounts, student roster) before collecting real student data.
- **Costs.** Generation is the expensive step, and each lesson is generated once and cached. Tutor answers use low effort with a cached system prompt.

## Project layout

```
src/main.ts            app shell, routes (#home, #curriculum-…, #course-…, #lesson-…, #practice-…, #workbench, #assignments, #results-…)
src/app/               views, lesson scenes, tutor, whiteboard, 3D overlay, themes, local store
src/content/           catalog (curricula.ts) and ready lessons
src/shared/            lesson and scene schemas
src/engine/            three.js overlay engine (lazy-loaded)
src/server/            API: generation pipeline, tutor stream, assignments
src/server/engines/    API-key engines: Gemini, Qwen + GPT Sol (OpenAI-compatible), Claude, generic HTTP, and the chains (index.ts)
src/server/scenes.ts   lesson 3D: brief → engine → cache, pre-building
scripts/prebuild3d.ts  npm run prebuild:3d
skills/                lesson-author, ask-tutor, flow-planner, template-designer, curricula/*, live-overlay-compiler
```
