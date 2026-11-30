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


def _json_response(obj: dict) -> ModelResponse:
    return ModelResponse(
        choices=[{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": json.dumps(obj)}}],
        usage={"prompt_tokens": 1200, "completion_tokens": 80, "total_tokens": 1280,
               "prompt_tokens_details": {"cached_tokens": 1000}},
        model="gemini-3.5-flash-lite")


LOCATED = {"summary": "IndexError on line 3", "targets": [{"label": "line 3", "box": [10, 20, 30, 40]}]}


def test_real_router_structured_call(monkeypatch):
    """Gemini: JSON mode (schema in the prompt, no tool declarations), low thinking for a live task."""
    seen = {}

    async def fake_acompletion(**kwargs):
        seen.update(kwargs)
        return _json_response(LOCATED)

    monkeypatch.setattr(litellm, "acompletion", fake_acompletion)
    monkeypatch.setitem(get_settings().price_overrides, "gemini/gemini-3.5-flash-lite",
                        {"input": 0.10, "cached_input": 0.01, "output": 0.40})
    r = Router()
    obj, usage = asyncio.run(r.structured("vision", ScreenLocate, [{"role": "user", "content": "why error?"}],
                                          system=[{"type": "text", "text": "be precise"}]))
    assert isinstance(obj, ScreenLocate) and obj.targets[0].box == [10, 20, 30, 40]
    assert seen["model"] == "gemini/gemini-3.5-flash-lite" and seen["messages"][0]["role"] == "system"
    assert "tools" not in seen and seen["response_format"] == {"type": "json_object"}
    assert seen["reasoning_effort"] == "low"
    assert (usage.input_tokens, usage.cached_input_tokens, usage.output_tokens) == (1200, 1000, 80)
    assert usage.cost_usd == pytest.approx((200 * 0.10 + 1000 * 0.01 + 80 * 0.40) / 1_000_000)


def test_openai_models_use_tool_calls(monkeypatch):
    seen = {}

    async def fake_acompletion(**kwargs):
        seen.update(kwargs)
        return _tool_response(kwargs["tools"][0]["function"]["name"], LOCATED)

    monkeypatch.setattr(litellm, "acompletion", fake_acompletion)
    r = Router(overrides={"vision": ("openai/gpt-6.1-sol", True)})
    obj, _ = asyncio.run(r.structured("vision", ScreenLocate, [{"role": "user", "content": "x"}]))
    assert obj.targets[0].label == "line 3" and seen["tools"]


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

    monkeypatch.setattr(instructor, "from_litellm", lambda *_, **__: Client())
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
    r.overrides["tutor"] = ("anthropic/claude-haiku-5-5", True)
    with pytest.raises(RuntimeError):
        asyncio.run(r.structured("tutor", ScreenLocate, [{"role": "user", "content": "x"}]))
    assert seen["anthropic"] == {"api_key": "sk-ant-x", "base_url": None}
    assert r.has_key("vertexkey/x") and not Router().has_key("unknown/x")


def test_gemini_requests_on_the_wire_with_an_express_style_key():
    """Real LiteLLM against a local stand-in for Google's API: the URL a Vertex express base produces, the key
    header, JSON mode + short thinking for live answers, and 1536-d embeddings."""
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    from app.services.model_router import Provider

    seen = []

    class Google(BaseHTTPRequestHandler):
        def do_POST(self):  # noqa: N802
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            seen.append({"path": self.path, "key": self.headers.get("x-goog-api-key"), "body": body})
            if ":batchEmbedContents" in self.path:
                out = {"embeddings": [{"values": [0.01] * 1536}]}
            elif any(p.get("inlineData", {}).get("mimeType") == "audio/webm" for p in body["contents"][0]["parts"]):
                out = {"candidates": [{"content": {"role": "model", "parts": [{"text": "what is a nested loop"}]},
                                       "finishReason": "STOP"}],
                       "usageMetadata": {"promptTokenCount": 30, "candidatesTokenCount": 6, "totalTokenCount": 36}}
            elif "-tts:" in self.path:  # speech: Gemini answers with raw 24 kHz PCM16
                import base64
                pcm = base64.b64encode(b"\x00\x01" * 2400).decode()
                out = {"candidates": [{"content": {"role": "model", "parts": [
                    {"inlineData": {"mimeType": "audio/L16;codec=pcm;rate=24000", "data": pcm}}]}, "finishReason": "STOP"}],
                       "usageMetadata": {"promptTokenCount": 12, "candidatesTokenCount": 40, "totalTokenCount": 52}}
            else:
                out = {"candidates": [{"content": {"role": "model", "parts": [{"text": json.dumps(LOCATED)}]},
                                       "finishReason": "STOP"}],
                       "usageMetadata": {"promptTokenCount": 900, "candidatesTokenCount": 60, "totalTokenCount": 960}}
            data = json.dumps(out).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Google)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/v1/publishers/google"
    try:
        r = Router()
        r.providers = {"gemini": Provider("gemini", "AQ.express-key", base)}
        obj, usage = asyncio.run(r.structured("vision", ScreenLocate, [{"role": "user", "content": "why error?"}]))
        vecs, _ = asyncio.run(r.embed(["nested loops"]))
        fmt = r.audio_format(r.model_for("tts"))
        audio, _ = asyncio.run(r.speak("Rows first, then stars.", "Kore", fmt))
        said, _ = asyncio.run(r.transcribe(b"\x1aE\xdf\xa3fake-webm", "question.webm"))
    finally:
        server.shutdown()
    chat, emb, tts = seen[0], seen[1], seen[2]
    assert fmt == "wav" and audio[:4] == b"RIFF" and audio[8:12] == b"WAVE"  # a playable WAV file
    assert tts["path"].endswith("/models/gemini-3.8-flash-tts:generateContent") and tts["key"] == "AQ.express-key"
    assert "Kore" in json.dumps(tts["body"])
    stt = seen[3]
    assert said == "what is a nested loop" and stt["path"].endswith("/models/gemini-3.5-flash-lite:generateContent")
    assert stt["key"] == "AQ.express-key" and stt["body"]["contents"][0]["parts"][0]["inlineData"]["mimeType"] == "audio/webm"
    assert chat["path"] == "/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent"
    assert chat["key"] == "AQ.express-key"
    gen = chat["body"]["generationConfig"]
    assert (gen.get("responseMimeType") or gen.get("response_mime_type")) == "application/json"  # Google takes both
    assert gen["thinkingConfig"]["thinkingLevel"] == "low"
    assert obj.targets[0].box == [10, 20, 30, 40] and usage.input_tokens == 900 and usage.cost_usd > 0
    assert emb["path"].endswith("/models/gemini-embedding-2:batchEmbedContents") and emb["key"] == "AQ.express-key"
    assert emb["body"]["requests"][0]["outputDimensionality"] == 1536 and len(vecs[0]) == 1536


def test_gemini_streams_the_visual_timeline_step_by_step():
    """The overlay draws while Gemini is still writing: partial timelines must arrive before the stream ends."""
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    from app.schemas import VisualTimeline
    from app.services.model_router import Provider, Usage

    timeline = {"concept_title": "Nested loops", "subject_domain": "Python", "visual_type": "HYBRID", "steps": [
        {"index": 0, "narration": "Rows first.", "canvas_actions": [
            {"type": "draw_arrow", "id": "a", "start": [100, 100], "end": [400, 300], "label": "row"}]},
        {"index": 1, "narration": "Then stars.", "scene3d": {"primitives": [{"id": "s", "shape": "sphere"}]}}]}
    text = json.dumps(timeline)
    pieces = [text[i:i + 60] for i in range(0, len(text), 60)]
    paths = []

    class Google(BaseHTTPRequestHandler):
        def do_POST(self):  # noqa: N802
            self.rfile.read(int(self.headers["Content-Length"]))
            paths.append(self.path)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for i, piece in enumerate(pieces):
                chunk = {"candidates": [{"content": {"role": "model", "parts": [{"text": piece}]},
                                         **({"finishReason": "STOP"} if i == len(pieces) - 1 else {})}],
                         "usageMetadata": {"promptTokenCount": 500, "candidatesTokenCount": 10 * (i + 1)}}
                self.wfile.write(f"data: {json.dumps(chunk)}\r\n\r\n".encode())
                self.wfile.flush()

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Google)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        r = Router()
        r.providers = {"gemini": Provider("gemini", "AQ.k", f"http://127.0.0.1:{server.server_port}/v1/publishers/google")}

        async def collect():
            return [item async for item in r.stream_structured("visual", VisualTimeline, [{"role": "user", "content": "plan"}])]
        items = asyncio.run(collect())
    finally:
        server.shutdown()
    assert ":streamGenerateContent" in paths[0]
    partials = [i for i in items if not isinstance(i, Usage)]
    step_counts = [len(p.steps or []) for p in partials]
    assert len(partials) > 3 and step_counts[0] < 2 and step_counts[-1] == 2  # grew while streaming
    final = VisualTimeline.model_validate(partials[-1].model_dump())
    assert final.steps[1].scene3d.primitives[0].shape == "sphere" and isinstance(items[-1], Usage)
