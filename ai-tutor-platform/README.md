# AI Tutor Platform: live overlay, 2D/3D visual tutor, Teacher's Workbench

A Windows overlay that sits on top of any app. Students ask a question (typed, spoken, or Alt+Space about what's on screen). The tutor then:
- points at the right spot on the screen;
- draws the explanation in hand-drawn ink (arrows, circles, flowcharts, LaTeX), with a 3D model when that helps;
- narrates it, step by step.

Every answer is saved, so the next similar question replays for ₹0.

```
backend/   FastAPI + PostgreSQL/pgvector: model router, visual cache, RAG librarian, course builder, admin
desktop/   Electron + React + TypeScript overlay: OverlayCanvas2D (perfect-freehand ink + whiteboard + KaTeX),
           Floating3DViewer (React Three Fiber + Bloom), TutorHUD, TeacherWorkbench, StudentPanel, AdminDashboard
```

## Three panels: admin, teacher, student

- **Admin**: institutes, monthly AI budgets (in each institute's time zone), usage and cache hit rate, and
  **AI providers & keys** plus **Model routing**. Nothing about models is hardcoded:
  - Paste each provider's API key in the admin panel. It is encrypted with `TUTOR_SECRETS_KEY` and only its last 4
    characters are ever shown again.
  - Pick the model for each job: live tutor, 2D/3D overlay, screen understanding, course builder, voice,
    speech-to-text, embeddings. A model id `name/model` uses the key saved under `name`.
  - Any OpenAI-compatible service (for example a 3D generation API) works: kind `openai` plus its base URL.
  - Enter a price for models the system can't price, so budgets count them. **Live check** proves each key and
    model with a tiny call.
  - Changes reach every API process within 30 seconds. Environment variables (`ANTHROPIC_API_KEY`, ...) are only
    a fallback.
- **Teacher (Workbench)**: upload lectures; the course and its topics come from what the lectures actually taught,
  marked *in depth* or *mentioned*. Then:
  - **I teach**: tick only the topics you teach (in-depth ones start ticked).
  - **Open**: students see and can ask about open topics only. **Set today's class** opens the picked topics.
  - **Lesson**: every taught topic gets full study material with worked examples, practice with answers,
    and a step-by-step presenter for teaching live. Draw over it with the whiteboard (✎ or Alt+D).
  - **Students**: enrol by email (new students get a first password).
  - Uploading another lecture rebuilds from all lectures; pins, topic choices and lessons are kept.
  - Names are removed before anything is stored. This covers speaker labels, enrolled students and the
    "names to remove" list. A name outside those is not detected.
- **Student**: only enrolled courses and open topics. The server never sends future or excluded topics.
  - The tutor is gated on the server: a question nearer a locked topic gets "comes later", and one outside the
    course gets a pointer to the open topics. Both cost no model call beyond the question's embedding.

## How an answer is made

1. **Embed the question.** Students: check it against the open topics first.
   - If a saved visual from the same course and learning phase is ≥ 0.92 similar, replay it (no model cost).
   - Answers about a screenshot are never cached or replayed.
2. **Screen question?** The vision model returns boxes `[ymin, xmin, ymax, xmax]` on a 0–1000 scale. These are mapped to window and physical pixels using the display's DPI scale.
3. **Plan.** The tutor model plans the steps with a prompt-cached system prompt (syllabus + ingredients + phase). It uses the course RAG and the student's memory ("the architecture we drew last week").
4. **Draw.** The visual model streams `canvas_actions` / `scene3d` as strict JSON, and each step is sent as soon as it's complete.
5. **Narrate.** Narration MP3s are content-addressed (SHA-256), so identical sentences are synthesised once.
6. **Save.** The answer goes to the visual cache, the asset vault and the student's memory.
   - Every paid call is billed the moment it returns, so a cancelled or failed answer still counts against the budget.

All models are configurable per task (Admin → Model routing, or `TUTOR_MODELS`). The defaults run everything on
**one Gemini key**:

| Task | Model |
|---|---|
| Tutor | `gemini-3.8-flash` |
| 2D/3D overlay | `gemini-3.8-flash` |
| Course builder and lessons | `gemini-3.8-flash` |
| Screen understanding | `gemini-3.5-flash-lite` |
| Embeddings | `gemini-embedding-2` |
| Voice | `gemini-3.8-flash-tts` |
| Speech-to-text | `gemini-3.5-flash-lite` (audio in, transcript out) |

- **Live answers:** the tutor, overlay and screen tasks use low thinking, to keep answers fast.
- **Structured output:** Gemini returns it in JSON mode, validated against our schemas with automatic retries.
- **Vertex AI keys:** a Vertex AI express key (`AQ.…`) needs the base URL
  `https://aiplatform.googleapis.com/v1/publishers/google` on the `gemini` provider. **Live check** shows whether
  your key needs it.

## Going live

**[deploy/HOSTINGER.md](deploy/HOSTINGER.md)** covers the laptop trial (`deploy/run-local.ps1`), a Hostinger
VPS with automatic HTTPS (`deploy/setup.sh`), downloading the Windows installer built by GitHub Actions, and the
first steps in the Admin panel.

## Run the backend

```bash
cp backend/.env.example backend/.env   # fill in secrets and keys
POSTGRES_PASSWORD=change-me docker compose up -d --build
```

Development without Docker: Postgres with pgvector, then
`cd backend && pip install -r requirements-dev.txt && uvicorn app.main:app --reload`.

- **Schema:** the schema is managed by Alembic. Startup runs `alembic upgrade head`.
  - After changing `app/models.py`, run `alembic revision --autogenerate -m "what changed"` and review the file.
  - A test fails if models and migrations drift apart.
- **Pricing:** production refuses to start if a routed model has no known price, because its cost would bypass
  the budgets. All Gemini defaults are priced. For others, such as DeepSeek, enter the price in Admin → Model routing.
- **Rate limits:** set `FORWARDED_ALLOW_IPS` to your reverse proxy's IP. Only that proxy may set the client IP
  that rate limits use.

Tests use a real Postgres. Paid model calls are faked.

```bash
cd backend && TUTOR_TEST_DATABASE_URL=postgresql+asyncpg://postgres@127.0.0.1:5432/tutor_test python -m pytest -q
```

## Build the desktop app

```bash
cd desktop && npm ci
npm run gen:types     # after changing backend/app/schemas.py (needs: python backend/scripts/export_schemas.py)
npm run typecheck && npm run build
npm run dist:win      # NSIS installer in desktop/release (run on Windows)
```

- The server URL is set on the sign-in screen.
- The JWT is stored with Windows DPAPI (`safeStorage`). If no OS key store exists, the app asks you to sign in on each launch.

| Hotkey | Action |
|---|---|
| Alt+Space | Capture the screen and ask about it |
| Alt+D (or ✎) | Whiteboard over any app and over the 3D view |
| Alt+C | Clear your ink (undoable); the answer and the 3D view stay |

**Whiteboard tools:**
- **Drawing:** pen (P, real stylus pressure), highlighter (H), hand-drawn arrow (A), box (B) and circle (O),
  text notes (T), eraser (E).
- **Editing:** undo and redo (Ctrl+Z, Ctrl+Shift+Z).
- **Background:** over your screen, a blackboard or a whiteboard.
- **✋ (M)** passes the mouse to the 3D view, so you can rotate the model while your notes stay on screen.
- Notes stay after you press Done, until cleared. The 3D view stays until you close it or a new 3D scene
  replaces it.

## Learning phases
`FOUNDATION` (intuition first), `GUIDED_PRACTICE` (coach, don't lecture), `MARKET_CAPSTONE` (industry projects).
Teachers set the phase per course in the Workbench. It changes the tutor's style and the course builder's modules.

## Not verified here
- Windows-only behaviour: click-through, DPI on mixed monitors, global hotkeys, and the NSIS installer. The app was smoke-tested in Electron on Linux.
- Live provider calls: the default model ids must be checked with Admin → Live check.
