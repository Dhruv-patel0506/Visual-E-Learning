# Project status — 2026-11-28

**Phase:** production line (backend engine). Frontend designs come later and will embed the LessonPackage JSON.

## Live
- Showcase site (Vercel): https://visual-e-learning.vercel.app. It has the 10 designs, a device viewer at `/viewer`, and the sample lesson at `/lesson`.
- Design compatibility: `scripts/audit_designs.js` ran 210 checks with 0 issues (10 designs × light/dark × desktop/phone × every module, plus every interaction in every design).

## Implemented and tested (49 automated tests pass: `make test`)
- 10-stage production line: ingest → clean → translate → categorize → understand → analyze → research (discover + scrape) → compose → package → render (optional). It is resumable, versioned and records usage per stage.
- Real-data ingestion: Teams `.vtt` with speaker voice tags, "Name: text" `.txt` (fixes truncated characters), SRT, JSON. Cues are merged into speaker turns.
- Batch import (`_batch.json` + paired files) from the CLI, the admin upload, or the inbox folder. Stubs and duplicates are skipped.
- Speaker roles: the teacher is matched from the faculty list (fallback: most talkative speaker). Students are anonymised; tests confirm no student names appear in the package.
- Deterministic analytics and quality flags.
- Web scraper tool: blocks internal addresses (re-checked on redirects), respects robots.txt, per-host rate limit, size and type limits, main-text extraction, cache in the knowledge library.
- LessonPackage JSON contract, plus `GET /api/v1/catalog` and `GET /api/v1/lessons/{id}/package`.
- Admin: Import batch, Knowledge library, Ask the librarian, catalogue and analytics on each lecture, preview / package / HTML downloads.
- YouTube research (premium flags): per-topic videos, favourite channels first; video ids validated against research.
- RAG librarian: lessons + scraped pages indexed as passages, tenant-scoped BM25 retrieval, cited answers or abstention; `POST /api/v1/librarian/ask`.
- Student portal (/learn), Razorpay payments for the librarian plan, enrolment, training-data consent + export, librarian reindex.
- Lesson blocks: 21 types (new: video, match, fill_blank), narrated mode (browser speech, en/hi/gu), 10 selectable designs.

## Verified on the real dataset (offline baseline, no API key)
- `Dataset/` (Yagnesh Sir batch): 27 recordings → 26 lectures processed, 1 stub skipped (199 chars). All 10 stages succeeded in about 5 seconds.
- Example analytics for 2026-10-06: 61.5 minutes; teacher talk 88.6%; 17 student questions; Hindi in Devanagari 100%.
- The subject is clearly digital marketing (SEO, guest posting, websites).
- Baseline topic titles are noisy and nothing is translated. This is expected: real quality needs the Claude stages.

## Implemented but not yet run against the live API
- Claude stages for refine, translate, categorize, understand, research and compose. The request shapes are accepted by the SDK, but no real call has been made because **no ANTHROPIC_API_KEY** is set.
- Wikipedia discovery and live scraping: the code exists, but this sandbox's network blocks those hosts. It will work on the VPS.
- faster-whisper ASR (optional install).

## Next
1. Add the API key, run 2-3 lectures through Claude, review the outputs and tune the prompts, then run the whole batch. Consider the Batches API for about 50% cost on backfills.
2. Add a YouTube Data API key and test video discovery live.
3. Go live: Hostinger VPS deploy, domain + HTTPS, Razorpay live keys + webhook, real prices.
4. With the API key: process the batch with Claude, then export the first real training dataset.
4. PostgreSQL with row-level security. Schema upgrades are additive-only for now (`db.add_missing_columns`); adopt Alembic when a rename or drop is needed.
