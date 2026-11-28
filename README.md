# Visual E-Learning

Turns classroom lectures into **interactive, visual lessons**. You give it a transcript, an audio file, a video file, or just topic names. The engine:

1. **Ingests** the input. Audio and video are transcribed locally with Whisper.
2. **Cleans** the transcript. It removes fillers, repetition, noise tags and non-teaching talk (attendance, audio checks), and records every edit so it can be reversed.
3. **Translates** to English. Gujarati, Hindi and Hinglish are supported, and the original text is kept alongside.
4. **Understands** the lecture: the topics, the teacher's flow and examples, concepts and definitions.
5. **Researches** each topic on the web through Claude's web search, keeping only source URLs the search actually returned.
6. **Composes** a declarative `LessonSpec` covering 18 kinds of interactive blocks. A validator then removes anything unsafe or broken.
7. **Renders** HTML that looks and works like the reference tutorial in `docs/output-contract/reference_tutorial.html`.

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
* **Inbox folder**: drop files into `storage/inbox/<institution-slug>/<course-code>/`. The worker queues each new file exactly once (deduplicated by content hash). Name a file `*.topics.txt` for topic-only mode.
* **API**: create a key under *Institutions* or *Settings*, then:
  ```bash
  curl -H "X-API-Key: $KEY" -F course_code=PHY11 -F input_kind=transcript -F file=@lecture.srt http://host/api/v1/lectures
  curl -H "X-API-Key: $KEY" http://host/api/v1/lectures/<lecture_id>
  ```
* **CLI**: `python -m app.cli batch ./transcripts --institution weltec --course PHY11`

### Outputs

Each run writes versioned artifacts to `storage/runs/<institution>/<lecture>/<run>/`:
`01_raw_transcript.json` → `02_clean_transcript.json` → `03_english_transcript.json` → `04_topic_outline.json` → `05_research_pack.json` → `06_lesson_spec.json` → `lesson.html`.
A failed run can be retried from the stage that failed. Reprocessing creates a new lesson version; approved versions are never overwritten.

* `/lessons/<id>`: the interactive lesson. Drafts are visible only to that institution's staff; published lessons are visible to everyone.
* `/lessons/<id>/download`: one self-contained `.html` file with all libraries and fonts inlined. It works offline and can be uploaded to any static host.

## Visual formats

See [`docs/VISUAL_FORMATS.md`](docs/VISUAL_FORMATS.md) and open `docs/output-contract/visual_formats_gallery.standalone.html` in a browser. That page shows every block type on one real topic.

## Tests

```bash
cd backend && python -m pytest -q
```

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
