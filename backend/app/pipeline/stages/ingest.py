"""Stage 1 — ingest. Accepts exactly one of: transcript file/text, audio, video, or topic names."""
from __future__ import annotations

import json
import re
from pathlib import Path

from ...providers.asr import extract_audio, get_asr
from ..contracts import RawTranscript, TranscriptSegment

TRANSCRIPT_EXT = {".txt", ".md", ".srt", ".vtt", ".json"}
AUDIO_EXT = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus", ".wma"}
VIDEO_EXT = {".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v", ".wmv"}

_TS = re.compile(r"(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})")
_SENT = re.compile(r"(?<=[.!?।॥])\s+")


def kind_for_path(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in TRANSCRIPT_EXT:
        return "transcript"
    if ext in AUDIO_EXT:
        return "audio"
    if ext in VIDEO_EXT:
        return "video"
    raise ValueError(f"Unsupported file type {ext!r}")


def _ms(m: re.Match[str]) -> int:
    h, mi, s, frac = m.groups()
    return ((int(h) * 60 + int(mi)) * 60 + int(s)) * 1000 + int(frac.ljust(3, "0")[:3])


def parse_subtitles(text: str) -> list[TranscriptSegment]:
    """SRT / WebVTT cue parser."""
    segs: list[TranscriptSegment] = []
    for block in re.split(r"\n\s*\n", text.replace("\r", "")):
        lines = [ln for ln in block.strip().split("\n") if ln.strip()]
        ts_line = next((ln for ln in lines if "-->" in ln), None)
        if not ts_line:
            continue
        times = _TS.findall(ts_line) and list(_TS.finditer(ts_line))
        body = " ".join(ln for ln in lines[lines.index(ts_line) + 1 :]).strip()
        body = re.sub(r"<[^>]+>", "", body)
        if not body:
            continue
        segs.append(TranscriptSegment(
            index=len(segs), text=body,
            start_ms=_ms(times[0]) if times else None,
            end_ms=_ms(times[1]) if times and len(times) > 1 else None,
        ))
    return segs


def split_plain_text(text: str, sentences_per_segment: int = 3) -> list[TranscriptSegment]:
    """Untimed transcripts: paragraphs first, long paragraphs split into sentence groups."""
    segs: list[TranscriptSegment] = []
    for para in re.split(r"\n\s*\n|\n", text):
        para = para.strip()
        if not para:
            continue
        sents = [s for s in _SENT.split(para) if s.strip()]
        for i in range(0, len(sents), sentences_per_segment):
            segs.append(TranscriptSegment(index=len(segs), text=" ".join(sents[i : i + sentences_per_segment])))
    return segs


def parse_json_transcript(text: str) -> list[TranscriptSegment]:
    data = json.loads(text)
    items = data.get("segments", data) if isinstance(data, dict) else data
    segs = []
    for it in items:
        if isinstance(it, str):
            segs.append(TranscriptSegment(index=len(segs), text=it))
        else:
            t = (it.get("text") or "").strip()
            if t:
                st, en = it.get("start"), it.get("end")
                segs.append(TranscriptSegment(
                    index=len(segs), text=t, speaker=it.get("speaker"),
                    start_ms=int(float(st) * 1000) if st is not None else it.get("start_ms"),
                    end_ms=int(float(en) * 1000) if en is not None else it.get("end_ms"),
                ))
    return segs


def parse_topics(text: str) -> list[TranscriptSegment]:
    topics = [re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", ln).strip() for ln in re.split(r"[\n;]", text)]
    return [TranscriptSegment(index=i, text=t) for i, t in enumerate(t for t in topics if t)]


def ingest(*, kind: str, text: str | None, path: Path | None, language_hint: str, work_dir: Path) -> RawTranscript:
    if kind == "topics":
        segs = parse_topics(text or (path.read_text("utf-8") if path else ""))
        if not segs:
            raise ValueError("No topic names supplied")
        return RawTranscript(source_kind="topics", language_hint=language_hint, segments=segs)

    if kind == "transcript":
        if text is None and path is None:
            raise ValueError("Transcript text or file required")
        raw = text if text is not None else path.read_text("utf-8", errors="replace")
        suffix = path.suffix.lower() if path else ".txt"
        if suffix in (".srt", ".vtt") or "-->" in raw[:2000]:
            segs = parse_subtitles(raw)
        elif suffix == ".json":
            segs = parse_json_transcript(raw)
        else:
            segs = split_plain_text(raw)
        if not segs:
            raise ValueError("Transcript is empty after parsing")
        return RawTranscript(source_kind="transcript", language_hint=language_hint, segments=segs)

    if kind in ("audio", "video"):
        if path is None:
            raise ValueError(f"{kind} input requires an uploaded file")
        wav = extract_audio(path, work_dir)
        rt = get_asr().transcribe(wav, language_hint)
        rt.source_kind = kind
        return rt

    raise ValueError(f"Unknown input kind {kind!r}")
