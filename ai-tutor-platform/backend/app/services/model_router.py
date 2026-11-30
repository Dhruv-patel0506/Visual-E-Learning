"""Cost-optimised multi-model router.

- One model per task (config.DEFAULT_MODELS, overridable at runtime via the admin ModelSetting table).
- "anthropic/*" models are called through the official Anthropic SDK: stable system blocks (syllabus, teacher
  ingredients, learning phase) carry cache_control so repeated tutor turns read them from the prompt cache.
- Every other provider goes through LiteLLM; JSON outputs are validated by instructor against schemas.py.
- Every call returns a Usage record; cost comes from LiteLLM's price table or TUTOR_PRICE_OVERRIDES and is None
  (unpriced) when neither knows the model — never guessed.
"""
from __future__ import annotations

import asyncio
import base64
import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, TypeVar

import instructor
import litellm
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import ModelSetting

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)
litellm.drop_params = True  # tolerate provider-specific params (e.g. caching hints) where unsupported


class ModelError(RuntimeError):
    pass


class TaskDisabled(ModelError):
    pass


@dataclass
class Usage:
    task: str
    model: str
    input_tokens: int = 0
    cached_input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float | None = 0.0
    estimated: bool = False

    def price(self) -> "Usage":
        self.cost_usd = price_of(self.model, self.input_tokens, self.cached_input_tokens, self.output_tokens)
        return self


def price_of(model: str, inp: int, cached: int, out: int) -> float | None:
    s = get_settings()
    p = s.price_overrides.get(model)
    if p and "per_call" in p:  # audio models priced per request
        return p["per_call"]
    if p:
        return ((inp - cached) * p.get("input", 0) + cached * p.get("cached_input", p.get("input", 0) * 0.1)
                + out * p.get("output", 0)) / 1_000_000
    try:
        info = litellm.get_model_info(model)
    except Exception:  # noqa: BLE001 - unknown model: unpriced
        return None
    ip, op = info.get("input_cost_per_token"), info.get("output_cost_per_token")
    if ip is None or op is None:
        return None
    cp = info.get("cache_read_input_token_cost") or ip
    return (inp - cached) * ip + cached * cp + out * op


@dataclass
class Router:
    """Resolves models per task and performs calls. One instance per process."""

    overrides: dict[str, tuple[str, bool]] = field(default_factory=dict)
    _loaded_at: float = 0.0

    async def refresh(self, db: AsyncSession, max_age_s: float = 30) -> None:
        if time.monotonic() - self._loaded_at < max_age_s:
            return
        rows = (await db.execute(select(ModelSetting))).scalars().all()
        self.overrides = {r.task: (r.model, r.enabled) for r in rows}
        self._loaded_at = time.monotonic()

    def model_for(self, task: str) -> str:
        model, enabled = self.overrides.get(task, (get_settings().models[task], True))
        if not enabled:
            raise TaskDisabled(f"The '{task}' model is switched off by the administrator")
        return model

    def enabled(self, task: str) -> bool:
        return self.overrides.get(task, ("", True))[1]

    # ------------------------------------------------------------------ structured output
    async def structured(self, task: str, schema: type[T], messages: list[dict], *, system: list[dict] | None = None,
                         max_tokens: int = 8000) -> tuple[T, Usage]:
        model = self.model_for(task)
        if model.startswith("anthropic/"):
            return await self._anthropic_structured(task, model, schema, messages, system or [], max_tokens)
        msgs = ([{"role": "system", "content": "\n\n".join(b["text"] for b in system)}] if system else []) + messages
        client = instructor.from_litellm(litellm.acompletion)
        obj, completion = await client.create_with_completion(
            model=model, response_model=schema, messages=msgs, max_tokens=max_tokens, max_retries=2)
        u = getattr(completion, "usage", None)
        cached = getattr(getattr(u, "prompt_tokens_details", None), "cached_tokens", 0) or 0
        usage = Usage(task, model, getattr(u, "prompt_tokens", 0) or 0, cached, getattr(u, "completion_tokens", 0) or 0)
        return obj, usage.price()

    async def stream_structured(self, task: str, schema: type[T], messages: list[dict], *,
                                system: list[dict] | None = None, max_tokens: int = 12000,
                                on_abort: Callable[[Usage], Awaitable[None]] | None = None) -> AsyncIterator[T | Usage]:
        """Yields progressively more complete partial objects, then a final Usage (estimated from token counts:
        streaming responses do not report exact usage through instructor)."""
        model = self.model_for(task)
        if model.startswith("anthropic/"):
            obj, usage = await self._anthropic_structured(task, model, schema, messages, system or [], max_tokens)
            yield obj
            yield usage
            return
        msgs = ([{"role": "system", "content": "\n\n".join(b["text"] for b in system)}] if system else []) + messages
        client = instructor.from_litellm(litellm.acompletion)
        last: T | None = None
        try:
            async for partial in client.create_partial(model=model, response_model=schema, messages=msgs,
                                                       max_tokens=max_tokens, max_retries=1):
                last = partial
                yield partial
        except BaseException:  # cancelled or failed half-way: the provider still bills what it generated
            if on_abort:
                await asyncio.shield(on_abort(estimate_stream_usage(task, model, msgs, last)))
            raise
        yield estimate_stream_usage(task, model, msgs, last)

    async def _anthropic_structured(self, task: str, model: str, schema: type[T], messages: list[dict],
                                    system: list[dict], max_tokens: int) -> tuple[T, Usage]:
        import anthropic

        client = anthropic.AsyncAnthropic(max_retries=2)
        resp = await client.messages.parse(
            model=model.removeprefix("anthropic/"), max_tokens=max_tokens, system=system, messages=messages,
            output_format=schema, output_config={"effort": get_settings().tutor_effort})
        if resp.stop_reason == "refusal":
            raise ModelError("The tutor model declined this request")
        if resp.stop_reason == "max_tokens":
            raise ModelError("The tutor answer was cut off; try a narrower question")
        u = resp.usage
        cached = (u.cache_read_input_tokens or 0)
        total_in = u.input_tokens + cached + (u.cache_creation_input_tokens or 0)
        usage = Usage(task, model, total_in, cached, u.output_tokens).price()
        return resp.parsed_output, usage

    # ------------------------------------------------------------------ embeddings, voice, vision
    async def embed(self, texts: list[str]) -> tuple[list[list[float]], Usage]:
        model = self.model_for("embed")
        resp = await litellm.aembedding(model=model, input=texts, dimensions=get_settings().embedding_dims)
        vecs = [d["embedding"] for d in resp.data]
        tokens = getattr(getattr(resp, "usage", None), "prompt_tokens", 0) or 0
        return vecs, Usage("embed", model, tokens, 0, 0).price()

    async def speak(self, text: str, voice: str) -> tuple[bytes, Usage]:
        model = self.model_for("tts")
        resp = await litellm.aspeech(model=model, input=text, voice=voice, response_format="mp3")
        audio = resp.content if hasattr(resp, "content") else resp.read()
        # TTS is billed per character / audio; LiteLLM price table covers known models, otherwise unpriced.
        usage = Usage("tts", model, len(text), 0, 0, estimated=True)
        if model in get_settings().price_overrides:
            usage.cost_usd = price_of(model, len(text), 0, 0)
            return audio, usage
        try:
            usage.cost_usd = litellm.completion_cost(model=model, prompt=text, call_type="speech")
        except Exception:  # noqa: BLE001
            usage.cost_usd = None
        return audio, usage

    async def transcribe(self, audio: bytes, filename: str = "question.webm") -> tuple[str, Usage]:
        model = self.model_for("stt")
        resp = await litellm.atranscription(model=model, file=(filename, audio))
        usage = Usage("stt", model, 0, 0, 0, estimated=True)
        usage.cost_usd = price_of(model, 0, 0, 0) if model in get_settings().price_overrides else None
        if usage.cost_usd is None:
            try:
                usage.cost_usd = litellm.completion_cost(completion_response=resp, model=model, call_type="atranscription")
            except Exception:  # noqa: BLE001
                usage.cost_usd = None
        return resp.text, usage

    async def locate(self, question: str, screenshot_webp_b64: str) -> tuple[Any, Usage]:
        from ..schemas import ScreenLocate

        base64.b64decode(screenshot_webp_b64, validate=True)  # reject malformed input before paying for a call
        messages = [{"role": "user", "content": [
            {"type": "text", "text": (
                "You see the learner's screen. Find exactly what the question refers to (a UI element, a line of "
                "code, an error, an equation). Return bounding boxes as [ymin, xmin, ymax, xmax] normalized to "
                f"0-1000 over the whole image. Question: {question}")},
            {"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{screenshot_webp_b64}"}},
        ]}]
        return await self.structured("vision", ScreenLocate, messages, max_tokens=1500)


router = Router()


def estimate_stream_usage(task: str, model: str, msgs: list[dict], last: BaseModel | None) -> Usage:
    """Streaming responses don't report usage through instructor; count tokens of what was sent and received.
    Also used when a stream is cancelled half-way, so the tokens already generated are still billed."""
    try:
        inp = litellm.token_counter(model=model, messages=msgs)
        out = litellm.token_counter(model=model, text=last.model_dump_json() if last else "")
    except Exception:  # noqa: BLE001
        inp = out = 0
    return Usage(task, model, inp, 0, out, estimated=True).price()


def is_priced(model: str) -> bool:
    """True when we can compute this model's cost (override or LiteLLM's price table)."""
    if model in get_settings().price_overrides:
        return True
    try:
        info = litellm.get_model_info(model)
    except Exception:  # noqa: BLE001
        return False
    return any(info.get(k) for k in ("input_cost_per_token", "output_cost_per_token", "input_cost_per_second",
                                     "input_cost_per_character", "output_cost_per_second"))


def unpriced_models() -> list[str]:
    """Routed models whose cost we can't compute. In production these would bypass the budget, so startup refuses."""
    return [f"{task}={model}" for task, model in get_settings().models.items() if not is_priced(model)]
