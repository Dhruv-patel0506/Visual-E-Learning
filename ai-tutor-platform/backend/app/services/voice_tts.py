"""Narration audio, content-addressed: sha256(model|voice|text) -> one file, generated once, replayed forever.
MP3 from OpenAI voices; WAV from Gemini voices (Gemini TTS only produces raw PCM, wrapped as WAV).

Storage: Cloudflare R2 (S3 API) when TUTOR_R2_ACCOUNT_ID is set; otherwise the local media dir, or Postgres on
serverless hosting (no persistent disk). The last two are served by the API at /media/<key>.
"""
from __future__ import annotations

import asyncio
import hashlib
import re
from pathlib import Path

from ..config import get_settings
from .model_router import Router, Usage


KEY = re.compile(r"^tts/[0-9a-f]{2}/[0-9a-f]{64}\.(mp3|wav)$")  # the only keys we create: no paths, no traversal


class AudioStore:
    def __init__(self) -> None:
        s = get_settings()
        self.s = s
        self._s3 = None
        self._db = s.serverless and not s.r2_account_id
        if s.r2_account_id:
            import boto3

            self._s3 = boto3.client(
                "s3", endpoint_url=f"https://{s.r2_account_id}.r2.cloudflarestorage.com",
                aws_access_key_id=s.r2_access_key_id, aws_secret_access_key=s.r2_secret_access_key,
                region_name="auto")

    def url(self, key: str) -> str:
        if self._s3:
            return f"{self.s.r2_public_base_url.rstrip('/')}/{key}"
        return f"{self.s.public_base_url.rstrip('/')}/media/{key}"  # relative when public_base_url is empty

    async def exists(self, key: str) -> bool:
        if self._db:
            return await self._db_get(key) is not None
        if not self._s3:
            return (Path(self.s.media_dir) / key).exists()

        def head() -> bool:
            try:
                self._s3.head_object(Bucket=self.s.r2_bucket, Key=key)
                return True
            except self._s3.exceptions.ClientError as e:
                if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                    return False
                raise

        return await asyncio.to_thread(head)

    async def put(self, key: str, data: bytes) -> None:
        if self._db:
            from sqlalchemy.dialects.postgresql import insert

            from ..database import SessionLocal
            from ..models import MediaBlob
            async with SessionLocal() as db:
                await db.execute(insert(MediaBlob).values(
                    key=key, content_type=CONTENT_TYPES[key.rsplit(".", 1)[-1]], data=data).on_conflict_do_nothing())
                await db.commit()
            return
        if not self._s3:
            path = Path(self.s.media_dir) / key
            path.parent.mkdir(parents=True, exist_ok=True)
            await asyncio.to_thread(path.write_bytes, data)
            return
        await asyncio.to_thread(self._s3.put_object, Bucket=self.s.r2_bucket, Key=key, Body=data,
                                ContentType=CONTENT_TYPES[key.rsplit(".", 1)[-1]],
                                CacheControl="public, max-age=31536000, immutable")


    async def get(self, key: str) -> tuple[bytes, str] | None:
        """For /media/<key> (local disk or Postgres; R2 files are served by R2 itself)."""
        if not KEY.match(key):
            return None
        if self._db:
            return await self._db_get(key)
        path = Path(self.s.media_dir) / key
        if not path.is_file():
            return None
        return await asyncio.to_thread(path.read_bytes), CONTENT_TYPES[key.rsplit(".", 1)[-1]]

    async def _db_get(self, key: str) -> tuple[bytes, str] | None:
        from ..database import SessionLocal
        from ..models import MediaBlob
        async with SessionLocal() as db:
            row = await db.get(MediaBlob, key)
            return (row.data, row.content_type) if row else None


_store: AudioStore | None = None


def store() -> AudioStore:
    global _store
    if _store is None:
        _store = AudioStore()
    return _store


CONTENT_TYPES = {"mp3": "audio/mpeg", "wav": "audio/wav"}


def audio_key(model: str, voice: str, text: str, fmt: str = "mp3") -> str:
    digest = hashlib.sha256(f"{model}|{voice}|{text.strip()}".encode()).hexdigest()
    return f"tts/{digest[:2]}/{digest}.{fmt}"


async def narrate(router: Router, text: str, voice: str | None = None) -> tuple[str, Usage | None]:
    """Returns (public URL, usage or None when served from storage at no cost)."""
    model = router.model_for("tts")
    fmt = router.audio_format(model)
    voice = voice or get_settings().tts_voice or ("Kore" if fmt == "wav" else "alloy")
    key = audio_key(model, voice, text, fmt)
    st = store()
    if await st.exists(key):
        return st.url(key), None
    audio, usage = await router.speak(text, voice, fmt)
    await st.put(key, audio)
    return st.url(key), usage
