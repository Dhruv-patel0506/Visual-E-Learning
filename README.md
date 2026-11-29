# Visual E-Learning

A **production line** that turns classroom recordings into structured, researched, interactive learning content. You feed it transcripts, audio or video, or just topic names. Feed one lecture, or a whole course at once. Each lecture goes through these stages:

| # | Stage | What happens |
|---|---|---|
| 1 | **ingest** | Parses Teams/Zoom `.vtt` with speaker tags, `.srt`, "Name: text" `.txt` exports, JSON, and audio/video via Whisper. Short cues are merged into speaker turns. |
| 2 | **clean** (refine) | Recognises the teacher from the batch's faculty list, makes students anonymous, removes fillers, noise and non-teaching talk, and repairs mis-heard technical terms. Every edit is recorded so it can be reversed. |
| 3 | **translate** | Gujarati, Hindi or Hinglish (including English terms written in Devanagari) to English. The original text is kept alongside. |
| 4 | **categorize** | Labels every turn (teaching, example, demonstration, question, answer, assignment, recap, admin, chit-chat) and builds the library catalogue entry (subject, topics, keywords, difficulty, Bloom levels, prerequisites). |
| 5 | **understand** | Finds the topics in the teacher's order, the teacher's flow and examples, and concepts with definitions. It reads teaching segments only. |
| 6 | **analyze** | Deterministic analytics: talk share, student questions, content mix, teaching density, language mix, topic timeline, quality flags. |
| 7 | **research** | Discovers sources (Claude web search, or Wikipedia without a key), then the **web scraper** fetches and extracts each page politely and safely, and stores it in the knowledge library. Notes are grounded in the scraped text. |
| 8 | **compose** | Builds the interactive lesson: a declarative `LessonSpec` using 18 visual block types, checked by a safety validator. |
| 9 | **package** | Writes the **LessonPackage** JSON. This is what frontends embed (see [`docs/OUTPUT_PACKAGE.md`](docs/OUTPUT_PACKAGE.md)). |
| 10 | **render** | Optional HTML preview in the reference design. Turn it off with `VEL_RENDER_PREVIEW=false`. |

Whole course at once: `python -m app.cli import-batch /path/to/Dataset --institution weltec` (reads `_batch.json`, pairs `.vtt`/`.txt`, dates each lecture, skips stubs and duplicates). You can also drop the folder into `storage/inbox/<institution>/`, or use **Admin → Import batch**.

Everything is managed from the **admin panel**: institutions, courses, users, lecture submission, live pipeline progress, per-stage output viewer, lesson library with approve/publish, and the audit log.

## Two lesson modes

| Mode | Input | Result |
|---|---|---|
| **Authentic** | Transcript, audio or video | Keeps the teacher's order, voice and examples, and adds research on top |
| **Topic-driven** | Topic names only | The best teaching order, built entirely from research |

## Quick start (local)

```bash
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt          # add requirements-asr.txt for audio/video
cp ../.env.example ../.env                    # set VEL_ADMIN_PASSWORD, VEL_SESSION_SECRET, ANTHROPIC_API_KEY
uvicorn app.main:app --reload                 # admin panel: http://localhost:8000/admin
python -m app.worker                          # second terminal: processes the queue + inbox folder
```

Without `ANTHROPIC_API_KEY` the engine runs a clearly labelled **offline baseline**. It does rule-based cleaning and segmentation, with **no translation and no web research**. Use it for development and tests, not for real lessons.

### Getting lectures in (any volume)

* **Admin panel**: *New lecture* → upload one file or paste text.
* **Inbox folder**: drop a course folder into `storage/inbox/<institution-slug>/`. It can be a batch folder with `_batch.json`, or a folder named by course code. Paired `.vtt`/`.txt` files become one lecture, duplicates are ignored, and `*.topics.txt` runs in topic-only mode. A folder that fails to import moves to `.failed/` and never blocks the queue.
* **API**: create a key under *Institutions* or *Settings*, then:
  ```bash
  curl -H "X-API-Key: $KEY" -F course_code=PHY11 -F input_kind=transcript -F file=@lecture.srt http://host/api/v1/lectures
  curl -H "X-API-Key: $KEY" http://host/api/v1/lectures/<lecture_id>
  ```
* **CLI**: `python -m app.cli import-batch ./transcripts --institution weltec --course PHY11`

### Outputs

Each run writes versioned artifacts to `storage/runs/<institution>/<lecture>/<run>/`:
`01_raw_transcript.json` → `02_clean_transcript.json` → `03_english_transcript.json` → `04_topic_outline.json` → `05_research_pack.json` → `06_lesson_spec.json` → `lesson.html`.
A failed run can be retried from the stage that failed. Reprocessing creates a new lesson version; approved versions are never overwritten.

* `/lessons/<id>`: the interactive lesson. Drafts are visible only to that institution's staff; published lessons are visible to everyone.
* `/lessons/<id>/download`: one self-contained `.html` file with all libraries and fonts inlined. It works offline and can be uploaded to any static host.

## Student portal, payments and training data

* **Students** sign in at `/learn` (the site's home page). They see the published lessons of the courses they are enrolled in, and their progress is saved. Inside every lesson, **💬 Ask** opens the AI librarian. Staff enrol students under **Admin → Courses → Enrol students**; that page can also create accounts with one-time passwords.
* **Payments**: the librarian is a small paid plan (`/learn/plans`). Prices are set in **Admin → Billing**. Razorpay is the provider (`VEL_PAYMENT_PROVIDER=razorpay` plus keys; webhook URL `https://<your-domain>/api/v1/payments/razorpay/webhook`, event `payment.captured`). Plans activate only after the server has checked the payment signature. Renewals add time to the end of the current plan. `VEL_PAYMENT_PROVIDER=dev` simulates payments for demos and is refused in production.
* **Training data**: institutions opt in under **Admin → Training data**. `python -m app.cli export-dataset` writes a versioned dataset (refine, translate, categorize, understand, compose JSONL + manifest with checksums), split 80/10/10 by lecture. Offline-baseline outputs are excluded unless you pass `--include-baseline`. Speaker names are never exported.
* **Librarian index**: rebuilt automatically as lectures are processed. `python -m app.cli reindex` rebuilds it from everything produced so far.

## Visual formats

See [`docs/VISUAL_FORMATS.md`](docs/VISUAL_FORMATS.md) and open `docs/output-contract/visual_formats_gallery.standalone.html` in a browser. That page shows every block type on one real topic.

## Tests

```bash
cd backend && python -m pytest -q
```

## Showcase site on Vercel

`site/` is a static showcase built from the real renderer:
- `index.html`: the 10 designs.
- `viewer.html`: a device viewer with any design, phone/tablet/laptop/desktop, light or dark.
- `lesson.html`: the live sample lesson.

Rebuild it after changing the renderer, then commit:

```bash
backend/.venv/bin/python scripts/build_site.py
```

Check every design after a design change. This runs every design in light and dark, desktop and phone, through all interactions and a text-contrast check:

```bash
node scripts/audit_designs.js docs/output-contract/visual_formats_gallery.standalone.html /tmp/audit.jsonl
```

`vercel.json` serves `site/` with no build step. Deploy it either way:
- **Vercel dashboard:** import this GitHub repository. Every push to `main` then redeploys.
- **Vercel CLI:** `npx vercel@65.15.0 deploy site --prod`.

The full platform (admin, pipeline, student portal, payments) needs a server with a database and a background worker, so it stays on the VPS (below). Vercel hosts only the showcase.

## Deploying on Hostinger

Hostinger **shared/web hosting cannot run this backend**, because it needs Python and a long-running worker. Use a **Hostinger VPS** (Ubuntu): see [`deploy/README.md`](deploy/README.md). Exported standalone lesson `.html` files *can* be uploaded to shared hosting as static pages.

## Repository map

```
backend/app/
  pipeline/contracts.py     versioned data contracts between stages (LessonSpec = output contract)
  pipeline/stages/          ingest, intelligence (clean/translate/understand/research/compose)
  pipeline/baseline.py      offline deterministic baseline
  pipeline/validate.py      deterministic lesson validator
  pipeline/orchestrator.py  stage runner with per-stage persistence and resume
  providers/                LLM (Claude) and ASR (faster-whisper) behind interfaces
  renderer/                 LessonSpec → HTML (template + vetted JS runtime + vendored libs)
  admin/                    admin panel (server-rendered)
  worker.py                 durable DB-backed queue worker + inbox watcher
  main.py                   FastAPI app: admin, API, lesson viewer
docs/output-contract/       reference tutorial + visual formats gallery
.claude/skills/             engineering skill (product + architecture spec)
```
