# Architecture decisions

## D1 — Declarative LessonSpec plus a vetted renderer (no model-written HTML)
**Context:** Lessons must look as good as the reference tutorial, and they must look consistent from one lesson to the next.
**Options:** (a) the LLM writes the whole HTML; (b) the LLM picks declarative blocks and a fixed runtime renders them.
**Decision:** (b). **Tradeoffs:** new kinds of visual need a new block in the runtime, but output is safe, consistent, cheap to re-theme and testable. **Revisit:** if teachers need fully bespoke simulations, add a sandboxed and reviewed "custom" block.

## D2 — Modular monolith, a DB-backed job queue and SQLite by default
**Context:** The initial host is a single Hostinger VPS, and throughput is bounded by LLM latency, not CPU.
**Decision:** a FastAPI app plus N worker processes claiming runs atomically from the DB. There is no Redis or Celery yet. SQLAlchemy keeps PostgreSQL a config change away.
**Revisit:** more than about 4 concurrent workers, or the move to PostgreSQL. At that point add Postgres row-level security and consider a broker.

## D3 — Claude for clean, translate, understand, research and compose; offline baseline otherwise
**Context:** The owner chose an LLM-first approach with option (b) translation to English. Strong Gujarati/Hindi/Hinglish handling plus web research is needed now; training custom models comes later.
**Decision:** a `ClaudeProvider` behind the `LLMProvider` interface, using `claude-opus-5-5`, adaptive thinking, `effort=high`, structured outputs, web search and server-side refusal fallbacks (`fallbacks: "default"`). There is never a silent fallback to a different provider. Without a key, the labelled offline baseline runs instead.
**Revisit:** cost per lecture once it has been measured. Options then are cheaper models for clean/translate and the Batches API for bulk backfills.

## D4 — Research sources are only kept if web search actually returned them
Prevents made-up citations. `intelligence.research` filters URLs against the search results.

## D5 — Vendored front-end libraries (Plotly 2.35.2, math.js 13.2.0, KaTeX 0.16.11)
Lessons work offline and on static hosts, and no third-party CDN is involved at view time. Math expressions are evaluated with math.js `compile`, after a symbol allow-list check on both the server and the client.
