# AI Tutor Platform: live overlay, 2D/3D visual tutor, Teacher's Workbench

A Windows overlay that sits on top of any app. Students ask a question (typed, spoken, or Alt+Space about what's on screen). The tutor then:
- points at the right spot on the screen;
- draws the explanation in hand-drawn ink (arrows, circles, flowcharts, LaTeX), with a 3D model when that helps;
- narrates it, step by step.

Every answer is saved, so the next similar question replays for ₹0.

```
backend/   FastAPI + PostgreSQL/pgvector: model router, visual cache, RAG librarian, course builder, admin
desktop/   Electron + React + TypeScript overlay: OverlayCanvas2D (tldraw + perfect-freehand + KaTeX),
           Floating3DViewer (React Three Fiber + Bloom), TutorHUD, TeacherWorkbench, AdminDashboard
```

## How an answer is made

1. **Embed the question.** If a saved visual from the same institute is ≥ 0.92 similar, replay it (no model cost).
2. **Screen question?** The vision model returns boxes `[ymin, xmin, ymax, xmax]` on a 0–1000 scale. These are mapped to window and physical pixels using the display's DPI scale.
3. **Plan.** The tutor model plans the steps with a prompt-cached system prompt (syllabus + ingredients + phase). It uses the course RAG and the student's memory ("the architecture we drew last week").
4. **Draw.** The visual model streams `canvas_actions` / `scene3d` as strict JSON, and each step is sent as soon as it's complete.
5. **Narrate.** Narration MP3s are content-addressed (SHA-256), so identical sentences are synthesised once.
6. **Save.** The answer goes to the visual cache, the asset vault and the student's memory. Cost is metered per institute against its monthly budget.

All models are configurable per task (`TUTOR_MODELS` or Admin → Model routing). "Live check" tests each id against your keys.

## Run the backend

```bash
cp backend/.env.example backend/.env   # fill in secrets and keys
POSTGRES_PASSWORD=change-me docker compose up -d --build
```

Development without Docker: Postgres with pgvector, then
`cd backend && pip install -r requirements-dev.txt && uvicorn app.main:app --reload`.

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

- Set `VITE_TLDRAW_LICENSE_KEY` at build time for production. Without it, tldraw shows its watermark.
- The server URL is set on the sign-in screen.
- The JWT is stored with Windows DPAPI (`safeStorage`). If no OS key store exists, the app asks you to sign in on each launch.

| Hotkey | Action |
|---|---|
| Alt+Space | Capture the screen and ask about it |
| Alt+D | Toggle freehand annotation (teacher whiteboard over any app) |
| Alt+C | Clear ink and stop the current answer |

## Learning phases
`FOUNDATION` (intuition first), `GUIDED_PRACTICE` (coach, don't lecture), `MARKET_CAPSTONE` (industry projects).
Teachers set the phase per course in the Workbench. It changes the tutor's style and the course builder's modules.

## Not verified here
- Windows-only behaviour: click-through, DPI on mixed monitors, global hotkeys, and the NSIS installer. The app was smoke-tested in Electron on Linux.
- Live provider calls: the default model ids must be checked with Admin → Live check.
