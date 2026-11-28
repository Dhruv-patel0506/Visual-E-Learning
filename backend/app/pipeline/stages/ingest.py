"""Stage 1 — ingest. Accepts exactly one of: transcript file/text, audio, video, or topic names.

Handles the formats real classrooms produce: Microsoft Teams / Zoom WebVTT (with <v Speaker> voice tags),
SRT, "Speaker: text" plain-text exports, JSON segment lists, and audio/video via ASR.
Consecutive cues from the same speaker are merged into speaker turns.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from ...providers.asr import extract_audio, get_asr
from ..contracts import RawTranscript, TranscriptSegment

TRANSCRIPT_EXT = {".txt", ".md", ".srt", ".vtt", ".json"}
AUDIO_EXT = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus", ".wma"}
VIDEO_EXT = {".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v", ".wmv"}

_TS = re.compile(r"(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})|(\d{1,2}):(\d{2})[.,](\d{1,3})")
_VOICE = re.compile(r"<v(?:\.[^ >]+)?\s+([^>]+)>")
_SPEAKER_LINE = re.compile(r"^\s*([^\W\d][\w .'\-]{1,48}?)\s*:\s+(.+)$")
_SENT = re.compile(r"(?<=[.!?।॥])\s+")
MAX_TURN_CHARS = 900
MAX_TURN_GAP_MS = 20_000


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
    g = m.groups()
    if g[0] is not None:
        h, mi, s, frac = g[0:4]
    else:
        h, (mi, s, frac) = "0", g[4:7]
    return ((int(h) * 60 + int(mi)) * 60 + int(s)) * 1000 + int(frac.ljust(3, "0")[:3])


def _clean_text(t: str) -> str:
    t = t.replace("�", "")  # truncated multibyte characters from some exporters
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", t)).strip()


def merge_turns(segs: list[TranscriptSegment]) -> list[TranscriptSegment]:
    """Merge consecutive cues by the same speaker (bounded length and time gap)."""
    out: list[TranscriptSegment] = []
    for s in segs:
        prev = out[-1] if out else None
        gap_ok = prev is None or prev.end_ms is None or s.start_ms is None or s.start_ms - prev.end_ms <= MAX_TURN_GAP_MS
        if prev and prev.speaker == s.speaker and gap_ok and len(prev.text) + len(s.text) < MAX_TURN_CHARS:
            prev.text = f"{prev.text} {s.text}"
            prev.end_ms = s.end_ms if s.end_ms is not None else prev.end_ms
        else:
            out.append(s.model_copy())
    for i, s in enumerate(out):
        s.index = i
    return out


def parse_subtitles(text: str) -> list[TranscriptSegment]:
    """SRT / WebVTT cue parser (keeps <v Speaker> names)."""
    segs: list[TranscriptSegment] = []
    for block in re.split(r"\n\s*\n", text.replace("\r", "")):
        lines = [ln for ln in block.strip().split("\n") if ln.strip()]
        ts_line = next((ln for ln in lines if "-->" in ln), None)
        if not ts_line:
            continue
        times = list(_TS.finditer(ts_line))
        raw_body = " ".join(lines[lines.index(ts_line) + 1 :])
        vm = _VOICE.search(raw_body)
        body = _clean_text(raw_body)
        if not body:
            continue
        segs.append(TranscriptSegment(
            index=len(segs), text=body, speaker=vm.group(1).strip() if vm else None,
            start_ms=_ms(times[0]) if times else None,
            end_ms=_ms(times[1]) if len(times) > 1 else None,
        ))
    return merge_turns(segs)


def parse_speaker_text(text: str) -> list[TranscriptSegment] | None:
    """'Name: utterance' exports (Teams .txt). Returns None if the text is not in that shape."""
    blocks = [b.strip() for b in re.split(r"\n\s*\n|\n(?=[^\W\d][\w .'\-]{1,48}:\s)", text) if b.strip()]
    if not blocks:
        return None
    parsed = [_SPEAKER_LINE.match(b.replace("\n", " ")) for b in blocks]
    if sum(1 for p in parsed if p) < max(2, int(0.6 * len(blocks))):
        return None
    segs = []
    for p, b in zip(parsed, blocks):
        if p:
            body = _clean_text(p.group(2))
            if body:
                segs.append(TranscriptSegment(index=len(segs), text=body, speaker=p.group(1).strip()))
        elif segs:  # continuation line
            segs[-1].text += " " + _clean_text(b)
    return merge_turns(segs)


def split_plain_text(text: str, sentences_per_segment: int = 3) -> list[TranscriptSegment]:
    """Untimed transcripts: paragraphs first, long paragraphs split into sentence groups."""
    segs: list[TranscriptSegment] = []
    for para in re.split(r"\n\s*\n|\n", text):
        para = _clean_text(para)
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
    return merge_turns(segs)


def parse_topics(text: str) -> list[TranscriptSegment]:
    topics = [re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", ln).strip() for ln in re.split(r"[\n;]", text)]
    return [TranscriptSegment(index=i, text=t) for i, t in enumerate(t for t in topics if t)]


def parse_transcript_text(raw: str, suffix: str = ".txt") -> list[TranscriptSegment]:
    raw = raw.lstrip("﻿")
    if suffix in (".srt", ".vtt") or raw.startswith("WEBVTT") or "-->" in raw[:3000]:
        return parse_subtitles(raw)
    if suffix == ".json":
        return parse_json_transcript(raw)
    return parse_speaker_text(raw) or split_plain_text(raw)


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
        segs = parse_transcript_text(raw, path.suffix.lower() if path else ".txt")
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
