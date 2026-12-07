"""LiveBoard class provider: asks the school's LiveBoard server instead of an AI vendor.

The school pays for the AI and keeps its keys on its own server; the student's
copy of the app holds only the server address and the class code the teacher
shows. The server adds what the class is learning right now (the lesson, the
step on screen, the board) so answers connect to the lesson. Screenshots go to
the server for this one question and are not stored there.
"""

from __future__ import annotations

import re
from typing import AsyncIterator, List

import httpx

from ai.base_provider import BaseLLMProvider, Message
from config import cfg

CLASS_CODE = re.compile(r"^[A-Za-z0-9_-]{6,40}$")
TIMEOUT = httpx.Timeout(60.0, connect=10.0)   # the server allows the AI up to ~45 s on vision questions
MAX_IMAGES = 4                                 # the server's limit per question
MAX_HISTORY = 12


def normalize_server(url: str) -> str:
    """'school.example.com/' -> 'https://school.example.com'. Plain http only for this computer."""
    url = (url or "").strip().rstrip("/")
    if url and "://" not in url:
        url = "https://" + url
    if url.startswith("http://") and not re.match(r"^http://(localhost|127\.0\.0\.1)(:\d+)?$", url):
        raise ValueError("Use the https:// address of your LiveBoard server.")
    return url


class LiveBoardProvider(BaseLLMProvider):

    def __init__(self, server: str | None = None, class_code: str | None = None, transport=None):
        self._server = normalize_server(server if server is not None else cfg.liveboard_url)
        self._code = (class_code if class_code is not None else cfg.liveboard_class).strip()
        if not self._server or not CLASS_CODE.match(self._code):
            raise RuntimeError("Join a LiveBoard class first: tray menu -> Join a LiveBoard class…")
        self._client = httpx.AsyncClient(timeout=TIMEOUT, transport=transport)

    @property
    def _base(self) -> str:
        return f"{self._server}/api/sessions/{self._code}"

    async def stream_response(
        self,
        user_text: str,
        screenshots_b64: List[str],
        history: List[Message],
        system_prompt: str,
        model: str | None = None,   # the school's server picks the model
    ) -> AsyncIterator[str]:
        body = {
            "question": user_text[:4000],
            "system": system_prompt[:16000],
            "images": list(screenshots_b64[:MAX_IMAGES]),
            "history": [{"role": m.role, "content": str(m.content)[:4000]}
                        for m in history[-MAX_HISTORY:] if m.role in ("user", "assistant")],
        }
        try:
            r = await self._client.post(f"{self._base}/buddy", json=body)
        except httpx.HTTPError as e:
            raise RuntimeError(f"Could not reach your LiveBoard server ({type(e).__name__}). Check the address and your connection.") from e
        try:
            data = r.json()
        except ValueError:
            data = {}
        if r.status_code == 404:
            raise RuntimeError("That class code was not found or the class is over. Ask your teacher for the current code.")
        if r.status_code != 200:
            raise RuntimeError(data.get("error") or f"Your LiveBoard server answered {r.status_code}.")
        text = (data.get("text") or "").strip()
        if not text:
            raise RuntimeError("Your LiveBoard server returned an empty answer. Try again.")
        yield text

    async def health_check(self) -> bool:
        try:
            r = await self._client.get(self._base)
            return r.status_code == 200 and r.json().get("status") == "live"
        except Exception:
            return False

    async def close(self) -> None:
        await self._client.aclose()
