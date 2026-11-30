"""The real Router (instructor + LiteLLM) with only the network function replaced: proves request shaping, tool-call
parsing into our schemas, usage extraction and pricing without spending money."""
import asyncio
import json

import litellm
import pytest
from litellm import ModelResponse

from app.config import get_settings
from app.schemas import ScreenLocate
from app.services.model_router import Router, TaskDisabled


def _tool_response(name: str, args: dict) -> ModelResponse:
    return ModelResponse(
        choices=[{"index": 0, "finish_reason": "tool_calls", "message": {
            "role": "assistant", "content": None,
            "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}}],
        usage={"prompt_tokens": 1200, "completion_tokens": 80, "total_tokens": 1280,
               "prompt_tokens_details": {"cached_tokens": 1000}},
        model="gemini-3.5-flash-lite")


def test_real_router_structured_call(monkeypatch):
    seen = {}

    async def fake_acompletion(**kwargs):
        seen.update(kwargs)
        return _tool_response(kwargs["tools"][0]["function"]["name"],
                              {"summary": "IndexError on line 3", "targets": [{"label": "line 3", "box": [10, 20, 30, 40]}]})

    monkeypatch.setattr(litellm, "acompletion", fake_acompletion)
    monkeypatch.setitem(get_settings().price_overrides, "gemini/gemini-3.5-flash-lite",
                        {"input": 0.10, "cached_input": 0.01, "output": 0.40})
    r = Router()
    obj, usage = asyncio.run(r.structured("vision", ScreenLocate, [{"role": "user", "content": "why error?"}],
                                          system=[{"type": "text", "text": "be precise"}]))
    assert isinstance(obj, ScreenLocate) and obj.targets[0].box == [10, 20, 30, 40]
    assert seen["model"] == "gemini/gemini-3.5-flash-lite" and seen["messages"][0]["role"] == "system"
    assert (usage.input_tokens, usage.cached_input_tokens, usage.output_tokens) == (1200, 1000, 80)
    assert usage.cost_usd == pytest.approx((200 * 0.10 + 1000 * 0.01 + 80 * 0.40) / 1_000_000)


def test_disabled_task_raises():
    r = Router(overrides={"visual": ("openai/x", False)})
    with pytest.raises(TaskDisabled):
        r.model_for("visual")
    assert r.model_for("tutor") == get_settings().models["tutor"]


def test_cancelled_stream_still_reports_usage(monkeypatch):
    """The student re-asks mid-answer: the visual stream is cancelled, but tokens already generated are billed."""
    import instructor

    from app.schemas import VisualTimeline

    class Client:
        async def create_partial(self, **_):
            yield VisualTimeline.model_construct(concept_title="half", steps=[])
            await asyncio.sleep(30)  # still streaming when the request is cancelled

    monkeypatch.setattr(instructor, "from_litellm", lambda *_: Client())
    billed = []

    async def on_abort(u):
        billed.append(u)

    async def consume():
        async for _ in Router().stream_structured("visual", VisualTimeline, [{"role": "user", "content": "plan"}],
                                                  on_abort=on_abort):
            pass

    async def main():
        task = asyncio.create_task(consume())
        await asyncio.sleep(0.05)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(main())
    assert len(billed) == 1 and billed[0].task == "visual" and billed[0].input_tokens > 0


def test_admin_entered_keys_are_used_for_calls(monkeypatch):
    """Keys from the admin panel reach LiteLLM and the Anthropic SDK; nothing is read from code or env."""
    import anthropic

    from app.services.model_router import Provider

    seen = {}

    async def fake_acompletion(**kw):
        seen["litellm"] = {k: kw.get(k) for k in ("model", "api_key", "api_base")}
        raise RuntimeError("stop here")

    class FakeAnthropic:
        def __init__(self, **kw):
            seen["anthropic"] = {k: kw.get(k) for k in ("api_key", "base_url")}
            raise RuntimeError("stop here")

    monkeypatch.setattr(litellm, "acompletion", fake_acompletion)
    monkeypatch.setattr(anthropic, "AsyncAnthropic", FakeAnthropic)
    r = Router()
    r.overrides = {"vision": ("vertexkey/gemini-3.5-flash-lite", True)}
    r.providers = {"vertexkey": Provider("vertex_ai", "AQ.secret", ""), "anthropic": Provider("anthropic", "sk-ant-x", "")}
    with pytest.raises(Exception):
        asyncio.run(r.structured("vision", ScreenLocate, [{"role": "user", "content": "x"}]))
    assert seen["litellm"] == {"model": "vertex_ai/gemini-3.5-flash-lite", "api_key": "AQ.secret", "api_base": None}
    with pytest.raises(RuntimeError):
        asyncio.run(r.structured("tutor", ScreenLocate, [{"role": "user", "content": "x"}]))
    assert seen["anthropic"] == {"api_key": "sk-ant-x", "base_url": None}
    assert r.has_key("vertexkey/x") and not Router().has_key("unknown/x")
