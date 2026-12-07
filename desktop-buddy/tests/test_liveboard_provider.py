"""LiveBoard class provider: the request the server expects, and plain errors for students."""
import asyncio
import json

import httpx
import pytest

from ai.base_provider import Message
from ai.liveboard_provider import LiveBoardProvider, normalize_server


def _ask(handler, **kw):
    p = LiveBoardProvider("https://school.example", "abc123XYZ", transport=httpx.MockTransport(handler))

    async def run():
        try:
            return "".join([c async for c in p.stream_response(**{
                "user_text": "where is run?", "screenshots_b64": ["/9j/AA=="] * 6,
                "history": [Message("user", "hi"), Message("assistant", "hello"), Message("system", "x")],
                "system_prompt": "Point with [POINT:x,y:label].", **kw})])
        finally:
            await p.close()
    return asyncio.run(run())


def test_sends_the_question_to_the_class_and_returns_the_answer():
    seen = {}

    def handler(req: httpx.Request):
        seen["url"], seen["body"] = str(req.url), json.loads(req.content)
        return httpx.Response(200, json={"text": "  top right. [POINT:10,20:run]  ", "provider": "gemini"})

    assert _ask(handler) == "top right. [POINT:10,20:run]"
    assert seen["url"] == "https://school.example/api/sessions/abc123XYZ/buddy"
    b = seen["body"]
    assert b["question"] == "where is run?" and b["system"].startswith("Point with")
    assert len(b["images"]) == 4, "the server's limit"
    assert b["history"] == [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}]
    assert set(b) == {"question", "system", "images", "history"}, "no keys or names are sent"


@pytest.mark.parametrize("status,body,expect", [
    (404, {"error": "Session not found"}, "class code was not found"),
    (429, {"error": "Too many questions; wait a moment."}, "Too many questions"),
    (503, {"error": "No AI key is set on this server."}, "No AI key"),
    (502, None, "answered 502"),
    (200, {"text": " "}, "empty answer"),
])
def test_server_errors_reach_the_student_in_plain_words(status, body, expect):
    def handler(req):
        return httpx.Response(status, json=body) if body is not None else httpx.Response(status, text="<html>")
    with pytest.raises(RuntimeError, match=expect):
        _ask(handler)


def test_unreachable_server_and_missing_class():
    def handler(req):
        raise httpx.ConnectError("refused", request=req)
    with pytest.raises(RuntimeError, match="Could not reach"):
        _ask(handler)
    with pytest.raises(RuntimeError, match="Join a LiveBoard class"):
        LiveBoardProvider("https://school.example", "../etc")


def test_server_address_rules():
    assert normalize_server("school.example.com/") == "https://school.example.com"
    assert normalize_server("http://localhost:8787") == "http://localhost:8787"
    with pytest.raises(ValueError):
        normalize_server("http://school.example.com")   # a class code must not travel in clear text


def test_joined_class_becomes_the_active_provider(monkeypatch):
    from config import cfg
    monkeypatch.delenv("CLICKY_ACTIVE_LLM", raising=False)
    monkeypatch.setattr(cfg, "liveboard_url", "")
    monkeypatch.setattr(cfg, "liveboard_class", "")
    assert "liveboard" not in cfg.available_llm_providers()
    cfg.join_liveboard_class("school.example", "abc123XYZ")
    assert cfg.llm_provider() == "liveboard"
    with pytest.raises(ValueError):
        cfg.join_liveboard_class("school.example", "bad code!")
    cfg.join_liveboard_class("school.example", "")
    assert "liveboard" not in cfg.available_llm_providers()
