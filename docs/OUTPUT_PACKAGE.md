# Output package: the contract for frontends

Every processed lecture produces one **LessonPackage** JSON. The schema is the Pydantic model `LessonPackage` in `backend/app/pipeline/contracts.py`. Frontends embed this package; the built-in HTML renderer is only a preview of one possible design.

```
GET /api/v1/catalog?course_code=&subject=&q=&status=     → list of lectures with taxonomy + latest lesson
GET /api/v1/lessons/{lesson_id}/package                   → the LessonPackage
POST /api/v1/librarian/ask  {"question": "...", "course_code": "optional"}
                                                          → answer with numbered sources (RAG librarian)
```
The built-in preview of any lesson accepts `?design=` with one of 10 designs (see `VISUAL_FORMATS.md`).
Auth: an admin session cookie, or an `X-API-Key` header with the institution's key.

| Field | What it holds |
|---|---|
| `schema_version` | `"1.0"`. Additive changes keep the major version, so ignore fields you don't know. |
| `lecture` | id, title, course code and title, `recorded_on` (YYYY-MM-DD), input kind, mode |
| `taxonomy` | subject / domain / subdomain, topics, keywords, difficulty, Bloom levels, prerequisites, audience, content types. Use it for library search and filters. |
| `analytics` | duration, teacher vs student talk %, student questions, content mix by category, teaching density, filtered %, language mix, topic timeline, quality flags |
| `outline` | topics in teaching order, each with summary, teacher flow, concepts and definitions, the teacher's examples, suggested visuals |
| `research` | per-topic deeper notes, real-world examples, misconceptions, key facts, sources, `videos` (YouTube, when enabled); plus `scraped` (pages read) |
| `lesson` | the interactive lesson: modules of 18 declarative block types (see `VISUAL_FORMATS.md`) |
| `transcript` | English turns with timestamps, anonymous speaker (`Teacher`, `Student 1`…), role and category |
| `provenance` | which provider and model produced each stage. The value `offline-baseline` means "not production quality". |

Privacy: student names never appear in the package. Speakers are labelled by role, and the refine stage also replaces names said inside the text (Claude path).

Segment categories: `teaching, example, demonstration, question, answer, assignment, recap, admin, chit_chat`.
