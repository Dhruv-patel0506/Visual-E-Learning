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
from . import metering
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
    screen_summary: str = ""
    spent: list[Usage] = field(default_factory=list)


def _system_blocks(course: Course | None) -> list[dict]:
    """Stable prefix -> cached. Block 1 never changes; block 2 changes only when the teacher edits the course."""
    blocks = [{"type": "text", "text": TUTOR_RULES}]
    if course:
        blocks.append({"type": "text", "text": (
            f"Learning phase: {course.learning_phase}. {PHASE_STYLE.get(course.learning_phase, '')}\n"
            f"Course: {course.title} ({course.subject_domain})\n"
            f"Teacher ingredients: {course.ingredients}\nSyllabus: {course.syllabus}")})
    blocks[-1]["cache_control"] = {"type": "ephemeral"}
    return blocks


async def _replay(emit: Emit, entry: VisualCache, *, reason: str, similarity: float | None = None) -> None:
    await emit({"type": "cache_hit", "reason": reason, "visual_id": str(entry.id), "similarity": similarity,
                "concept_title": entry.concept_title, "visual_type": entry.visual_type})
    for i, step in enumerate(entry.timeline_json["steps"]):
        await emit({"type": "step", "step": step})
        if i < len(entry.audio_urls) and entry.audio_urls[i]:
            await emit({"type": "audio", "index": step["index"], "url": entry.audio_urls[i]})


async def explain(db: AsyncSession, router: Router, ctx: Context, question: str, emit: Emit) -> dict:
    """Runs the full pipeline. Returns {cache_hit, visual_id, cost_usd, unpriced}."""
    await router.refresh(db)
    q_vecs, emb_usage = await router.embed([question])
    q_emb = q_vecs[0]
    ctx.spent.append(emb_usage)

    hit = await lib.lookup_visual(db, ctx.institute_id, q_emb)
    if hit:
        await _replay(emit, hit.entry, reason="similar_question", similarity=round(hit.similarity, 4))
        await _remember(db, ctx, hit.entry, q_emb)
        cost = _flush_usage(db, ctx, cache_hit=True)
        await db.commit()
        return {"cache_hit": True, "visual_id": str(hit.entry.id), **cost}

    await metering.ensure_budget(db, ctx.institute_id)
    course_id = ctx.course.id if ctx.course else None
    passages = await lib.hybrid_search(db, institute_id=ctx.institute_id, query=question, embedding=q_emb,
                                       course_id=course_id)
    memories = (await lib.recall(db, institute_id=ctx.institute_id, user_id=ctx.user_id, embedding=q_emb)
                if ctx.user_id else [])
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
                                               system=_system_blocks(ctx.course), max_tokens=4000)
    ctx.spent.append(plan_usage)
    await emit({"type": "plan", "concept_title": plan.concept_title, "steps": len(plan.steps),
                "socratic_question": plan.socratic_question})

    recalled = {str(m.visual_cache_id) for m in memories}
    if plan.recalls_visual_id and plan.recalls_visual_id in recalled:
        entry = await db.get(VisualCache, uuid.UUID(plan.recalls_visual_id))
        if entry and entry.institute_id == ctx.institute_id:
            await emit({"type": "recall", "message": plan.steps[0].narration})
            await _replay(emit, entry, reason="memory_recall")
            cost = _flush_usage(db, ctx, cache_hit=True)
            await db.commit()
            return {"cache_hit": True, "visual_id": str(entry.id), **cost}

    timeline, audio_urls = await _render(router, ctx, plan, emit)
    narration = f"{timeline.concept_title}\n" + "\n".join(s.narration for s in timeline.steps)
    (n_emb,), n_usage = await router.embed([narration])
    ctx.spent.append(n_usage)
    entry = await lib.store_visual(
        db, institute_id=ctx.institute_id, prompt_text=question, embedding=q_emb,
        timeline=timeline.model_dump(mode="json"), audio_urls=audio_urls, narration_embedding=n_emb,
        models_used={u.task: u.model for u in ctx.spent}, course_id=course_id)
    await _remember(db, ctx, entry, q_emb)
    cost = _flush_usage(db, ctx, cache_hit=False)
    await db.commit()
    await emit({"type": "saved", "visual_id": str(entry.id)})
    return {"cache_hit": False, "visual_id": str(entry.id), **cost}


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
            ctx.spent.append(usage)
        await emit({"type": "audio", "index": step.index, "url": url})
        return url

    async def publish(step: TimelineStep) -> None:
        await emit({"type": "step", "step": step.model_dump(mode="json")})
        if router.enabled("tts"):
            voice_tasks[step.index] = asyncio.create_task(voice(step))

    plan_json = plan.model_dump_json()
    timeline: VisualTimeline | None = None
    if router.enabled("visual"):
        sent = 0
        async for item in router.stream_structured(
                "visual", VisualTimeline, [{"role": "user", "content": f"Tutor plan:\n{plan_json}"}],
                system=[{"type": "text", "text": VISUAL_RULES}]):
            if isinstance(item, Usage):
                ctx.spent.append(item)
                continue
            steps = item.steps or []
            while sent < len(steps) - 1:  # a step is complete once the next one has started
                try:
                    await publish(TimelineStep.model_validate(steps[sent].model_dump()))
                except ValidationError as e:
                    log.warning("Dropping malformed step %s: %s", sent, e)
                sent += 1
            timeline = item
        timeline = VisualTimeline.model_validate(timeline.model_dump()) if timeline else None
        if timeline:
            for step in timeline.steps[sent:]:
                await publish(step)
    if timeline is None:  # visuals switched off or failed: narrated captions only
        timeline = VisualTimeline(concept_title=plan.concept_title, subject_domain=plan.subject_domain,
                                  visual_type="2D_CANVAS",
                                  steps=[TimelineStep(index=i, narration=s.narration) for i, s in enumerate(plan.steps)])
        for step in timeline.steps:
            await publish(step)
    urls = [await voice_tasks[s.index] if s.index in voice_tasks else "" for s in timeline.steps]
    return timeline, urls


async def _remember(db: AsyncSession, ctx: Context, entry: VisualCache, q_emb: list[float]) -> None:
    if ctx.user_id:
        await lib.remember(db, institute_id=ctx.institute_id, user_id=ctx.user_id, concept=entry.concept_title,
                           visual_cache_id=entry.id, embedding=q_emb,
                           course_id=ctx.course.id if ctx.course else None)


def _flush_usage(db: AsyncSession, ctx: Context, *, cache_hit: bool) -> dict:
    """Records usage and returns {cost_usd, unpriced} for this answer (unpriced = some model had no known price)."""
    cost = {"cost_usd": round(sum(u.cost_usd or 0 for u in ctx.spent), 6),
            "unpriced": any(u.cost_usd is None for u in ctx.spent)}
    for u in ctx.spent:
        metering.record(db, institute_id=ctx.institute_id, user_id=ctx.user_id, usage=u)
    # one "answer" row per explanation: the admin hit rate = cache_hit answers / all answers
    metering.record(db, institute_id=ctx.institute_id, user_id=ctx.user_id, usage=None, cache_hit=cache_hit,
                    task="answer", model="cache" if cache_hit else "generated")
    ctx.spent.clear()
    return cost
