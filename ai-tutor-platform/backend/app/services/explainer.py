"""The explanation pipeline shared by the live tutor (WebSocket) and the course builder.

cache lookup -> (hit: replay, $0) | (miss: RAG + memory -> Claude plan -> streamed visual timeline -> per-step TTS
in parallel -> persist to cache + RAG + memory). Events are pushed to `emit` as soon as they are ready so the
overlay starts drawing and speaking while later steps are still being generated.
"""
from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field

from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Course, VisualCache
from ..schemas import TimelineStep, TutorPlan, VisualTimeline
from . import cache_librarian as lib
from . import metering, topics
from .model_router import ModelError, Router, TaskDisabled, Usage
from .voice_tts import narrate

log = logging.getLogger(__name__)
Emit = Callable[[dict], Awaitable[None]]

PHASE_STYLE = {
    "FOUNDATION": "Build intuition first: concrete analogy, then the precise idea. Short steps, no jargon without "
                  "defining it. Check understanding with one simple question.",
    "GUIDED_PRACTICE": "Coach, don't lecture: show the method on a small worked example, then hand the next step to "
                       "the learner. Point out the common mistake.",
    "MARKET_CAPSTONE": "Treat the learner as a junior professional: connect to real production workflows, trade-offs, "
                       "tools used in industry today, and what a reviewer/interviewer would expect.",
}

TUTOR_RULES = """You are a live visual tutor whose explanation is drawn and spoken on the learner's screen.
Plan 2-7 steps. Each step: one or two spoken sentences (natural speech, no markdown, no lists) and a concrete
visual_intent saying exactly what to draw (arrows, boxes, equations, flow nodes) or build in 3D (objects,
positions, motion). Prefer 3D only when space/structure/motion matters (molecules, mechanics, architecture,
geometry); otherwise 2D. Ground facts in the provided course passages when relevant; never invent citations.
If a previously shown visual answers the question, set recalls_visual_id to its id and keep the plan short.
End with exactly one Socratic question."""

VISUAL_RULES = """You turn a tutor plan into a declarative visual timeline for a transparent screen overlay.
Keep every step's narration EXACTLY as given. Coordinates are integers 0-1000 (x right, y down) on a 16:9 board;
keep content inside 80-920 and avoid overlapping shapes. Use at_ms to reveal actions in the order they are spoken
(about 150 words per minute). latex_equation uses KaTeX syntax without $ delimiters. flowchart_node ids must be
unique; connects_to references existing ids. For 3D: units are metres around the origin, at most 40 primitives,
emissive 0.5-2 for highlighted parts, animations reveal structure step by step. Visual quality: clean, realistic,
consistent colours, labelled parts; never cartoonish."""


@dataclass
class Context:
    institute_id: uuid.UUID
    user_id: uuid.UUID | None
    course: Course | None = None
    phase: str = ""                    # defaults to the course's phase; the course builder sets it per module
    screen_summary: str = ""           # set => answer depends on this learner's screen: never cached or replayed
    gated: bool = False                # students: only unlocked topics of `course`
    spent: list[Usage] = field(default_factory=list)
    q_emb: list[float] | None = None   # set by check_question
    allowed: tuple[str, ...] = ()      # open topic titles once a gated question has passed

    @property
    def learning_phase(self) -> str:
        return self.phase or (self.course.learning_phase if self.course else "")

    async def charge(self, *usages: Usage) -> None:
        """Bill immediately (own transaction) so cancelling or failing later can't lose the cost."""
        self.spent.extend(usages)
        await metering.record_now(self.institute_id, self.user_id, *usages)


def _system_blocks(ctx: Context, allowed: tuple[str, ...] = ()) -> list[dict]:
    """Stable prefix -> cached. Block 1 never changes; block 2 changes only when the teacher edits the course."""
    blocks = [{"type": "text", "text": TUTOR_RULES}]
    course = ctx.course
    if course:
        phase = ctx.learning_phase
        blocks.append({"type": "text", "text": (
            f"Learning phase: {phase}. {PHASE_STYLE.get(phase, '')}\n"
            f"Course: {course.title} ({course.subject_domain})\n"
            f"Teacher ingredients: {course.ingredients}\nSyllabus: {course.syllabus}")})
    blocks[-1]["cache_control"] = {"type": "ephemeral"}
    if allowed:  # after the cached prefix: changes when the teacher opens topics
        blocks.append({"type": "text", "text": (
            "The learner may only be taught these topics (their teacher has opened them): " + "; ".join(allowed)
            + ". Stay inside them; if the question needs a later topic, say it comes later and teach what is open.")})
    return blocks


async def _replay(emit: Emit, entry: VisualCache, *, reason: str, similarity: float | None = None) -> None:
    await emit({"type": "cache_hit", "reason": reason, "visual_id": str(entry.id), "similarity": similarity,
                "concept_title": entry.concept_title, "visual_type": entry.visual_type})
    for i, step in enumerate(entry.timeline_json["steps"]):
        await emit({"type": "step", "step": step})
        if i < len(entry.audio_urls) and entry.audio_urls[i]:
            await emit({"type": "audio", "index": step["index"], "url": entry.audio_urls[i]})


async def check_question(db: AsyncSession, router: Router, ctx: Context, question: str, emit: Emit) -> dict | None:
    """Embeds the question (once) and, for students, checks it against the open topics before any paid call.
    Returns the final result when the question is refused, else None."""
    if ctx.q_emb is None:
        await router.refresh(db)
        await db.commit()  # release the pooled connection during the model call
        q_vecs, emb_usage = await router.embed([question])
        ctx.q_emb = q_vecs[0]
        await ctx.charge(emb_usage)
    if ctx.gated and not ctx.allowed:
        if not ctx.course:
            raise ValueError("gated context needs a course")
        gate = await topics.check(db, ctx.course.id, ctx.q_emb)
        if not gate.allowed:
            await emit({"type": "off_topic", "message": gate.message, "open_topics": list(gate.unlocked)})
            await db.commit()
            return {"cache_hit": False, "visual_id": None, "off_topic": True, **_summary(ctx)}
        ctx.allowed = gate.unlocked
    return None


async def explain(db: AsyncSession, router: Router, ctx: Context, question: str, emit: Emit) -> dict:
    """Runs the full pipeline. Returns {cache_hit, visual_id, cost_usd, unpriced} or {off_topic: True, ...}.
    The session is committed before every slow model call, so an answer never holds a pooled connection while
    waiting for a model (and billing, which uses its own short session, always finds one free)."""
    refused = await check_question(db, router, ctx, question, emit)
    if refused:
        return refused
    q_emb, allowed = ctx.q_emb, ctx.allowed
    course_id = ctx.course.id if ctx.course else None

    cacheable = not ctx.screen_summary
    if cacheable:
        hit = await lib.lookup_visual(db, ctx.institute_id, q_emb, course_id=course_id, phase=ctx.learning_phase)
        if hit:
            await _replay(emit, hit.entry, reason="similar_question", similarity=round(hit.similarity, 4))
            await _remember(db, ctx, hit.entry, q_emb)
            return await _finish(db, ctx, hit.entry, cache_hit=True)

    await metering.ensure_budget(db, ctx.institute_id)
    passages = await lib.hybrid_search(db, institute_id=ctx.institute_id, query=question, embedding=q_emb,
                                       course_id=course_id)
    memories = (await lib.recall(db, institute_id=ctx.institute_id, user_id=ctx.user_id, embedding=q_emb)
                if ctx.user_id and cacheable else [])
    await db.commit()  # release the connection before the model calls
    await emit({"type": "status", "stage": "planning", "passages": len(passages), "memories": len(memories)})

    user_msg = f"Learner's question: {question}\n"
    if ctx.screen_summary:
        user_msg += f"\nWhat is on their screen: {ctx.screen_summary}\n"
    if passages:
        user_msg += "\nCourse passages:\n" + "\n".join(f"- [{p.source_type}] {p.text[:700]}" for p in passages)
    if memories:
        user_msg += "\nVisuals this learner has already seen (id: concept, last seen):\n" + "\n".join(
            f"- {m.visual_cache_id}: {m.concept} ({m.last_seen:%d %b})" for m in memories)
    plan, plan_usage = await router.structured("tutor", TutorPlan, [{"role": "user", "content": user_msg}],
                                               system=_system_blocks(ctx, allowed), max_tokens=4000)
    await ctx.charge(plan_usage)
    await emit({"type": "plan", "concept_title": plan.concept_title, "steps": len(plan.steps),
                "socratic_question": plan.socratic_question})

    recalled = {str(m.visual_cache_id) for m in memories}
    if plan.recalls_visual_id and plan.recalls_visual_id in recalled:
        entry = await db.get(VisualCache, uuid.UUID(plan.recalls_visual_id))
        if entry and entry.institute_id == ctx.institute_id:
            await emit({"type": "recall", "message": plan.steps[0].narration})
            await _replay(emit, entry, reason="memory_recall")
            return await _finish(db, ctx, entry, cache_hit=True)

    timeline, audio_urls = await _render(router, ctx, plan, emit)
    if not cacheable:  # about this learner's screen: show it, don't store it for others
        return await _finish(db, ctx, None, cache_hit=False)
    narration = f"{timeline.concept_title}\n" + "\n".join(s.narration for s in timeline.steps)
    (n_emb,), n_usage = await router.embed([narration])
    await ctx.charge(n_usage)
    entry = await lib.store_visual(
        db, institute_id=ctx.institute_id, prompt_text=question, embedding=q_emb,
        timeline=timeline.model_dump(mode="json"), audio_urls=audio_urls, narration_embedding=n_emb,
        models_used={u.task: u.model for u in ctx.spent}, course_id=course_id, learning_phase=ctx.learning_phase)
    await _remember(db, ctx, entry, q_emb)
    result = await _finish(db, ctx, entry, cache_hit=False)
    await emit({"type": "saved", "visual_id": str(entry.id)})
    return result


async def _render(router: Router, ctx: Context, plan: TutorPlan, emit: Emit) -> tuple[VisualTimeline, list[str]]:
    """Streams steps as soon as each is complete; narrates each step concurrently."""
    voice_tasks: dict[int, asyncio.Task] = {}

    async def voice(step: TimelineStep) -> str:
        try:
            url, usage = await narrate(router, step.narration)
        except (ModelError, TaskDisabled) as e:
            log.warning("TTS skipped: %s", e)
            return ""
        except Exception as e:  # noqa: BLE001 - narration is optional; captions still show
            log.warning("TTS failed: %s", e)
            return ""
        if usage:
            await ctx.charge(usage)
        await emit({"type": "audio", "index": step.index, "url": url})
        return url

    published: set[int] = set()
    dropped: set[int] = set()

    async def publish(step: TimelineStep) -> None:
        published.add(step.index)
        await emit({"type": "step", "step": step.model_dump(mode="json")})
        if router.enabled("tts"):
            voice_tasks[step.index] = asyncio.create_task(voice(step))

    plan_json = plan.model_dump_json()
    timeline: VisualTimeline | None = None
    if router.enabled("visual"):
        sent = 0
        async for item in router.stream_structured(
                "visual", VisualTimeline, [{"role": "user", "content": f"Tutor plan:\n{plan_json}"}],
                system=[{"type": "text", "text": VISUAL_RULES}], on_abort=ctx.charge):
            if isinstance(item, Usage):
                await ctx.charge(item)
                continue
            steps = item.steps or []
            while sent < len(steps) - 1:  # a step is complete once the next one has started
                try:
                    await publish(TimelineStep.model_validate(steps[sent].model_dump()))
                except ValidationError as e:
                    log.warning("Dropping malformed step %s: %s", sent, e)
                    dropped.add(sent)
                sent += 1
            timeline = item
        timeline = _valid_steps(timeline, sent, dropped) if timeline else None
        if timeline:
            for step in timeline.steps:
                if step.index not in published:
                    await publish(step)
    if timeline is None:  # visuals switched off or failed: narrated captions only
        timeline = VisualTimeline(concept_title=plan.concept_title, subject_domain=plan.subject_domain,
                                  visual_type="2D_CANVAS",
                                  steps=[TimelineStep(index=i, narration=s.narration) for i, s in enumerate(plan.steps)])
        for step in timeline.steps:
            await publish(step)
    urls = [await voice_tasks[s.index] if s.index in voice_tasks else "" for s in timeline.steps]
    return timeline, urls


def _valid_steps(timeline: VisualTimeline, streamed: int, dropped: set[int]) -> VisualTimeline | None:
    """Keeps the steps that validate (the same ones already shown); None if nothing usable is left."""
    good = []
    for i, step in enumerate(timeline.steps):
        if i in dropped:
            continue
        try:
            good.append(TimelineStep.model_validate(step.model_dump()))
        except ValidationError as e:
            log.warning("Dropping malformed step %s: %s", i, e)
    if not good:
        return None
    return VisualTimeline(concept_title=timeline.concept_title or "Explanation", subject_domain=timeline.subject_domain or "",
                          visual_type=timeline.visual_type or "2D_CANVAS", steps=good)


async def _remember(db: AsyncSession, ctx: Context, entry: VisualCache, q_emb: list[float]) -> None:
    if ctx.user_id:
        await lib.remember(db, institute_id=ctx.institute_id, user_id=ctx.user_id, concept=entry.concept_title,
                           visual_cache_id=entry.id, embedding=q_emb,
                           course_id=ctx.course.id if ctx.course else None)


def _summary(ctx: Context) -> dict:
    """{cost_usd, unpriced} for this answer (unpriced = some model had no known price)."""
    return {"cost_usd": round(sum(u.cost_usd or 0 for u in ctx.spent), 6),
            "unpriced": any(u.cost_usd is None for u in ctx.spent)}


async def _finish(db: AsyncSession, ctx: Context, entry: VisualCache | None, *, cache_hit: bool) -> dict:
    metering.record_answer(db, institute_id=ctx.institute_id, user_id=ctx.user_id, cache_hit=cache_hit)
    await db.commit()
    out = {"cache_hit": cache_hit, "visual_id": str(entry.id) if entry else None, **_summary(ctx)}
    ctx.spent.clear()
    return out
