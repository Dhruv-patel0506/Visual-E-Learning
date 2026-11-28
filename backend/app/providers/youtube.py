"""YouTube discovery via the official YouTube Data API v3 (needs VEL_YOUTUBE_API_KEY).

Only metadata is used (title, channel, description, id); videos are embedded, never downloaded.
Teacher's favourite channels are searched first when that feature is on.
"""
from __future__ import annotations

import logging
import re

import httpx

from ..pipeline.contracts import Video

log = logging.getLogger(__name__)
API = "https://www.googleapis.com/youtube/v3"
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
CHANNEL_ID = re.compile(r"^UC[A-Za-z0-9_-]{22}$")


class YouTube:
    def __init__(self, api_key: str, client: httpx.Client | None = None):
        self.key = api_key
        self.client = client or httpx.Client(timeout=15.0)
        self._channels: dict[str, str | None] = {}

    def _get(self, path: str, **params) -> dict:
        r = self.client.get(f"{API}/{path}", params={**params, "key": self.key})
        r.raise_for_status()
        return r.json()

    def channel_id(self, ref: str) -> str | None:
        """Accepts a channel id, @handle, or channel URL."""
        ref = ref.strip().rstrip("/")
        if ref not in self._channels:
            tail = ref.rsplit("/", 1)[-1]
            if CHANNEL_ID.match(tail):
                self._channels[ref] = tail
            else:
                try:
                    items = self._get("channels", part="id", forHandle="@" + tail.lstrip("@")).get("items", [])
                    self._channels[ref] = items[0]["id"] if items else None
                except httpx.HTTPError as e:
                    log.warning("YouTube channel lookup failed for %r: %s", ref, e)
                    self._channels[ref] = None
        return self._channels[ref]

    def search(self, query: str, *, channel: str | None = None, limit: int = 2) -> list[Video]:
        params = dict(part="snippet", type="video", q=query, maxResults=limit, safeSearch="strict",
                      videoEmbeddable="true", relevanceLanguage="en")
        if channel:
            params["channelId"] = channel
        try:
            items = self._get("search", **params).get("items", [])
        except httpx.HTTPError as e:
            log.warning("YouTube search failed for %r: %s", query, e)
            return []
        out = []
        for it in items:
            vid, sn = it.get("id", {}).get("videoId", ""), it.get("snippet", {})
            if VIDEO_ID.match(vid):
                out.append(Video(video_id=vid, title=sn.get("title", "")[:200], channel=sn.get("channelTitle", ""),
                                 url=f"https://www.youtube.com/watch?v={vid}", description=sn.get("description", "")[:300],
                                 from_favourite=bool(channel)))
        return out

    def for_topic(self, query: str, favourites: list[str], limit: int = 2) -> list[Video]:
        found: list[Video] = []
        for ref in favourites:
            cid = self.channel_id(ref)
            if cid and len(found) < limit:
                found += self.search(query, channel=cid, limit=1)
        if len(found) < limit:
            seen = {v.video_id for v in found}
            found += [v for v in self.search(query, limit=limit) if v.video_id not in seen]
        return found[:limit]
