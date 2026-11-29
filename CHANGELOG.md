# Changelog

## 2026-11-29 — v0.4.1
- Showcase site deployed to Vercel (https://visual-e-learning.vercel.app): design gallery, device viewer, live lesson.
- All 10 designs pass a full browser compatibility audit (functionality, readability, phone layout).

## 2026-11-28 — v0.4.0
- Student portal at `/learn`: sign-in, library of enrolled courses, server-saved progress, librarian side panel inside lessons. Published lessons are no longer public: enrolled students and staff only.
- Payments: Razorpay adapter (orders, checkout signature, webhook), dev simulator, plans and billing admin, idempotent activation, renewals extend.
- Enrolment by e-mail with optional bulk account creation.
- Training data: institution consent, versioned lecture-split dataset export (CLI + admin), `reindex` command for the librarian.
- Admin and student logins share one sign-in routine (throttling, suspension, audit).

## 2026-11-28 — v0.3.0
- YouTube research with the teacher's favourite channels (premium flags, needs `VEL_YOUTUBE_API_KEY`).
- RAG librarian over lessons and scraped pages: API, admin page, audited for future billing.
- New blocks: `video`, `match`, `fill_blank`; narrated mode in English, Hindi and Gujarati.
- 10 designs (studio, reels, neon, chalkboard, notebook, magazine, glass, comic, minimal, terminal), switchable per viewer; bundled OFL fonts.

## 2026-11-28 — v0.2.1 (audit fixes)
- Reliability: a bad inbox folder is parked and never blocks the queue. Runs send a heartbeat so long jobs are not picked up twice. Failed scrapes are retried after 1 day. The scraper client is closed after every run. Missing lesson files return a 404.
- Security: refuses to start in production with default secrets. Suspended institutions are locked out. Login is throttled (10 failures per 15 minutes). Uploads use unique temp files. The scraper checks the connected address (DNS-rebinding guard).
- Data: existing databases are upgraded in place (additive columns). Research sources are stored per topic. Usage is summed safely across threads.
- Lean: removed `cli batch` (use `import-batch`), the empty `app/api` package, and unused helpers. The inbox and admin upload reuse the batch importer.
- Admin times are shown in `VEL_DISPLAY_TIMEZONE` (default Asia/Kolkata). The catalogue API uses 2 queries instead of about 2 per lecture.

## 2026-11-28 — v0.2.0 (production line)
- New stages: categorize (segment categories and library taxonomy), analyze (deterministic analytics), package (LessonPackage JSON). Render is now an optional preview.
- Web scraper tool and knowledge library: safe, polite fetching with main-text extraction and caching; Wikipedia discovery when there is no key.
- Teams `.vtt`/`.txt` ingestion with speakers; speaker roles from faculty metadata; student anonymisation.
- Batch import from `_batch.json` folders (CLI, admin upload, inbox).
- APIs: `/api/v1/catalog`, `/api/v1/lessons/{id}/package`. Admin: Import batch, Knowledge library, analytics view.
- Optional `VEL_LLM_MODEL_BULK` for the high-volume stages.

## 2026-11-28 — v0.1.0
- First backend engine: 7-stage pipeline (ingest → clean → translate → understand → research → compose → render) with resumable, versioned runs.
- Claude provider (structured outputs, web research) and an offline baseline.
- Interactive lesson renderer with 18 visual block types, a standalone export, and dark and mobile support.
- Admin panel: institutions, courses, users, lectures and pipeline, lesson library, audit log, settings.
- Ingestion API with institution API keys; inbox-folder batch intake; CLI.
- Visual formats gallery and Hostinger VPS deployment guide.
