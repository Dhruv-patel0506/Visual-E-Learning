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
import os
import re
import struct
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, TypeVar

import httpx
import instructor
import litellm
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import ModelSetting, ProviderKey
from .secret_box import unseal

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


_db_prices: dict[str, dict[str, float]] = {}  # prices the admin entered per routed model (see Router.refresh)


def _price_table() -> dict[str, dict[str, float]]:
    return {**get_settings().price_overrides, **_db_prices}


def price_of(model: str, inp: int, cached: int, out: int) -> float | None:
    p = _price_table().get(model)
    if p and "per_call" in p:  # audio models priced per request
        return p["per_call"]
    if p:
        return ((inp - cached) * p.get("input", 0) + cached * p.get("cached_input", p.get("input", 0) * 0.1)
                + out * p.get("output", 0)) / 1_000_000
    try:
        info = litellm.get_model_info(router.target(model)[0])
    except Exception:  # noqa: BLE001 - unknown model: unpriced
        return None
    ip, op = info.get("input_cost_per_token"), info.get("output_cost_per_token")
    if ip is None or op is None:
        return None
    cp = info.get("cache_read_input_token_cost") or ip
    return (inp - cached) * ip + cached * cp + out * op


LIVE_TASKS = {"tutor", "visual", "vision"}  # a learner is waiting: keep thinking short


def _mode(call_model: str) -> instructor.Mode:
    """OpenAI models take our nested schemas as tool calls; others (Gemini rejects parts of the 2D/3D schema as
    function declarations) get JSON mode: the schema goes in the prompt and instructor validates and retries."""
    return instructor.Mode.TOOLS if call_model.startswith(("openai/", "azure/")) else instructor.Mode.JSON


def _effort(task: str) -> dict[str, str]:
    return {"reasoning_effort": get_settings().tutor_effort} if task in LIVE_TASKS else {}


@dataclass(frozen=True)
class Provider:
    kind: str       # LiteLLM provider name the call goes through
    api_key: str
    api_base: str


@dataclass
class Router:
    """Resolves models per task and performs calls. One instance per process. Models, prices and provider keys come
    from the database (admin panel), re-read every 30 s so every API process picks up changes; environment
    variables are only the fallback."""

    overrides: dict[str, tuple[str, bool]] = field(default_factory=dict)
    providers: dict[str, Provider] = field(default_factory=dict)
    _loaded_at: float = 0.0

    async def refresh(self, db: AsyncSession, max_age_s: float = 30) -> None:
        if time.monotonic() - self._loaded_at < max_age_s:
            return
        rows = (await db.execute(select(ModelSetting))).scalars().all()
        self.overrides = {r.task: (r.model, r.enabled) for r in rows}
        prices = {}
        for r in rows:  # complete prices only: input without output would bill output tokens at $0
            if r.price_per_call is not None:
                prices[r.model] = {"per_call": r.price_per_call}
            elif r.price_input is not None and r.price_output is not None:
                prices[r.model] = {"input": r.price_input, "output": r.price_output,
                                   **({"cached_input": r.price_cached_input} if r.price_cached_input is not None else {})}
        _db_prices.clear()
        _db_prices.update(prices)
        self.providers = {k.name: Provider(k.kind, unseal(k.api_key_enc) if k.api_key_enc else "", k.api_base)
                          for k in (await db.execute(select(ProviderKey))).scalars()}
        self._loaded_at = time.monotonic()

    def target(self, model: str) -> tuple[str, dict[str, str]]:
        """("provider/model" for LiteLLM, {api_key, api_base}) using the admin-entered provider when there is one."""
        prefix, _, rest = model.partition("/")
        p = self.providers.get(prefix)
        if not p:
            return model, {}
        kw = {"api_key": p.api_key} if p.api_key else {}
        if p.api_base:
            kw["api_base"] = p.api_base
        return f"{p.kind}/{rest}", kw

    def has_key(self, model: str) -> bool:
        prefix = model.partition("/")[0]
        p = self.providers.get(prefix)
        if p and p.api_key:
            return True
        env = PROVIDER_ENV.get(p.kind if p else prefix, "")
        return bool(env and os.environ.get(env))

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
        call_model, kw = self.target(model)
        if call_model.startswith("anthropic/"):
            return await self._anthropic_structured(task, model, call_model, kw, schema, messages, system or [], max_tokens)
        msgs = ([{"role": "system", "content": "\n\n".join(b["text"] for b in system)}] if system else []) + messages
        client = instructor.from_litellm(litellm.acompletion, mode=_mode(call_model))
        obj, completion = await client.create_with_completion(
            model=call_model, response_model=schema, messages=msgs, max_tokens=max_tokens, max_retries=2, **kw,
            **_effort(task))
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
        call_model, kw = self.target(model)
        if call_model.startswith("anthropic/"):
            obj, usage = await self._anthropic_structured(task, model, call_model, kw, schema, messages, system or [],
                                                          max_tokens)
            yield obj
            yield usage
            return
        msgs = ([{"role": "system", "content": "\n\n".join(b["text"] for b in system)}] if system else []) + messages
        client = instructor.from_litellm(litellm.acompletion, mode=_mode(call_model))
        last: T | None = None
        try:
            async for partial in client.create_partial(model=call_model, response_model=schema, messages=msgs,
                                                       max_tokens=max_tokens, max_retries=1, **kw, **_effort(task)):
                last = partial
                yield partial
        except BaseException:  # cancelled or failed half-way: the provider still bills what it generated
            if on_abort:
                await asyncio.shield(on_abort(estimate_stream_usage(task, model, msgs, last)))
            raise
        yield estimate_stream_usage(task, model, msgs, last)

    async def _anthropic_structured(self, task: str, model: str, call_model: str, kw: dict[str, str], schema: type[T],
                                    messages: list[dict], system: list[dict], max_tokens: int) -> tuple[T, Usage]:
        import anthropic

        client = anthropic.AsyncAnthropic(max_retries=2, api_key=kw.get("api_key"), base_url=kw.get("api_base"))
        resp = await client.messages.parse(
            model=call_model.removeprefix("anthropic/"), max_tokens=max_tokens, system=system, messages=messages,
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
        call_model, kw = self.target(model)
        resp = await litellm.aembedding(model=call_model, input=texts, dimensions=get_settings().embedding_dims, **kw)
        vecs = [d["embedding"] for d in resp.data]
        tokens = getattr(getattr(resp, "usage", None), "prompt_tokens", 0) or 0
        return vecs, Usage("embed", model, tokens, 0, 0).price()

    def audio_format(self, model: str) -> str:
        """Gemini voices only produce PCM (returned as WAV); OpenAI-style voices give MP3."""
        return "wav" if self.target(model)[0].startswith(("gemini/", "vertex_ai/")) else "mp3"

    async def speak(self, text: str, voice: str, fmt: str = "mp3") -> tuple[bytes, Usage]:
        model = self.model_for("tts")
        call_model, kw = self.target(model)
        if call_model.startswith("gemini/"):
            return await self._gemini_speak(model, call_model, kw, text, voice)
        resp = await litellm.aspeech(model=call_model, input=text, voice=voice, response_format=fmt, **kw)
        audio = resp.content if hasattr(resp, "content") else resp.read()
        # TTS is billed per character / audio; LiteLLM price table covers known models, otherwise unpriced.
        usage = Usage("tts", model, len(text), 0, 0, estimated=True)
        if model in _price_table():
            usage.cost_usd = price_of(model, len(text), 0, 0)
            return audio, usage
        try:
            usage.cost_usd = litellm.completion_cost(model=call_model, prompt=text, call_type="speech")
        except Exception:  # noqa: BLE001
            usage.cost_usd = None
        return audio, usage

    @staticmethod
    async def _gemini_generate(call_model: str, kw: dict[str, str], body: dict) -> dict:
        """Plain generateContent call for audio in/out. LiteLLM's Gemini speech and transcription paths ignore
        api_base (breaking Vertex express keys) or use APIs Vertex lacks, so these two go direct."""
        base = kw.get("api_base") or "https://generativelanguage.googleapis.com/v1beta"
        key = kw.get("api_key") or os.environ.get("GEMINI_API_KEY", "")
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(f"{base}/models/{call_model.removeprefix('gemini/')}:generateContent",
                                  headers={"x-goog-api-key": key}, json=body)
        if r.status_code >= 400:
            text = r.text[:300].replace(key, "***") if key else r.text[:300]
            raise ModelError(f"Gemini request failed ({r.status_code}): {text}")
        return r.json()

    async def _gemini_speak(self, model: str, call_model: str, kw: dict[str, str], text: str,
                            voice: str) -> tuple[bytes, Usage]:
        """Gemini returns 24 kHz mono PCM16; we wrap it as WAV so browsers play it."""
        data = await self._gemini_generate(call_model, kw, {
            "contents": [{"role": "user", "parts": [{"text": text}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}}}})
        part = next((p for p in data["candidates"][0]["content"]["parts"] if "inlineData" in p), None)
        if not part:
            raise ModelError("Gemini returned no audio")
        pcm = base64.b64decode(part["inlineData"]["data"])
        rate = int(re.search(r"rate=(\d+)", part["inlineData"].get("mimeType", "")).group(1)) \
            if "rate=" in part["inlineData"].get("mimeType", "") else 24000
        meta = data.get("usageMetadata", {})
        usage = Usage("tts", model, meta.get("promptTokenCount", 0), 0, meta.get("candidatesTokenCount", 0), estimated=False)
        return _wav(pcm, rate), usage.price()

    async def transcribe(self, audio: bytes, filename: str = "question.webm") -> tuple[str, Usage]:
        model = self.model_for("stt")
        call_model, kw = self.target(model)
        if call_model.startswith("gemini/"):
            mime = {"webm": "audio/webm", "wav": "audio/wav", "mp3": "audio/mpeg", "ogg": "audio/ogg",
                    "m4a": "audio/mp4"}.get(filename.rsplit(".", 1)[-1].lower(), "audio/webm")
            data = await self._gemini_generate(call_model, kw, {"contents": [{"role": "user", "parts": [
                {"inlineData": {"mimeType": mime, "data": base64.b64encode(audio).decode()}},
                {"text": "Transcribe this spoken question exactly, in the language spoken. Reply with the transcript only."}]}],
                "generationConfig": {"temperature": 0}})
            text = "".join(p.get("text", "") for p in data["candidates"][0]["content"].get("parts", [])).strip()
            meta = data.get("usageMetadata", {})
            return text, Usage("stt", model, meta.get("promptTokenCount", 0), 0, meta.get("candidatesTokenCount", 0)).price()
        resp = await litellm.atranscription(model=call_model, file=(filename, audio), **kw)
        usage = Usage("stt", model, 0, 0, 0, estimated=True)
        usage.cost_usd = price_of(model, 0, 0, 0) if model in _price_table() else None
        if usage.cost_usd is None:
            try:
                usage.cost_usd = litellm.completion_cost(completion_response=resp, model=call_model, call_type="atranscription")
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


PROVIDER_ENV = {"openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY", "gemini": "GEMINI_API_KEY",
                "vertex_ai": "VERTEXAI_API_KEY", "deepseek": "DEEPSEEK_API_KEY", "openrouter": "OPENROUTER_API_KEY",
                "mistral": "MISTRAL_API_KEY", "groq": "GROQ_API_KEY", "xai": "XAI_API_KEY", "together_ai": "TOGETHERAI_API_KEY"}

router = Router()


def _wav(pcm: bytes, rate: int, channels: int = 1, bits: int = 16) -> bytes:
    """PCM16 -> WAV container (44-byte RIFF header)."""
    block = channels * bits // 8
    return (b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, channels, rate,
            rate * block, block, bits) + b"data" + struct.pack("<I", len(pcm)) + pcm)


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
    """True when we can compute this model's cost (admin/env price, or LiteLLM's price table)."""
    if model in _price_table():
        return True
    try:
        info = litellm.get_model_info(router.target(model)[0])
    except Exception:  # noqa: BLE001
        return False
    return any(info.get(k) for k in ("input_cost_per_token", "output_cost_per_token", "input_cost_per_second",
                                     "input_cost_per_character", "output_cost_per_second"))


def unpriced_models(r: "Router | None" = None) -> list[str]:
    """Routed, enabled models whose cost we can't compute. In production these would bypass the budget, so startup
    refuses. With a refreshed router, the admin's model choices and prices are included."""
    tasks = get_settings().models | {t: m for t, (m, on) in (r.overrides if r else {}).items() if on}
    off = {t for t, (_, on) in (r.overrides if r else {}).items() if not on}
    return [f"{task}={model}" for task, model in tasks.items() if task not in off and not is_priced(model)]
