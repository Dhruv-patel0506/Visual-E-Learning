# Changelog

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
