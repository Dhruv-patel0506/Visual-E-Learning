# Project status — 2026-11-28

**Phase:** backend engine and admin panel, first vertical slice. The status labels follow the skill's definitions.

## Implemented and tested (13 automated tests pass: `make test`)
- Data contracts for every stage, including `LessonSpec` with 18 block types (`pipeline/contracts.py`).
- Ingest: plain text, SRT/VTT, JSON transcripts, topic lists. Audio/video go through FFmpeg and then faster-whisper.
- Offline baseline for clean, translate (pass-through only), understand, research (none) and compose. It is labelled `offline-baseline`.
- Deterministic lesson validator. It blocks unsafe math expressions, removes broken quiz/flow/lab blocks, and repairs slider ranges.
- Renderer with the same design system as the reference tutorial. It runs in normal mode (served) and standalone mode (one file, offline). Verified in Chromium: no JS errors; quiz, lab, flashcards, ordering, dark mode and a 390 px mobile layout all work.
- Orchestrator: per-stage artifacts, status and usage in the DB; resume from the failed stage; versioned lessons.
- Durable worker: atomic claim, stale-lock recovery, inbox folder watcher with hash dedupe.
- Admin panel: login, CSRF, roles (super admin / institution admin / teacher), institutions (suspend, API keys), courses, users, lecture submission, live pipeline view, artifact viewer, lesson library with publish/unpublish, audit log, settings.
- API: `POST /api/v1/lectures`, `GET /api/v1/lectures/{id}` with institution API keys.
- Tenant isolation is tested for admin pages, lesson viewer and API.

## Implemented but not yet run against the live API
- Claude adapter (`providers/llm.py`): streaming, adaptive thinking, structured outputs with a validated-JSON fallback, server-side refusal fallback, web search with `pause_turn` continuation. The request shapes were checked against the installed SDK offline. No real call has been made because **no ANTHROPIC_API_KEY is available in this environment**.
- faster-whisper ASR adapter. It is an optional install and has not been run here.

## Not started
- Student-facing library, payments and RAG librarian; YouTube research (premium); TTS narration; MP4 export; PostgreSQL RLS; MFA.

## Blockers / needed from owner
1. `ANTHROPIC_API_KEY`, to run the real intelligence and evaluate quality on the sample course.
2. Access to `Dhruv-patel0506/Dataset-`. It is private or unreachable from this session: link GitHub to Claude.
3. Access to push to `Dhruv-patel0506/Visual-E-Learning`: link GitHub at claude.ai/connect-github.

## Next three tasks
1. Run the sample course through Claude, review the lessons, and tune the compose prompt and block mix.
2. Add the `hotspot`, `match` and `fill_blank` blocks and the narrated mode (see docs/VISUAL_FORMATS.md).
3. Add a student portal and library with published lessons, then RAG over the institution's lessons.
