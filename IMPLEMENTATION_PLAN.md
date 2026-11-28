# Implementation plan

| ID | Module | Task | Priority | Depends | Acceptance | Status | Evidence |
|---|---|---|---|---|---|---|---|
| P1 | contracts | Stage contracts and LessonSpec (18 blocks) | P0 | — | Gallery spec validates and covers all types | DONE | test_gallery_spec_validates… |
| P2 | ingest | txt/srt/vtt/json/topics plus audio/video via ASR | P0 | P1 | Parsers tested | DONE (ASR untested) | test_srt…, test_plain… |
| P3 | intelligence | Claude clean/translate/understand/research/compose | P0 | P1 | Real lecture → good lesson | IN_PROGRESS (needs key) | fake-LLM test passes |
| P4 | baseline | Offline deterministic pipeline | P0 | P1 | End-to-end without network | DONE | test_orchestrator… |
| P5 | validate | Safety and integrity validator | P0 | P1 | Unsafe expressions dropped | DONE | test_validator… |
| P6 | renderer | HTML runtime matching the reference design | P0 | P1 | Browser check, no errors | DONE | Playwright check |
| P7 | jobs | Durable worker, resume, inbox, dedupe | P0 | P3 | Resume skips finished stages | DONE | test_orchestrator… |
| P8 | admin | Admin panel, RBAC, CSRF, audit | P0 | P7 | Tenant isolation tests | DONE | test_admin_api.py |
| P9 | api | API-key ingestion | P1 | P8 | 202 + status polling | DONE | test_api_key_ingestion |
| P10 | eval | Run sample course with Claude, review quality | P0 | P3, key, dataset | Teacher-reviewed lessons | BLOCKED | — |
| P11 | blocks | hotspot, match, fill_blank, narration | P1 | P6 | Gallery updated | NOT_STARTED | — |
| P12 | student | Student portal, library, payments, RAG librarian | P1 | P8 | Student sees published only | NOT_STARTED | — |
| P13 | youtube | YouTube research and favourite channels (premium flag) | P2 | P3 | Flagged feature | NOT_STARTED | — |
| P14 | infra | PostgreSQL plus row-level security, backups | P1 | P8 | RLS tests | NOT_STARTED | — |
