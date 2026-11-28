"""Speech-to-text provider interface. Audio/video are decoded with FFmpeg to 16 kHz mono first."""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Protocol

from ..config import get_settings
from ..pipeline.contracts import RawTranscript, TranscriptSegment


class ASRError(RuntimeError):
    pass


class ASRProvider(Protocol):
    name: str

    def transcribe(self, wav_path: Path, language_hint: str) -> RawTranscript: ...


def extract_audio(media_path: Path, out_dir: Path) -> Path:
    """Decode any audio/video container to 16 kHz mono PCM WAV (original kept untouched)."""
    if not shutil.which("ffmpeg"):
        raise ASRError("ffmpeg is not installed")
    out = out_dir / "audio_16k_mono.wav"
    cmd = ["ffmpeg", "-nostdin", "-y", "-i", str(media_path), "-vn", "-ac", "1", "-ar", "16000",
           "-c:a", "pcm_s16le", str(out)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
    if proc.returncode != 0 or not out.exists():
        raise ASRError(f"ffmpeg failed: {proc.stderr[-800:]}")
    return out


class FasterWhisperASR:
    """Local Whisper (CTranslate2). CPU works; GPU is much faster. Install: pip install faster-whisper."""

    name = "faster_whisper"

    def __init__(self, model_size: str | None = None):
        try:
            from faster_whisper import WhisperModel
        except ImportError as e:  # pragma: no cover - optional dependency
            raise ASRError("faster-whisper is not installed: pip install -r backend/requirements-asr.txt") from e
        self.model_size = model_size or get_settings().asr_model
        self._model = WhisperModel(self.model_size, device="auto", compute_type="int8")

    def transcribe(self, wav_path: Path, language_hint: str) -> RawTranscript:
        lang = None if language_hint in ("", "auto") else language_hint
        segments, info = self._model.transcribe(str(wav_path), language=lang, vad_filter=True, beam_size=5)
        segs = [
            TranscriptSegment(index=i, text=s.text.strip(), start_ms=int(s.start * 1000), end_ms=int(s.end * 1000))
            for i, s in enumerate(segments)
            if s.text.strip()
        ]
        return RawTranscript(
            source_kind="audio",
            language_hint=info.language or language_hint,
            segments=segs,
            asr_provider=self.name,
            asr_model=self.model_size,
        )


def get_asr() -> ASRProvider:
    choice = get_settings().asr_provider
    if choice == "faster_whisper":
        return FasterWhisperASR()
    raise ASRError(f"ASR provider {choice!r} is not available; audio/video input needs an ASR provider")
