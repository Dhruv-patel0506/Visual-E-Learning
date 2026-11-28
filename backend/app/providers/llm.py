"""LLM provider interface + Claude adapter.

Domain stages depend on `LLMProvider`, never on a vendor SDK directly. The model never returns
code or HTML: it returns JSON validated against our Pydantic contracts.
"""
from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Any, Generic, Protocol, TypeVar

from pydantic import BaseModel, ValidationError

from ..config import get_settings

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)


class LLMError(RuntimeError):
    pass


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    web_searches: int = 0
    pages_scraped: int = 0

    def add(self, other: "Usage") -> None:
        self.input_tokens += other.input_tokens
        self.output_tokens += other.output_tokens
        self.web_searches += other.web_searches
        self.pages_scraped += other.pages_scraped


@dataclass
class LLMResult(Generic[T]):
    value: T
    provider: str
    model: str
    usage: Usage = field(default_factory=Usage)


@dataclass
class SearchResult:
    notes: str
    sources: list[dict[str, str]]
    provider: str
    model: str
    usage: Usage = field(default_factory=Usage)


class LLMProvider(Protocol):
    name: str

    def structured(self, *, system: str, prompt: str, schema: type[T], max_tokens: int = 32000) -> LLMResult[T]: ...

    def research(self, *, system: str, prompt: str, max_searches: int) -> SearchResult: ...


def anthropic_available() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


_JSON_FENCE = re.compile(r"```(?:json)?\s*(\{.*\})\s*```", re.S)


def _extract_json(text: str) -> Any:
    m = _JSON_FENCE.search(text)
    raw = m.group(1) if m else text[text.find("{") : text.rfind("}") + 1]
    return json.loads(raw)


class ClaudeProvider:
    """Claude via the official Anthropic SDK (streaming, adaptive thinking, structured outputs)."""

    name = "anthropic"
    BETAS = ["server-side-fallback-2026-07-01"]

    def __init__(self, model: str | None = None, effort: str | None = None):
        import anthropic  # local import keeps the offline path dependency-free

        s = get_settings()
        self.model = model or s.llm_model
        self.effort = effort or s.llm_effort
        self._anthropic = anthropic
        self.client = anthropic.Anthropic(max_retries=3)

    # -- helpers -----------------------------------------------------------------
    @staticmethod
    def _usage(msg: Any) -> Usage:
        u = getattr(msg, "usage", None)
        if not u:
            return Usage()
        stu = getattr(u, "server_tool_use", None)
        return Usage(
            input_tokens=(u.input_tokens or 0) + (getattr(u, "cache_read_input_tokens", 0) or 0)
            + (getattr(u, "cache_creation_input_tokens", 0) or 0),
            output_tokens=u.output_tokens or 0,
            web_searches=(getattr(stu, "web_search_requests", 0) or 0) if stu else 0,
        )

    def _stream(self, **kwargs: Any) -> Any:
        params = dict(
            model=self.model,
            thinking={"type": "adaptive"},
            betas=self.BETAS,
            fallbacks="default",
        )
        params.update(kwargs)
        oc = dict(params.pop("output_config", {}) or {})
        oc.setdefault("effort", self.effort)
        params["output_config"] = oc
        with self.client.beta.messages.stream(**params) as stream:
            msg = stream.get_final_message()
        if msg.stop_reason == "refusal":
            raise LLMError(f"Model declined the request ({getattr(msg, 'stop_details', None)})")
        if msg.stop_reason == "max_tokens":
            raise LLMError("Model output hit max_tokens; increase the limit or split the input")
        return msg

    # -- structured JSON ------------------------------------------------------------
    def structured(self, *, system: str, prompt: str, schema: type[T], max_tokens: int = 32000) -> LLMResult[T]:
        messages = [{"role": "user", "content": prompt}]
        try:
            msg = self._stream(system=system, messages=messages, max_tokens=max_tokens, output_format=schema)
            parsed = None
            for block in msg.content:
                if getattr(block, "type", "") == "text":
                    parsed = getattr(block, "parsed_output", None) or schema.model_validate_json(block.text)
                    break
            if parsed is None:
                raise LLMError("No text block in structured response")
            return LLMResult(parsed, self.name, msg.model, self._usage(msg))
        except self._anthropic.BadRequestError as e:
            # Very large schemas can exceed structured-output limits: fall back to
            # instructed JSON + strict server-side validation (with one repair turn).
            log.warning("Structured output rejected (%s); using validated JSON fallback", e)
        return self._json_fallback(system=system, prompt=prompt, schema=schema, max_tokens=max_tokens)

    def _json_fallback(self, *, system: str, prompt: str, schema: type[T], max_tokens: int) -> LLMResult[T]:
        schema_json = json.dumps(schema.model_json_schema())
        sys2 = (
            f"{system}\n\nReturn ONLY one JSON object (no prose) that validates against this JSON Schema:\n{schema_json}"
        )
        messages: list[dict[str, Any]] = [{"role": "user", "content": prompt}]
        total = Usage()
        for attempt in range(2):
            msg = self._stream(system=sys2, messages=messages, max_tokens=max_tokens)
            total.add(self._usage(msg))
            text = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
            try:
                return LLMResult(schema.model_validate(_extract_json(text)), self.name, msg.model, total)
            except (ValidationError, ValueError) as err:
                if attempt:
                    raise LLMError(f"Model JSON failed validation: {err}") from err
                messages += [
                    {"role": "assistant", "content": msg.content},
                    {"role": "user", "content": f"That JSON failed validation:\n{err}\nReturn the corrected JSON only."},
                ]
        raise LLMError("unreachable")

    # -- web research -------------------------------------------------------------------
    def research(self, *, system: str, prompt: str, max_searches: int) -> SearchResult:
        tools = [{"type": "web_search_20260209", "name": "web_search", "max_uses": max_searches}]
        messages: list[dict[str, Any]] = [{"role": "user", "content": prompt}]
        total = Usage()
        sources: dict[str, str] = {}
        notes: list[str] = []
        model = self.model
        for _ in range(6):  # continue server-tool turns that pause
            msg = self._stream(system=system, messages=messages, max_tokens=64000, tools=tools)
            model = msg.model
            total.add(self._usage(msg))
            for b in msg.content:
                btype = getattr(b, "type", "")
                if btype == "text":
                    notes.append(b.text)
                elif btype == "web_search_tool_result" and isinstance(getattr(b, "content", None), list):
                    for r in b.content:
                        url = getattr(r, "url", None)
                        if url:
                            sources.setdefault(url, getattr(r, "title", "") or url)
            if msg.stop_reason != "pause_turn":
                break
            messages = [*messages, {"role": "assistant", "content": msg.content}]
        return SearchResult(
            notes="".join(notes).strip(),
            sources=[{"url": u, "title": t} for u, t in sources.items()],
            provider=f"{self.name}:web_search",
            model=model,
            usage=total,
        )


def get_llm(bulk: bool = False) -> LLMProvider | None:
    """Returns the configured LLM provider, or None when the offline baseline must be used.
    bulk=True selects VEL_LLM_MODEL_BULK (if set) for high-volume transcript stages."""
    s = get_settings()
    choice = s.llm_provider
    if choice == "offline":
        return None
    if choice in ("anthropic", "auto"):
        if anthropic_available():
            return ClaudeProvider(model=(s.llm_model_bulk or s.llm_model) if bulk else s.llm_model)
        if choice == "anthropic":
            raise LLMError("VEL_LLM_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set")
        return None
    raise LLMError(f"Unknown VEL_LLM_PROVIDER={choice!r}")
