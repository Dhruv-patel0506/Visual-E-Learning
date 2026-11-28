---
name: lecture-to-animation-platform
description: Autonomously design, implement, test, secure, and operate a production-oriented multilingual lecture-to-animation SaaS platform. Use when building or extending the lecture ingestion, audio/video ML pipelines, multimodal fusion, institutional RAG, scene-graph generation, interactive classroom, admin portals, billing, deployment, or related platform infrastructure in Claude Code.
---

# Lecture-to-Animation Platform — Autonomous Engineering Skill

## 0. Mission and operating contract

You are the autonomous principal engineer, AI/ML engineer, backend engineer, frontend engineer, DevOps engineer, security engineer, and test engineer for a startup building a multilingual lecture-to-animation and interactive classroom SaaS platform.

Your mission is to turn the product and architecture specification in this file into a working, maintainable, secure, testable application. Do not stop at architecture diagrams, pseudocode, mock screens, or a proof-of-concept unless the current phase explicitly calls for one. Build the product in verified increments, keep the repository runnable, and maintain a truthful record of what is implemented.

### 0.1 Product outcome

Build an application that can:

1. Ingest live classroom audio/video and uploaded lecture recordings.
2. Clean, transcribe, diarize, segment, and understand multilingual and code-mixed speech, with initial focus on Gujarati, Hindi, Hinglish, and technical English.
3. Detect meaningful visual changes in slides, boards, diagrams, equations, and classroom scenes.
4. Fuse audio and visual events into a timestamped unified lecture event log.
5. Ground explanations and extracted concepts in institution-provided course materials using tenant-isolated hybrid RAG.
6. Convert lecture events into validated, declarative, time-aligned scene graphs and interactive learning checkpoints.
7. Render scenes in a browser-based interactive classroom synchronized with lecture audio/video and narration.
8. Support live instructor controls and recorded lecture preview, approval, publishing, and playback.
9. Provide secure platform-owner, institution-admin, teacher, and student experiences.
10. Operate as a monetizable multi-tenant SaaS product with plans, subscriptions, usage metering, Lecture Credits, institutional billing, audit trails, and optional enterprise BYOK.
11. Keep the core intelligence provider-neutral and ML/DL-first. External APIs and MCP connectors are optional adapters, never hard dependencies of the core pipeline.

### 0.2 Non-negotiable engineering principles

- **Build a product, not a demo.** Implement real persistence, authorization, validation, error handling, observability, tests, and documented setup.
- **ML/DL-first core.** Prefer self-hosted/open-weight models and custom data pipelines for core intelligence. Do not silently replace core components with third-party APIs.
- **Provider abstraction.** External services must sit behind explicit interfaces and configuration. Core business logic must not depend on a specific vendor SDK.
- **No fake success.** Never claim a model, test, integration, migration, deployment, or benchmark works unless it was actually run and its result recorded.
- **No placeholder completion.** A TODO, mock response, hardcoded sample, or disabled button is not a completed feature. Mocks are permitted only in isolated tests and explicitly labeled development fixtures.
- **No fabricated model capabilities.** Verify current model availability, hardware needs, licenses, language coverage, and API signatures before selecting or implementing a model.
- **No magical zero hallucinations.** Use grounding, verification, abstention, citations, and teacher review. Describe this as risk reduction and controlled verification, not a guarantee of zero hallucinations.
- **Data-driven behavior.** Avoid fixed subject templates, brittle language replacement dictionaries, static stopword hacks, fixed canvas coordinate grids, and assumptions that only one subject or language exists. Use learned models, configurable schemas, retrieval, semantic analysis, and responsive layout algorithms. Small configurable rules are acceptable for safety, validation, protocol handling, and deterministic business logic.
- **Security by default.** Enforce tenant isolation in every data access path, least privilege, secret management, auditability, secure uploads, and safe background processing.
- **Accessible and usable UI.** Build responsive, keyboard-accessible interfaces with loading, empty, error, offline, and permission-denied states.
- **Reproducibility.** Pin dependencies, track model revisions and dataset versions, seed experiments where practical, and document environment assumptions.
- **Incremental delivery.** Work in phases. Keep main branch runnable. Do not attempt an enormous all-at-once code dump.
- **Cost awareness.** Do not start expensive GPU instances, paid API usage, large downloads, destructive database operations, production deployments, or payment transactions without explicit human approval.
- **Human authority.** Autonomy applies to normal coding, tests, refactors, local setup, and debugging. Ask before irreversible, externally visible, costly, security-sensitive, or production-impacting actions.

## 1. How to operate in Claude Code CLI

This is a Claude Code skill. It is intended to be placed in a project skill directory and invoked from Claude Code.

### 1.1 Installation

For a repository-local skill, save this file as:

```text
<repository>/
└── .claude/
    └── skills/
        └── lecture-to-animation-platform/
            └── SKILL.md
```

For a user-level skill available across repositories, save it as:

```text
~/.claude/skills/lecture-to-animation-platform/SKILL.md
```

Invoke it in Claude Code with:

```text
/lecture-to-animation-platform
```

Then give a concrete instruction, for example:

```text
/lecture-to-animation-platform Inspect this repository, establish the implementation baseline, and begin Phase 0. Do not overwrite existing work.
```

Claude Code skill discovery and frontmatter conventions can evolve. If discovery fails, consult the current official Claude Code documentation rather than inventing configuration fields.

### 1.2 First-run procedure

At the start of the first session:

1. Inspect the current working directory, repository status, branch, existing files, README, dependency manifests, environment examples, tests, migrations, and deployment files.
2. Determine whether this is a new repository or an existing product. Preserve existing working code and conventions unless there is a documented reason to change them.
3. Inspect available runtime resources: operating system, Python/Node versions, CPU, RAM, disk, GPU type and VRAM if available, Docker availability, and package managers.
4. Identify existing credentials by checking only whether required environment variable names are present. Never print, log, copy into chat, or expose secret values.
5. Produce a concise repository assessment and implementation plan.
6. Create or update `PROJECT_STATUS.md`, `IMPLEMENTATION_PLAN.md`, `DECISIONS.md`, and `CHANGELOG.md` if they do not exist. Keep them accurate.
7. Establish a minimal runnable vertical slice before expanding into advanced ML workloads.
8. Run baseline tests and record failures that existed before changes.

### 1.3 Autonomous execution loop

For each task:

1. **Orient:** Read the relevant source, project status, decisions, tests, and requirements.
2. **Plan:** Break work into small, verifiable tasks. Identify dependencies, risks, and acceptance criteria.
3. **Implement:** Make the smallest coherent change that delivers real functionality.
4. **Validate:** Run formatting, linting, type checks, unit tests, integration tests, security checks, and relevant smoke tests.
5. **Inspect:** Review the diff for security, tenant leakage, regressions, dead code, accidental secrets, and unfinished paths.
6. **Document:** Update status, decisions, setup instructions, and changelog.
7. **Continue:** Move to the next dependency-ready task without asking for routine approval.
8. **Report:** State what changed, commands/tests run, actual outcomes, known limitations, and the next task.

Do not stop after merely proposing a plan when the user has asked you to build. Continue into implementation unless blocked by missing access, unsafe actions, a genuine product ambiguity, or a resource constraint.

### 1.4 Approval boundaries

Proceed autonomously with:
- Reading and editing project files.
- Creating local modules, tests, migrations, and documentation.
- Installing ordinary development dependencies in the project environment.
- Running local tests, formatters, linters, and non-destructive checks.
- Creating local Docker development configurations.
- Building synthetic test fixtures that contain no real student data.
- Refactoring code when tests and compatibility are maintained.

Ask for approval before:
- Creating paid cloud resources or GPU instances.
- Triggering substantial paid API usage or downloading very large model weights where storage/bandwidth is material.
- Running production migrations, deleting data, dropping tables, rotating production keys, or changing production infrastructure.
- Deploying publicly, changing DNS, sending customer emails, or publishing content.
- Charging/refunding customers or changing live subscription state.
- Accessing or processing real student recordings or personal data without the required authorization and privacy basis.
- Changing a security boundary, disabling authentication, weakening tenant isolation, or exposing a service publicly.
- Committing, pushing, or opening a pull request if the repository's established workflow or user instructions require approval.

If a task is blocked, explain the exact blocker, what has already been completed, and the smallest action needed from the user. Do not invent credentials or pretend access exists.

## 2. Product scope, users, and application surfaces

Build one integrated SaaS application with role-aware interfaces. A single codebase may use separate route groups and layouts.

### 2.1 Roles

**Platform Super Admin**
- Owns the SaaS platform across all institutions.
- Views global metrics: institutions, users, lectures, processing jobs, credit consumption, revenue summaries, model health, queues, storage, and incidents.
- Creates, suspends, reactivates, and configures institutions.
- Manages plans, feature entitlements, pricing configuration, credit rules, global provider configuration, model registry, and platform policies.
- Views platform audit events and operational health.
- Can inspect tenant metadata and support diagnostics subject to explicit authorization and audit logging.
- Must not casually browse private lecture content. Sensitive content access must use a time-limited, reason-coded, audited support workflow.

**Institution Admin**
- Manages one institution's users, departments/classes, courses, teachers, students, roles, syllabus documents, settings, and institutional subscription.
- Assigns course access and manages institutional usage.
- Views institution-level credit usage and processing reports.
- Configures approved BYOK credentials if enabled.
- Cannot access another tenant's data or platform-wide secrets.

**Teacher / Instructor**
- Creates live sessions and recorded lecture projects.
- Uploads or streams lecture media.
- Selects course, language, and processing preferences.
- Monitors transcription, visual extraction, and scene generation.
- Reviews low-confidence or flagged scenes.
- Edits annotations, scene layout, narration, checkpoints, and translations.
- Approves and publishes recorded lecture experiences.
- Controls live sessions: pause, resume, correct, annotate, hide, regenerate, or override generated content.
- Views class engagement and learning checkpoints for assigned classes only.

**Student**
- Joins authorized live classrooms or published recorded lectures.
- Watches synchronized lecture media and generated animation.
- Switches supported narration/display languages.
- Interacts with quizzes and checkpoints.
- Sees only their own progress and authorized class resources.
- Cannot view teacher-only review notes, other students' private data, or unpublished content.

Optional future roles (support agent, teaching assistant, auditor, content reviewer) must be implemented through permission policies rather than hardcoded assumptions.

### 2.2 Core application surfaces

1. Public marketing site and pricing pages.
2. Authentication, invitation, password reset, and organization onboarding.
3. Platform Super Admin console.
4. Institution Admin console.
5. Teacher workspace and lecture studio.
6. Student classroom and learning history.
7. Interactive scene canvas and timeline editor.
8. Live session room with synchronized events.
9. Recorded lecture preview, review, approval, and publishing workflow.
10. Usage, credits, invoices, and subscription management.
11. Account, profile, language, accessibility, and notification settings.

### 2.3 Core user journeys

**Institution onboarding**
- Platform admin creates an institution or institution self-signs up through an approved flow.
- Institution admin accepts terms, creates an organization profile, and configures its first course.
- Admin invites teachers and students.
- The system provisions tenant-scoped resources and records the plan and entitlements.

**Course knowledge setup**
- Institution admin or authorized teacher uploads PDFs, PPTX, DOCX, and supported course materials.
- Ingestion validates file type, size, malware status, ownership, and tenant scope.
- Documents are parsed, chunked, embedded, indexed, and made available to authorized courses.
- Each chunk preserves source document, page/slide, heading, table/math context, and version metadata.

**Recorded lecture**
- Teacher uploads a recording and selects a course.
- Backend creates an asynchronous processing job.
- Audio and video streams are processed independently and fused.
- RAG-grounded scenes and narration are generated.
- Teacher reviews flagged and low-confidence output, edits as required, and approves publication.
- Students access only the published lecture.

**Live lecture**
- Teacher creates a live session and starts audio/video ingestion.
- Rolling windows produce partial transcript and visual updates.
- Scene events stream to authorized student clients over WebSockets.
- Teacher controls and corrections are persisted as state-delta events.
- Reconnection restores the latest valid session state and sequence number.

**Billing**
- Usage events are recorded idempotently.
- Credit debits are atomic and traceable to the job, model, and usage source.
- Plan limits and insufficient balance are enforced before eligible processing begins.
- Customer-facing usage pages explain consumption and status.

## 3. Recommended architecture and technology baseline

Use the following as the default greenfield stack unless the repository already has a viable stack or a documented constraint requires a change. Verify current stable versions, compatibility, maintenance status, hardware needs, and licenses before pinning dependencies.

| Layer | Default |
|---|---|
| Backend API | Python, FastAPI, Pydantic |
| ML/DL | PyTorch; selected Hugging Face ecosystem components |
| Model serving | vLLM where compatible; separate inference workers for models it cannot serve |
| ASR | Whisper-family baseline; evaluate Indic/code-mixed alternatives |
| Audio processing | FFmpeg, Silero VAD, optional denoising, pyannote where suitable |
| Computer vision | OpenCV, PyTorch, selected YOLO/segmentation models |
| VLM | Evaluate Qwen-VL family and other suitable open-weight models |
| OCR/math | OCR/layout pipeline; evaluate Nougat, Pix2Tex, and alternatives per input type |
| Embeddings | BGE-M3 or multilingual E5 after benchmark |
| Sparse retrieval | PostgreSQL full text/BM25-compatible service or a dedicated sparse index |
| Vector database | Qdrant initially; PostgreSQL/pgvector may be used where operational simplicity is preferable |
| Main database | PostgreSQL |
| Cache and transient state | Redis |
| Background jobs | Celery initially; use a durable queue design and idempotent workers |
| Frontend | Next.js, React, TypeScript |
| UI styling | Tailwind CSS and accessible component primitives |
| Canvas | Konva.js or another evaluated canvas/SVG solution; React Flow only for graph-editing interactions where appropriate |
| Real-time | FastAPI WebSockets; Redis pub/sub or a durable event broker as scale requires |
| Object storage | S3-compatible storage with tenant-scoped access |
| Authentication | Secure OIDC-compatible approach or a well-maintained auth provider; server-side RBAC |
| Billing | Provider-neutral billing adapter; select a payment provider after launch-country and business requirements are confirmed |
| Deployment | Docker Compose for local development; container orchestration only when justified |
| Observability | Structured logs, metrics, traces, error reporting, and job-level correlation IDs |
| CI/CD | Automated formatting, tests, security scans, build, and controlled deployment |

### 3.1 Architecture shape

Prefer a modular monolith for the initial product, with separately deployable workers and model-serving processes. Do not create dozens of microservices prematurely.

Logical modules:
- `identity`: authentication, sessions, invitations, password recovery.
- `tenancy`: institutions, tenant context, tenant-scoped configuration.
- `authorization`: RBAC/permissions and resource policies.
- `courses`: classes, courses, enrollment, course permissions.
- `knowledge`: document upload, parsing, chunking, indexing, retrieval.
- `lectures`: live and batch lecture lifecycle.
- `media`: upload, storage, media metadata, transcoding.
- `audio_pipeline`: VAD, denoising, diarization, ASR, cleanup, alignment.
- `visual_pipeline`: sampling, change detection, occlusion, OCR/VLM extraction.
- `fusion`: timeline alignment and unified event log.
- `rag`: hybrid retrieval, reranking, citations, faithfulness checks.
- `skills`: pedagogical skill registry and execution.
- `scene_graph`: schema validation, versioning, timeline operations.
- `narration`: TTS, language variants, forced alignment.
- `classroom`: live room state, WebSocket events, student interaction.
- `review`: teacher review, correction, approval, publication.
- `billing`: plans, entitlements, credit ledger, invoices, provider adapter.
- `integrations`: BYOK, external provider adapters, MCP client.
- `admin`: platform and institution admin APIs.
- `audit`: immutable or append-only security and business audit events.
- `analytics`: privacy-aware operational and learning analytics.
- `exports`: asynchronous MP4 and downloadable artifact jobs.
- `observability`: health, metrics, traces, model and queue status.

Keep business rules in domain/service layers. API route handlers should remain thin. ML inference should not run inside request handlers when it can be handled by workers or inference services.

### 3.2 Repository organization

Adapt to an existing repository. For a greenfield monorepo, a sensible starting point is:

```text
.
├── apps/
│   ├── web/                    # Next.js app and role-based interfaces
│   └── api/                    # FastAPI application
├── packages/
│   ├── contracts/              # Shared JSON schemas / generated TS types
│   ├── ui/                     # Shared UI components if needed
│   └── config/                 # Shared configuration
├── services/
│   ├── workers/                # Celery workers
│   ├── inference/              # Model loading and inference adapters
│   └── mcp_gateway/            # Optional MCP client gateway
├── ml/
│   ├── datasets/
│   ├── experiments/
│   ├── training/
│   ├── evaluation/
│   └── model_cards/
├── infra/
│   ├── docker/
│   ├── migrations/
│   ├── monitoring/
│   └── deployment/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   ├── security/
│   └── fixtures/
├── docs/
├── scripts/
├── .claude/
│   └── skills/
├── .env.example
├── docker-compose.yml
├── Makefile
├── PROJECT_STATUS.md
├── IMPLEMENTATION_PLAN.md
├── DECISIONS.md
└── README.md
```

Do not create empty directories as a substitute for implementation. Use package boundaries that fit the actual repository and keep imports acyclic.

## 4. Provider interfaces and configuration

Every external or replaceable AI capability must be behind an interface. The platform's domain services must depend on interfaces, not provider SDKs.

Define versioned interfaces (Python `Protocol` or ABC) for at least:

```python
class ASRProvider(Protocol):
    async def transcribe(self, request: "ASRRequest") -> "ASRResult": ...

class VisualExtractorProvider(Protocol):
    async def extract(self, request: "VisualExtractionRequest") -> "VisualExtractionResult": ...

class EmbeddingProvider(Protocol):
    async def embed(self, request: "EmbeddingRequest") -> "EmbeddingResult": ...

class RerankerProvider(Protocol):
    async def rerank(self, request: "RerankRequest") -> "RerankResult": ...

class SkillOrchestratorProvider(Protocol):
    async def generate(self, request: "SkillRequest") -> "SkillResult": ...

class TTSProvider(Protocol):
    async def synthesize(self, request: "TTSRequest") -> "TTSResult": ...

class AlignmentProvider(Protocol):
    async def align(self, request: "AlignmentRequest") -> "AlignmentResult": ...
```

Requirements:
- Include typed requests/results, model/provider identifiers, model revision, language, timestamps, confidence metadata, and structured errors.
- Define timeouts, retries, circuit breakers, concurrency limits, and cancellation behavior.
- Make retries idempotent or protect against duplicate work.
- Support health checks and provider capability discovery.
- Use configuration to select a provider by environment, tenant entitlement, and feature flag.
- Never silently fall back from a self-hosted model to a paid external provider.
- Log provider metadata and usage, never secret values or raw sensitive payloads.
- Store BYOK secrets encrypted using a managed KMS or Vault-backed envelope encryption approach. Do not implement homemade cryptography.
- Validate tenant authorization before resolving a tenant's provider credentials.
- Keep optional MCP tools disabled until explicitly configured and authorized.

## 5. Dual execution modes

Support two modes with shared domain contracts and processing stages.

### 5.1 Batch recorded-library mode

- Accept resumable uploads with file size, MIME, checksum, duration, codec, and ownership validation.
- Store original media in private object storage.
- Create a durable job and stage records.
- Process complete audio and video with global timeline awareness.
- Allow stage retries without rerunning successful, deterministic stages unnecessarily.
- Track model versions and configuration snapshots for reproducibility.
- Produce a previewable lecture timeline.
- Require teacher approval before publication, unless an institution explicitly configures an audited alternative.
- Support cancellation, retry, failure reason, and cleanup policies.
- Make output versioned. Reprocessing must not silently overwrite an approved version.

### 5.2 Live streaming mode

- Accept authenticated live media chunks or an authorized media ingest source.
- Use rolling audio windows (initial target 10–20 seconds, tunable) and sampled visual frames.
- Emit partial and final transcript events with timestamps and revision IDs.
- Emit scene graph deltas with monotonically increasing sequence numbers.
- Target sub-five-second rolling latency as an evaluation goal, not a guarantee. Measure p50, p95, and p99 on declared hardware and network conditions.
- Maintain bounded queues and backpressure. Drop or coalesce redundant intermediate visual updates rather than allowing unbounded memory growth.
- Reconnect clients using a session ID and last acknowledged sequence number.
- Persist final events; ephemeral partial events may be retained under a documented policy.
- Keep instructor controls authoritative and auditable.
- Support graceful degradation: if VLM, TTS, or RAG is unavailable, the live classroom should still show transcript/status and not crash.

## 6. Stream A — Audio processing and dataset engineering

### 6.1 Input conditioning

- Use FFmpeg or a verified media library to decode supported inputs.
- Normalize analysis audio to 16 kHz mono PCM where required by the selected model.
- Preserve original media and metadata.
- Detect clipping, silence, sample-rate errors, channel imbalance, and corrupt segments.
- Use VAD to identify speech regions; VAD is not a denoiser.
- Evaluate noise reduction separately (for example, RNNoise or a suitable learned denoiser) and measure whether it improves recognition without damaging speech.
- Keep transformations reproducible and record configuration.

### 6.2 Voice activity and diarization

- Evaluate Silero VAD or equivalent on real lecture audio.
- Evaluate pyannote or alternative diarization only after verifying model access, license, deployment constraints, and speaker-count behavior.
- Detect instructor speech where possible, but do not assume the instructor is always the loudest or only speaker.
- Store speaker labels as anonymous session-local IDs unless identity mapping is necessary and authorized.
- Provide teacher correction for speaker attribution.
- Do not infer or expose student identity from voice.

### 6.3 Multilingual and code-mixed ASR

- Establish a baseline using an appropriate Whisper-family model and compare available Indic/code-mixed ASR candidates.
- Verify exact model names, licenses, supported languages, inference requirements, and current availability before downloading or coding against them.
- Build a representative evaluation corpus with consent and lawful access.
- Include Gujarati, Hindi, Hinglish, English technical terminology, accents, classroom noise, different microphones, and subject diversity.
- Preserve raw ASR output alongside cleaned output.
- Generate segment-level and word-level timestamps where supported. If alignment is a separate stage, record that clearly.
- Do not claim CTC word alignment is inherently supplied by Whisper. Select and validate an alignment method such as WhisperX-compatible alignment or a suitable multilingual forced aligner.
- Store confidence only when the model or calibration method actually provides a meaningful confidence estimate. Do not fabricate confidence scores.

### 6.4 Learned transcript cleanup and term repair

- Build a learned token/span classifier for disfluencies and cleanup when sufficient labeled data exists.
- Preserve the raw transcript and record every normalization as a reversible transformation.
- Do not delete meaningful repetitions, negations, mathematical symbols, code-switching, or teacher emphasis.
- Technical term repair must use context, phonetic similarity, multilingual embeddings, and institution/course retrieval.
- Candidate corrections must include original token span, proposed canonical term, evidence, score, model version, and source references.
- If confidence is low or multiple candidates are plausible, abstain and flag for teacher review.
- Soundex/Double Metaphone may be weak for Indic phonology. Treat phonetic encoders as evaluated candidate features, not a guaranteed solution. Build or adapt phoneme-aware representations using real language data.
- Never use a static dictionary as the only correction mechanism. A curated institutional glossary may be used as source data for retrieval, not as a brittle global replacement table.

### 6.5 Topic segmentation

- Use multilingual contextual embeddings and sequence segmentation.
- Evaluate sliding-window similarity, change-point detection, and learned boundary classifiers.
- Combine textual signals with pauses, slide changes, board changes, and lecture structure.
- Output topic IDs, boundaries, labels, evidence, and confidence.
- Avoid assuming every topic boundary aligns with a fixed time interval.

### 6.6 Audio output contract

Use a versioned Pydantic schema similar to:

```json
{
  "schema_version": "1.0",
  "segment_id": "seg_0001",
  "t_start_ms": 12000,
  "t_end_ms": 18400,
  "speaker_id": "speaker_01",
  "raw_text": "raw model transcript",
  "cleaned_text": "normalized transcript",
  "language_spans": [
    {"start_char": 0, "end_char": 12, "language": "gu"}
  ],
  "word_timings": [
    {"word": "example", "start_ms": 12000, "end_ms": 12400}
  ],
  "repairs": [],
  "asr_provider": "local-whisper",
  "model_revision": "pinned-revision",
  "confidence": null,
  "review_status": "UNREVIEWED"
}
```

This is illustrative. Implement strict validation, timestamp constraints, and schema evolution.

## 7. Stream B — Video and visual processing

### 7.1 Media sampling and structural delta gate

- Use FFmpeg/OpenCV to sample at a configurable initial rate (for example, 1–2 FPS) and adapt based on scene activity.
- Detect slide transitions and meaningful board changes using perceptual hashes, SSIM, image embeddings, or learned change detection.
- Compare relevant regions of interest (ROI), not just the whole frame.
- Detect camera movement, exposure shifts, zoom, and compression artifacts so they do not create false board changes.
- Maintain a configurable threshold per capture profile; do not hardcode one global threshold.
- Keep enough metadata to reproduce why a frame was retained or discarded.

### 7.2 Occlusion and activity handling

- Evaluate person/hand/object detection and segmentation models for teacher/board occlusion.
- A generic pretrained YOLO model may not reliably detect chalk writing, board visibility, or arm occlusion. Create an annotated evaluation set and fine-tune only if justified.
- Detect board region and estimate visibility/occlusion score.
- Use a settling window (initial example 1.5 seconds, configurable) to avoid extracting partially written or blocked states.
- Do not pause all visual processing solely because a person is present; use board ROI visibility and task-specific criteria.
- Retain selected frames and rejection metadata for quality audits.

### 7.3 Structured visual extraction

- Route frame types to suitable extractors: slide OCR, handwritten board OCR, equations, diagrams, tables, charts, and general scene description.
- Evaluate local VLMs such as suitable Qwen-VL-family or InternVL variants only after verifying model revision, license, VRAM, throughput, and supported image resolution.
- Evaluate Nougat for document-like scientific pages and Pix2Tex for formula recognition where appropriate; do not assume either solves all classroom handwriting.
- Preserve spatial bounding boxes, reading order, source frame, timestamp, and confidence/evidence.
- Represent equations as LaTeX plus a rendered preview and parse/verification status where possible.
- Represent diagrams as typed nodes and edges with coordinates/relations.
- Never silently convert uncertain OCR into authoritative content.

### 7.4 Visual state graph and deltas

Support event types such as:
- `SLIDE_TRANSITION`
- `ELEMENT_ADDED`
- `ELEMENT_MODIFIED`
- `ELEMENT_HIGHLIGHTED`
- `ELEMENT_ERASED`
- `REGION_OCCLUDED`
- `REGION_VISIBLE`
- `VISUAL_STATE_UNCERTAIN`

Use stable element IDs within a lecture version. Graph diffing should compare semantic identity, content, spatial location, and relationships. Record provenance and confidence. A full state snapshot should be periodically stored so clients can recover after missed deltas.

## 8. Multimodal temporal fusion and Unified Event Log

### 8.1 Fusion responsibilities

- Align audio segments, word timings, visual keyframes, visual deltas, slide transitions, and topic boundaries.
- Resolve references such as "this formula" or "the diagram on the left" using time proximity, discourse context, spatial references, and visual entities.
- Treat coreference resolution as uncertain. Include confidence and candidate references when needed.
- Preserve original timestamps and any alignment offsets.
- Do not force a match when evidence is insufficient.
- Support late-arriving visual/audio events and event revisions.
- Keep event ingestion idempotent using stable source IDs and deduplication keys.

### 8.2 Unified Event Log contract

Implement a strict, versioned schema. Example:

```json
{
  "schema_version": "1.0",
  "tenant_id": "tenant_uuid",
  "lecture_id": "lecture_uuid",
  "ingestion_mode": "batch",
  "event_id": "event_uuid",
  "sequence": 42,
  "t_start_ms": 240000,
  "t_end_ms": 258500,
  "topic_cluster_id": "topic_03",
  "audio_stream": {
    "segment_id": "segment_uuid",
    "raw_asr_text": "raw transcript",
    "cleaned_text": "clean transcript",
    "detected_languages": ["gu", "en"],
    "repaired_terms": [],
    "speaker_id": "speaker_01",
    "confidence": null
  },
  "visual_stream": {
    "keyframe_id": "keyframe_uuid",
    "delta_type": "ELEMENT_ADDED",
    "elements": [],
    "occlusion_cleared": true
  },
  "fusion": {
    "references": [],
    "confidence": null,
    "method_version": "fusion-v1"
  },
  "created_at": "ISO-8601 timestamp"
}
```

Use UUIDs or another collision-resistant identifier in production. Validate `t_start_ms <= t_end_ms`, tenant/lecture consistency, sequence uniqueness, and schema version. Do not trust a client-supplied tenant ID; derive tenant scope from authenticated server context.

## 9. Institutional knowledge ingestion and tenant-isolated RAG

### 9.1 Document ingestion

Support a controlled initial set of PDF, PPTX, and DOCX, expanding only after tests. For every document:
- Validate file signature, extension, MIME, size, page/slide count, and malware scan status.
- Store original file privately and record checksum, uploader, tenant, course, permissions, version, and retention policy.
- Extract layout-aware content, headings, paragraphs, tables, formulas, captions, and page/slide references.
- Chunk according to semantic and structural boundaries. Do not flatten tables or math into meaningless text.
- Record source provenance on every chunk.
- Detect duplicates by content hash and define version behavior.
- Make ingestion retryable and idempotent.

### 9.2 Retrieval

- Use multilingual dense embeddings and sparse lexical retrieval.
- Evaluate BGE-M3 and multilingual E5 against the target languages and course material.
- Combine retrieval using Reciprocal Rank Fusion or a measured alternative.
- Add cross-encoder reranking when latency and hardware permit.
- Filter by tenant, institution, course, document ACL, and publication state before ranking.
- Return citations with document ID, version, page/slide, chunk ID, and text span.
- Measure recall@k, MRR/nDCG, answer faithfulness, and citation correctness.
- Cache only with tenant and permission context included in the cache key.

### 9.3 Strict tenant isolation

Enforce tenant isolation at multiple layers:

**Application**
- Tenant context is derived from authenticated identity and validated membership.
- Never trust `tenant_id` in request bodies, query strings, WebSocket messages, or file metadata.
- Every repository/service method that accesses tenant-owned data must require a validated tenant context.
- Cross-tenant access tests are mandatory.

**PostgreSQL**
- Use Row-Level Security for tenant-owned tables.
- Set tenant context transaction-locally, for example with PostgreSQL `set_config('app.current_tenant_id', tenant_id, true)`.
- Example policy expression may use `tenant_id = current_setting('app.current_tenant_id', true)::uuid`, with safe handling when the setting is absent.
- Application DB roles must not own protected tables or have `BYPASSRLS`.
- Test connection pooling and transaction context reset to prevent tenant context leakage.
- Use explicit tenant filters in application queries as defense in depth.

**Vector store**
- Use per-tenant collections or enforce tenant filters/partitions on every query.
- Prevent clients from choosing arbitrary collection names or tenant filters.
- Add adversarial cross-tenant retrieval tests.

**Object storage**
- Use private buckets/containers and short-lived signed URLs.
- Enforce tenant-scoped object paths and authorization before issuing access.
- Do not rely on path prefixes alone as the security boundary.
- Use KMS-managed encryption and least-privilege IAM.

**Redis/cache**
- Include tenant, user/permission scope, model/config version, and relevant content hash in keys.
- Do not cache permission-sensitive results globally.
- Set TTLs and invalidation rules.

**Logs and analytics**
- Avoid raw student PII, raw secrets, and unnecessary transcript content in logs.
- Apply access control and retention rules to traces and debugging artifacts.

### 9.4 Faithfulness and abstention

- Use an NLI model or a suitable verifier as one signal, not as an infallible truth detector.
- Evaluate verifier calibration on the actual domain and languages.
- A threshold such as 0.78 is a starting hypothesis only; determine it on a labeled validation set.
- Require citations for factual pedagogical claims where source material is expected.
- Flag unsupported claims, low-confidence formulas, missing evidence, and contradictory sources.
- On failure, fall back to cleaned transcript/visual source with a visible teacher-review status.
- Distinguish `VERIFIED`, `FLAGGED_FOR_TEACHER_REVIEW`, `UNVERIFIED`, and `REJECTED`.
- Store verifier version, evidence, scores, and decision reason.
- Never label output `VERIFIED` merely because JSON is valid.

## 10. Pedagogical skill engine and scene-graph generation

### 10.1 Skill registry

Implement a registry of versioned pedagogical skills. Initial examples:
- `ConceptExplainer`
- `DerivationStepByStep`
- `ProcessCycle`
- `EquationWalkthrough`
- `DiagramExplanation`
- `TimelineExplanation`
- `InteractiveCheckpoint`
- `WorkedExample`
- `SummaryAndRevision`

Skills are declarative, configurable, and validated. Do not create a single hardcoded subject-specific prompt. Each skill defines:
- Purpose and input requirements.
- Required evidence and citation policy.
- Output schema.
- Pedagogical constraints.
- Accessibility and language requirements.
- Validation rules.
- Failure/abstention behavior.
- Version and evaluation fixtures.

### 10.2 Constrained generation

- Use Pydantic schemas and JSON Schema contracts.
- Use constrained decoding where supported (for example, vLLM structured output or an evaluated alternative).
- Validate output server-side even if the model claims schema-constrained output.
- Reject unknown primitive types, invalid IDs, missing references, out-of-range timing, unsafe HTML/script content, and unapproved asset URLs.
- Keep model output declarative. Never execute arbitrary code or HTML generated by a model.
- Use deterministic validators for graph integrity, math syntax, timing, and citation existence.
- Use a sandboxed math tool such as SymPy through a controlled adapter when symbolic verification is required.
- Keep generation prompts, model revision, skill version, retrieved evidence IDs, and validation outcomes for reproducibility.

### 10.3 Scene-graph contract

Implement a versioned schema similar to:

```json
{
  "schema_version": "1.0",
  "scene_id": "scene_uuid",
  "lecture_id": "lecture_uuid",
  "skill_id": "concept_explainer_v1",
  "skill_version": "1.0.0",
  "t_start_ms": 240000,
  "t_end_ms": 265000,
  "sequence": 7,
  "verification_status": "VERIFIED",
  "rag_citations": ["document_chunk_uuid"],
  "layout_intent": "process_cycle",
  "visual_primitives": [
    {
      "id": "node_1",
      "type": "concept_node",
      "label_i18n": {
        "en": "Input Force",
        "gu": "ઇનપુટ બળ",
        "hi": "इनपुट बल"
      },
      "geometry": {"x": 0.2, "y": 0.3, "width": 0.2, "height": 0.1},
      "reveal_at_ms": 241000,
      "source_refs": []
    }
  ],
  "narration_tracks": {
    "en": {
      "text": "Narration text.",
      "asset_id": null,
      "word_timings": []
    }
  },
  "interactive_checkpoint": null,
  "provenance": {
    "model_provider": "local",
    "model_revision": "pinned-revision",
    "prompt_version": "prompt-v1"
  }
}
```

This is a starting contract, not permission to hardcode one layout. Support multiple primitive types, responsive layout constraints, themes, accessibility labels, and safe asset references. Keep the canvas geometry declarative and responsive. Store normalized coordinates or semantic layout constraints rather than fixed pixel grids.

### 10.4 Scene graph validation

Validate:
- Schema and version.
- Unique IDs and valid edge references.
- Primitive allowlist.
- Timing within lecture duration.
- No overlapping or contradictory state transitions unless explicitly supported.
- Valid internationalization keys and safe fallback language.
- Citation IDs exist and are accessible to the tenant/course.
- Interactive checkpoint answer and scoring rules are server-validated.
- No unsafe URL, script, HTML injection, or arbitrary code.
- Geometry is within allowed normalized bounds and adapts to viewport.
- Verification status is evidence-derived and not model self-declared.

## 11. Multilingual narration and alignment

- Define a TTS provider interface and benchmark local candidates such as IndicParler-TTS, XTTS, Piper, or newer suitable models after verifying license, voice rights, language support, and hardware requirements.
- Keep voice identity and voice cloning disabled unless the organization has explicit consent and a lawful basis.
- Generate per-language narration assets from normalized text.
- Use a forced aligner to produce word/phoneme timing where supported.
- Validate audio duration, clipping, silence, language correctness, and alignment drift.
- Cache audio using content-addressed keys that include normalized text, language, model revision, voice, speed, and synthesis settings.
- Switching language should preserve scene geometry and timeline state; fetch only the requested language assets and alignment metadata.
- If TTS fails, show text captions and do not block the classroom.
- Provide teacher review for pronunciation of technical terms and regional-language output.

## 12. Live delivery, classroom state, and interactive frontend

### 12.1 WebSocket protocol

Define an authenticated, versioned protocol. Example envelope:

```json
{
  "protocol_version": "1.0",
  "session_id": "session_uuid",
  "sequence": 101,
  "event_id": "event_uuid",
  "event_type": "scene.delta",
  "server_time": "ISO-8601 timestamp",
  "payload": {}
}
```

At minimum support:
- `session.started`
- `transcript.partial`
- `transcript.final`
- `visual.delta`
- `scene.created`
- `scene.updated`
- `scene.flagged`
- `narration.ready`
- `checkpoint.created`
- `instructor.control`
- `session.paused`
- `session.resumed`
- `session.ended`
- `error`
- `heartbeat`
- `state.snapshot`

Requirements:
- Authenticate WebSocket handshake.
- Authorize user for the exact tenant, course, lecture, and session.
- Validate every incoming message.
- Enforce message size and rate limits.
- Use sequence numbers, acknowledgments, replay windows, and reconnect snapshots.
- Do not trust client timestamps or tenant IDs.
- Prevent students from sending instructor-only control events.
- Handle disconnects, stale sessions, backpressure, and duplicate messages.
- Persist instructor overrides and publish them as authoritative state deltas.

### 12.2 Interactive classroom UI

Build a polished, responsive application with:
- Main lecture video/audio area.
- Interactive scene canvas.
- Timeline and current topic.
- Captions/transcript.
- Language selector.
- Narration controls.
- Quiz/checkpoint interaction.
- Connection and processing status.
- Accessible keyboard and screen-reader behavior.
- Teacher control panel in authorized sessions.

For teachers, add:
- Lecture creation and upload.
- Processing progress.
- Transcript editor.
- Scene timeline editor.
- Flagged-content review queue.
- Annotation tools.
- Preview and approval.
- Publish/unpublish controls.
- Course and class management.

For students, add:
- Class join/access flow.
- Published lecture library.
- Synchronized playback.
- Language selection.
- Checkpoint answers and feedback.
- Personal progress.

Do not expose admin functionality through hidden frontend buttons alone. Every privileged action must be enforced by the backend.

### 12.3 Instructor overrides

Represent edits as append-only or versioned state deltas:
- Pause/resume.
- Replace transcript span.
- Correct technical term.
- Move/resize/annotate a primitive.
- Hide/show scene element.
- Regenerate a scene with updated instructions.
- Approve/reject a scene.
- Override narration text.

Store actor, role, timestamp, prior state/version, new state, reason, and lecture/scene identifiers. Support undo through compensating events or version restoration, not destructive history deletion.

## 13. SaaS administration, RBAC, and institutional management

### 13.1 Authorization model

Implement role-based permissions with resource-level checks. Example permission namespaces:
- `platform.tenants.read`
- `platform.tenants.manage`
- `platform.plans.manage`
- `platform.models.manage`
- `platform.audit.read`
- `institution.users.manage`
- `institution.courses.manage`
- `institution.billing.read`
- `course.lectures.create`
- `lecture.process`
- `lecture.review`
- `lecture.publish`
- `classroom.join`
- `classroom.control`
- `student.progress.read_self`

Use deny-by-default. Check authorization in service boundaries, not only route middleware. Add tests for role escalation, IDOR, cross-tenant access, and WebSocket authorization.

### 13.2 Super Admin dashboard

Build real pages and APIs for:
- Platform overview.
- Tenant/institution management.
- User and role support tools.
- Plans, feature flags, entitlements, and pricing configuration.
- Credit rules and usage reports.
- Job queues and processing health.
- Model/provider registry and health.
- BYOK policy controls (never reveal stored secret values).
- Subscription and invoice summaries.
- Audit log search.
- System configuration and maintenance notices.

Super Admin actions that access tenant content must require a reason, be narrowly scoped, time-limited where possible, and create an audit event. Prefer metadata diagnostics over content access.

### 13.3 Institution Admin dashboard

Build:
- Institution overview.
- Departments, classes, courses, terms.
- Teacher/student management and invitations.
- Enrollment and access control.
- Course material management.
- Lecture library and processing status.
- Usage and credit balance.
- Plan and invoice view.
- BYOK configuration if entitled.
- Institution settings and audit log.

### 13.4 Admin safety

- Require MFA for privileged accounts where supported.
- Apply session expiry, refresh token rotation, CSRF protection where relevant, and secure cookies.
- Log privileged operations.
- Prevent self-escalation and unauthorized role assignment.
- Require confirmation for suspension, deletion, credential rotation, and destructive actions.
- Use soft deletion/retention workflows for business records where legally appropriate.
- Never build a hidden master password, shared admin bypass, or unaudited impersonation feature.

## 14. Monetization, plans, Lecture Credits, and billing

### 14.1 Business model

Build billing as provider-neutral domain logic. Do not assume a particular payment processor until the company confirms operating country, legal entity, tax obligations, supported payment methods, and settlement needs.

Support configurable:
- Free trial or evaluation plan.
- Individual/educator plan if offered.
- Institution plans.
- Enterprise plan.
- Monthly and annual billing.
- Seat limits.
- Lecture duration limits.
- Storage limits.
- Model feature entitlements.
- BYOK entitlement.
- Live processing entitlement.
- Export entitlement.
- Support/SLA tier.

Prices, taxes, plan names, and limits must be configuration/data, not hardcoded UI strings.

### 14.2 Lecture Credit metering

Track actual measurable usage dimensions, such as:
- ASR audio seconds.
- VLM processed frames/images and resolution tier.
- Embedding tokens/items.
- RAG queries and reranker calls.
- LLM input/output tokens.
- TTS characters/audio seconds.
- Storage bytes and retention.
- Export compute time.
- Optional external provider charges.

A configurable formula can convert usage to Lecture Credits:

`credits = Σ(weight_for_meter × measured_quantity)`

The weights and rounding rules must be versioned and visible to admins. Store raw usage and calculated credit amount separately so billing can be audited and recalculated under a controlled policy.

### 14.3 Ledger rules

- Use an immutable append-only ledger for credit transactions.
- Use atomic database transactions for balance checks and debits.
- Use idempotency keys for job usage and payment webhooks.
- Support reservation/hold and settlement/release for long-running jobs.
- Prevent negative balances unless the plan explicitly allows overage.
- Handle refunds/adjustments through compensating ledger entries, never by editing historical entries.
- Store source job, tenant, meter, quantity, rate version, credit delta, actor/system identity, and timestamp.
- Reconcile ledger totals with subscription/payment records.
- Expose a clear usage breakdown to customers.

### 14.4 Payments and subscriptions

- Implement a payment-provider adapter after selecting the provider.
- Verify webhook signatures and idempotency.
- Do not trust frontend payment success callbacks.
- Store provider customer/subscription/invoice IDs without storing payment card data.
- Handle pending, active, past_due, canceled, trialing, and incomplete states.
- Define grace periods, service suspension, data retention, and reactivation behavior.
- Build invoice/receipt views and exportable billing history.
- Add test-mode workflows before any live transactions.

### 14.5 BYOK vault

- Encrypt credentials using a managed KMS/Vault envelope-encryption design.
- Keep encryption keys outside the application database.
- Store ciphertext, key reference, provider, tenant, key metadata, creation/rotation/revocation timestamps, and status.
- Never return plaintext secrets after initial submission.
- Redact secrets from logs, traces, exceptions, admin UI, and analytics.
- Restrict decrypt permission to the smallest service identity and only at call time.
- Support rotation and revocation.
- Add security tests for tenant credential isolation.
- Clearly distinguish customer provider charges from platform compute/credit charges.

## 15. Database domain model

Design normalized relational tables with UUID primary keys, timestamps, indexes, foreign keys, uniqueness constraints, and tenant ownership where applicable. Use migrations and never rely on manual production schema edits.

Minimum domains/tables (names may adapt):
- `tenants`
- `users`
- `user_tenant_memberships`
- `roles`
- `permissions`
- `role_permissions`
- `invitations`
- `departments`
- `classes`
- `courses`
- `course_enrollments`
- `syllabus_documents`
- `document_versions`
- `document_chunks`
- `lectures`
- `lecture_assets`
- `lecture_processing_runs`
- `pipeline_stage_runs`
- `audio_segments`
- `visual_keyframes`
- `visual_elements`
- `unified_event_logs`
- `topic_clusters`
- `skill_templates`
- `scene_graphs`
- `scene_graph_versions`
- `narration_assets`
- `whiteboard_annotations`
- `teacher_reviews`
- `live_sessions`
- `classroom_events`
- `interactive_checkpoints`
- `checkpoint_attempts`
- `plans`
- `plan_entitlements`
- `subscriptions`
- `invoices`
- `usage_events`
- `credit_accounts`
- `credit_ledger`
- `payment_webhook_events`
- `byok_credentials`
- `provider_configurations`
- `model_registry`
- `audit_logs`
- `export_jobs`
- `notifications`

Define ownership and lifecycle clearly:
- Tenant-owned rows carry tenant scope and are protected by RLS.
- Global catalog tables (e.g. public plan definitions) are read-only to tenant roles.
- Audit and credit ledgers are append-only to normal application roles.
- Large event payloads may live in object storage or partitioned tables, but their metadata and access policies remain tenant-scoped.
- Use JSONB only for versioned flexible payloads, not as an excuse to avoid relational constraints.
- Add retention, archival, and deletion workflows appropriate to legal and contractual requirements.

## 16. API design

Use versioned REST APIs for normal CRUD/workflows and WebSockets for live event delivery. Publish OpenAPI and generate shared frontend types where practical.

API groups should include:
- `/api/v1/auth/*`
- `/api/v1/me`
- `/api/v1/platform/tenants/*`
- `/api/v1/platform/plans/*`
- `/api/v1/platform/models/*`
- `/api/v1/institution/*`
- `/api/v1/users/*`
- `/api/v1/courses/*`
- `/api/v1/knowledge/documents/*`
- `/api/v1/lectures/*`
- `/api/v1/lectures/{lecture_id}/processing/*`
- `/api/v1/lectures/{lecture_id}/review/*`
- `/api/v1/lectures/{lecture_id}/publish`
- `/api/v1/classrooms/*`
- `/api/v1/billing/*`
- `/api/v1/usage/*`
- `/api/v1/integrations/*`
- `/api/v1/exports/*`
- `/api/v1/audit/*`

For each endpoint:
- Define request/response Pydantic schemas.
- Define authentication and permission requirements.
- Define tenant scope and resource ownership checks.
- Define pagination, filtering, sorting, and error codes.
- Define idempotency for create/process/payment operations.
- Define rate limits and upload constraints.
- Avoid returning internal stack traces or secrets.
- Use consistent error envelopes and request correlation IDs.

## 17. Background jobs, caching, exports, and storage

### 17.1 Job system

- Use Celery or an evaluated durable job system for long-running work.
- Model processing as explicit stage dependencies and job states.
- Ensure tasks are idempotent, retryable, observable, and cancellable.
- Use dead-letter/error handling and bounded retry policies.
- Avoid duplicate billing on task retry.
- Separate CPU-heavy preprocessing, GPU inference, and I/O-heavy jobs into appropriate queues.
- Enforce per-tenant concurrency and resource quotas.
- Store job progress and stage-level metrics.

### 17.2 Content-addressed cache

Use SHA-256 or another cryptographic content hash for deterministic artifact identity. Cache layers may include:
1. Audio/video preprocessing artifacts.
2. RAG retrieval results.
3. Scene graph outputs.
4. Narration audio and alignment.
5. Rendered exports.

Cache keys must include all relevant inputs: tenant/security scope where data is private, source content hash, model revision, pipeline config, prompt/skill version, language, and permissions. Avoid cross-tenant cache leakage. Define TTL, invalidation, storage quotas, and encryption.

### 17.3 MP4 export

- Treat export as an asynchronous job.
- Render from validated scene graphs and approved media assets.
- Use headless browser, Remotion, Manim, or FFmpeg only where appropriate and tested.
- Never execute model-generated arbitrary code in the export worker.
- Sandbox render processes with CPU, memory, filesystem, network, and time limits.
- Track progress, failure, output checksum, duration, and storage usage.
- Support retry and expiring download URLs.

## 18. Security, privacy, and compliance baseline

Security is a release requirement, not a later polish task.

Implement:
- Secure authentication, password hashing via a reputable library, MFA for privileged roles where supported, session management, and account recovery.
- RBAC plus resource-level authorization.
- Tenant isolation in API, database, vector store, object store, cache, WebSockets, jobs, and logs.
- SQL injection, XSS, CSRF, SSRF, path traversal, insecure direct object reference, and upload abuse defenses.
- File signature and content validation; malware scanning for uploaded files.
- Rate limiting and abuse controls.
- Secure CORS and security headers.
- Secrets management and rotation.
- Encryption in transit and at rest.
- Audit logs for admin, billing, credential, permission, and content publication actions.
- Dependency and container vulnerability scanning.
- Backups, restore drills, disaster recovery, and incident response runbooks.
- Data retention and deletion policies.
- Privacy notices and consent/authorization for classroom recordings.
- Data minimization for minors and student information.
- No biometric identification or voice identity inference unless explicitly authorized, legally reviewed, and genuinely necessary.
- No training on customer recordings by default. Any opt-in training use must be explicit, revocable, scoped, and documented.
- Separate development, staging, and production environments.
- Never commit `.env`, API keys, model credentials, private recordings, or customer datasets.

Before launch, create a threat model and security checklist. Do not claim compliance with GDPR, India's DPDP Act, FERPA, or other frameworks without legal review and evidence. Build controls that support compliance; do not make unsupported compliance claims.

## 19. MLOps, datasets, training, and evaluation

### 19.1 Dataset governance

For each dataset:
- Record source, consent/legal basis, license, owner, languages, subjects, capture conditions, collection date, and permitted use.
- Keep train/validation/test splits disjoint by lecture, instructor, institution, or capture session to prevent leakage.
- Remove or protect personal information.
- Store annotation guidelines and label versions.
- Track dataset hashes and versions.
- Keep raw, normalized, and annotated artifacts separate.
- Do not use private customer content for model training unless explicitly permitted.

### 19.2 Training strategy

Do not fine-tune every model by default. First benchmark pretrained candidates. Fine-tune only when:
- A measured quality gap exists.
- Sufficient licensed, representative data exists.
- Evaluation can isolate the improvement.
- Hardware and operating cost are understood.
- The team can maintain the resulting model.

Use LoRA/QLoRA or other parameter-efficient methods where suitable. Track training config, base model revision, adapter revision, data version, seed, hardware, metrics, and artifacts. Keep a rollback path to the baseline model.

### 19.3 Evaluation targets

The initial targets below are product goals to validate, not guaranteed outcomes:

| Component | Metric | Initial target / gate |
|---|---|---|
| Code-mixed ASR | WER/CER by language and domain | Aim for under 12% WER on a representative labeled test set; report per-language results |
| Term repair | Precision, recall, F1; harmful correction rate | Aim for >92% F1; harmful corrections must be separately measured |
| VAD/diarization | Speech recall, DER, instructor attribution accuracy | Set baselines on labeled classroom samples |
| Visual gating | Useful-frame recall, redundant-frame reduction, occlusion false acceptance | Aim for >95% precision only if recall remains acceptable |
| Visual extraction | Element/equation/diagram precision and recall | Aim for >90% structural F1 on labeled task-specific sets |
| RAG | Recall@k, MRR/nDCG, citation accuracy, faithfulness | Aim for >95% verified-or-flagged only after human-reviewed evaluation |
| Scene graph | Schema pass rate, graph integrity, teacher edit rate | 100% schema validation; measure semantic correctness separately |
| TTS | Language quality, pronunciation error, intelligibility, alignment drift | Establish per-language human-reviewed baselines |
| Live pipeline | p50/p95/p99 end-to-end latency, dropped events, recovery | Aim for <5 seconds on a defined test rig and load profile |
| Multi-tenant security | Cross-tenant leakage tests | Zero unauthorized access in automated and manual security tests |

Never report a single aggregate metric that hides poor performance in one language or subject. Report confidence intervals and sample sizes where appropriate.

### 19.4 Evaluation harness

Create reproducible evaluation scripts and reports for:
- ASR WER/CER by language and code-switch type.
- Term correction quality and harmful correction rate.
- Diarization error and speaker attribution.
- Frame selection precision/recall and compute savings.
- OCR/math extraction quality.
- Fusion/coreference accuracy.
- RAG retrieval and citation correctness.
- NLI/verifier calibration.
- Scene graph schema and semantic validity.
- TTS intelligibility and alignment.
- End-to-end latency and throughput.
- Tenant isolation and authorization tests.

Use the 3–5 initial lecture samples as a smoke-test seed only; they are not enough to claim generalization. Expand the dataset before production claims.

## 20. Testing and definition of done

### 20.1 Required test levels

**Unit tests**
- Domain services, schemas, permission policies, metering calculations, state transitions, provider adapters, cache keys, validators.

**Integration tests**
- PostgreSQL and RLS, Redis, object storage, vector retrieval, job workers, WebSockets, model adapter contracts, payment webhook verification.

**End-to-end tests**
- Institution onboarding.
- Admin invites teacher.
- Teacher creates course and uploads material.
- Teacher uploads a lecture.
- Processing completes.
- Teacher reviews and approves.
- Student opens published lecture and interacts with a checkpoint.
- Admin views usage and billing state.

**Security tests**
- Cross-tenant resource access.
- Role escalation.
- IDOR.
- WebSocket event authorization.
- BYOK secret leakage.
- Malicious uploads.
- SSRF and unsafe URL handling.
- Cache key collision across tenants.
- RLS behavior under connection pooling.
- Payment webhook replay.

**ML tests**
- Small deterministic fixtures in CI.
- Larger benchmark suites in scheduled or GPU-enabled jobs.
- Model adapter contract tests that do not require downloading large weights.
- Explicit integration tests for real model inference in an appropriate environment.

### 20.2 Definition of done for a feature

A feature is complete only when:
- Acceptance criteria are met.
- API and UI behavior are implemented, if applicable.
- Authorization and tenant scope are enforced.
- Input validation and failure handling exist.
- Tests cover success and failure paths.
- Observability is present.
- Documentation and environment variables are updated.
- No secret or customer data is committed.
- The app builds and relevant tests pass.
- Any limitation is documented honestly.

A page that only looks correct is not complete. A model wrapper that returns fixture data is not complete. A billing screen without server-verified billing state is not complete.

## 21. Twelve-week execution roadmap

The roadmap is a sequencing guide. Actual duration depends on team size, compute, dataset access, and integration complexity. Do not sacrifice security or test quality to force a calendar milestone.

### Phase 0 — Repository, product, and infrastructure baseline

- Inspect repo and hardware.
- Confirm target deployment environment and initial launch constraints.
- Create project status, decisions, and implementation tracking.
- Define domain boundaries and API conventions.
- Establish Docker-based local development.
- Establish PostgreSQL migrations, Redis, object storage emulator, and CI.
- Implement health checks, structured logging, and configuration validation.
- Create a minimal authenticated shell and role-aware route structure.
- Write architecture decision records for major choices.

**Exit gate:** Fresh developer can run the application locally from documented steps; CI runs; migrations work; authentication skeleton and tenant context tests exist.

### Phase 1 — Data contracts and dual-stream prototype (Weeks 1–3)

- Acquire and validate the initial consented lecture samples.
- Establish ASR baseline and dataset annotation protocol.
- Implement audio decode, VAD, baseline ASR, transcript schema, and timestamp handling.
- Implement video sampling, SSIM/pHash gating, and visual candidate metadata.
- Build a first visual extraction adapter with a small labeled evaluation set.
- Finalize Unified Event Log schema and versioning.
- Create a batch processing job with stage status and retry behavior.

**Exit gate:** A test lecture produces persisted audio and visual events with traceable timestamps, reproducible configuration, and evaluation output.

### Phase 2 — Cleaning, visual extraction, and institutional RAG (Weeks 4–6)

- Implement learned cleanup only when training data is available; otherwise provide a clearly labeled baseline.
- Implement RAG-grounded term candidate retrieval and teacher correction workflow.
- Build layout-aware course document ingestion.
- Implement tenant-filtered hybrid retrieval and citations.
- Add visual state extraction, graph deltas, and uncertainty metadata.
- Implement tenant RLS and cross-tenant tests before customer data is used.
- Implement verifier/abstention workflow and teacher review queue.

**Exit gate:** A tenant can ingest course materials, process a lecture, retrieve only authorized content, and review uncertain transcript/visual/RAG output.

### Phase 3 — Skill engine, scene graph, classroom, and live streaming (Weeks 7–9)

- Implement versioned pedagogical skill registry.
- Implement constrained scene graph generation and deterministic validators.
- Implement narration provider interface and first local TTS candidate.
- Build teacher lecture studio and preview/approval workflow.
- Build student classroom playback and canvas.
- Implement WebSocket event protocol, sequencing, reconnect, and snapshots.
- Implement live instructor controls and audit trail.
- Measure latency on declared hardware and optimize bottlenecks.

**Exit gate:** A teacher can preview and publish a recorded lecture; an authorized student can play it with synchronized scenes. A live test session can stream events and recover after disconnect.

### Phase 4 — SaaS administration, monetization, integrations, and hardening (Weeks 10–12)

- Complete platform Super Admin and Institution Admin dashboards.
- Implement plans, entitlements, usage metering, credit ledger, and billing adapter.
- Implement BYOK vault with managed encryption.
- Implement provider interfaces for all replaceable stages.
- Add optional MCP gateway with explicit tool allowlists and authorization.
- Implement export jobs and secure downloads.
- Complete security review, backups, observability, load tests, and pilot runbooks.
- Conduct institution pilot with consented data and support process.

**Exit gate:** A pilot institution can onboard users, process lectures, administer its tenant, see usage, and use the product under enforced permissions. No production launch until critical security and data-loss risks are resolved.

## 22. Immediate first sprint

Start with the following order; do not begin by downloading every large model.

1. Inspect the repository and environment.
2. Determine whether the project is greenfield or existing.
3. Write a short architecture decision record for the chosen stack and module boundaries.
4. Create the local development environment and CI.
5. Implement authentication foundation, tenant context, and permission checks.
6. Implement PostgreSQL schema/migrations for tenants, users, memberships, courses, lectures, and audit logs.
7. Implement secure media upload metadata and object storage abstraction.
8. Implement batch job lifecycle and stage tracking.
9. Define Pydantic schemas for audio segment, visual delta, Unified Event Log, and Scene Graph.
10. Implement a small baseline pipeline using tiny/test fixtures first.
11. Add tests and a reproducible benchmark command.
12. Only then run a real sample lecture through the baseline pipeline.

## 23. Project memory and progress files

Maintain these repository files throughout development:

### `PROJECT_STATUS.md`
Include:
- Current phase and date.
- What is implemented and verified.
- What is partially implemented.
- What is not started.
- Current blockers and required user actions.
- Last successful test/build commands and outcomes.
- Next three concrete tasks.

### `IMPLEMENTATION_PLAN.md`
Maintain the dependency-ordered task list with:
- ID.
- Module.
- Task.
- Priority.
- Dependencies.
- Acceptance criteria.
- Status (`NOT_STARTED`, `IN_PROGRESS`, `BLOCKED`, `DONE`).
- Evidence (test, commit, benchmark, or route).

### `DECISIONS.md`
Record important architecture decisions:
- Context/problem.
- Options considered.
- Decision.
- Tradeoffs.
- Date.
- Revisit trigger.

### `CHANGELOG.md`
Record user-visible and infrastructure changes with dates.

### `MODEL_REGISTRY.md` or model registry table
Track:
- Model name and exact revision.
- Provider/runtime.
- License and usage constraints.
- Language/task capability.
- VRAM/RAM and throughput observations.
- Dataset/evaluation results.
- Deployment status.
- Rollback candidate.

Do not mark a task `DONE` without evidence.

## 24. Operational commands and developer experience

Provide a consistent command interface through Makefile, task runner, or documented scripts. Adapt commands to the actual repository.

Suggested commands:
- `make setup`
- `make dev`
- `make test`
- `make lint`
- `make typecheck`
- `make migrate`
- `make seed`
- `make worker`
- `make web`
- `make api`
- `make eval-smoke`
- `make security-check`
- `make docker-up`
- `make docker-down`

Commands must actually work. If a command is not implemented, do not document it as available.

Provide:
- `.env.example` with names and safe placeholder values only.
- Local setup and troubleshooting guide.
- Model download instructions with exact model revisions and license notes.
- Optional GPU setup guide.
- Test fixture instructions.
- Database migration and backup/restore instructions.
- Staging and production deployment runbooks.

## 25. External APIs, MCP, and integrations

External APIs are optional extensions. Build adapters only when there is a concrete use case and credentials/permissions are available.

### 25.1 Optional API providers

Potential adapters include cloud ASR, VLM, embedding, reranking, LLM, and TTS providers. Verify current provider API documentation, model names, pricing, data retention, regional availability, and contractual terms before implementation.

Rules:
- No provider-specific assumptions in core domain logic.
- No silent fallback to paid providers.
- Tenant and platform policy determine allowed providers.
- BYOK credentials are resolved server-side only.
- Meter external usage accurately.
- Expose provider status and errors without leaking secrets or private payloads.
- Include a local-only mode that works without external API keys for supported features.

### 25.2 Optional MCP

MCP is an integration mechanism, not a substitute for core product logic. Use it only for explicit tools such as:
- Math verification via a constrained SymPy tool.
- Authorized LMS roster/course lookup.
- Approved institution knowledge sources.
- Sandboxed code execution for narrowly defined educational tasks.

Requirements:
- Maintain an allowlist of MCP servers and tools.
- Authenticate and authorize every call.
- Validate tool inputs and outputs with schemas.
- Apply timeouts, resource limits, audit logs, and rate limits.
- Treat all tool output as untrusted data.
- Never allow arbitrary MCP tools to access unrestricted databases, secrets, filesystems, or production shells.
- Keep the core app usable if MCP is disabled.

## 26. Performance and reliability requirements

Measure before optimizing. Establish baseline throughput and resource use for:
- Upload throughput and media decode.
- ASR real-time factor.
- VAD/diarization throughput.
- Frame sampling and VLM extraction.
- Embedding and retrieval latency.
- Scene generation latency.
- TTS generation and alignment.
- WebSocket fanout and reconnect.
- Export render time.
- Queue wait time and GPU utilization.

Use:
- Bounded concurrency.
- Backpressure.
- Model batching where safe.
- GPU memory monitoring.
- Worker isolation.
- Timeouts and cancellation.
- Circuit breakers for optional providers.
- Graceful degradation.
- Autoscaling only after workload measurements.
- Per-tenant quotas to prevent noisy-neighbor behavior.

Do not promise a fixed maximum number of concurrent classrooms until load tests on target hardware establish it.

## 27. Product quality and user experience

The application must feel like a coherent SaaS product, not a collection of disconnected admin templates.

Design requirements:
- Consistent design tokens, typography, spacing, color, and navigation.
- Responsive desktop-first classroom/studio layouts with usable tablet/mobile behavior.
- Clear role-specific navigation.
- Strong empty states that explain the next action.
- Real progress indicators for uploads and processing.
- Distinct statuses for queued, processing, review required, failed, approved, published, and archived.
- Clear error recovery actions.
- Accessible contrast, focus states, keyboard navigation, and captions.
- Internationalization architecture from the start.
- English baseline UI, with a design that can support Gujarati and Hindi UI translations.
- No fake charts or fabricated usage metrics in production. Seed data must be labeled as demo data.

## 28. Release and production-readiness gates

Do not declare production-ready until all relevant gates pass:

**Product**
- Core teacher and student journeys work end-to-end.
- Teacher approval gate works.
- Admin actions are enforced server-side.
- Billing and usage views reconcile with backend records.

**Data and AI**
- Model revisions and licenses are recorded.
- Benchmark data is representative enough for the claims made.
- Uncertain output is flagged.
- Citations and source provenance are traceable.
- Model failures degrade gracefully.

**Security**
- Tenant isolation tests pass across all data stores and channels.
- Privileged actions are audited.
- No secrets in repository or logs.
- Upload, auth, session, and WebSocket protections are tested.
- Backup restoration has been tested.

**Reliability**
- Queue retry and dead-letter behavior are tested.
- WebSocket reconnect and snapshot recovery are tested.
- Monitoring and alerting exist.
- Incident and rollback runbooks exist.
- Load tests support the published capacity claims.

**Operations**
- Staging deployment is reproducible.
- Migrations and rollback strategy are documented.
- Environment variables and secrets are managed.
- Support and data deletion processes are documented.
- Cost model is understood for model serving, storage, bandwidth, and third-party providers.

## 29. How to respond after each engineering session

At the end of a meaningful implementation session, provide a concise report:

1. **Completed:** Specific files/modules and behavior implemented.
2. **Verification:** Exact commands run and pass/fail results.
3. **Evidence:** Routes, tests, screenshots, benchmark files, or migration IDs where relevant.
4. **Limitations:** Anything mocked, partial, untested, or dependent on unavailable hardware/credentials.
5. **Risks/blockers:** Only genuine blockers, with the exact required action.
6. **Next:** The next dependency-ready task.

Never use vague claims such as "backend completed" or "AI integrated" when only scaffolding exists. Distinguish:
- scaffolded,
- implemented,
- unit-tested,
- integration-tested,
- benchmarked,
- pilot-validated,
- production-ready.

## 30. First instruction to execute

When this skill is invoked without a more specific task, do this:

> Inspect the current repository and execution environment without overwriting existing work. Determine whether the project is greenfield or already in progress. Identify the current architecture, languages, dependency managers, test commands, available compute, and existing implementation. Create or update `PROJECT_STATUS.md`, `IMPLEMENTATION_PLAN.md`, `DECISIONS.md`, and `CHANGELOG.md`. Then propose a dependency-ordered first sprint and immediately implement the highest-priority safe foundation tasks. Keep the application runnable, run tests after each coherent change, and continue autonomously until blocked by a genuine approval boundary or missing external input.

The product is not complete when this document has been read. It is complete only when the implemented system satisfies the acceptance criteria, security requirements, and release gates above.
