"""Web scraper tool: polite, safe fetching of public pages + main-text extraction, cached in WebDocument.

- Only http(s); refuses private / loopback / link-local addresses (SSRF protection), re-checked on redirects.
- Honours robots.txt for our user agent, per-host rate limit, size and content-type limits.
- Extracts readable main text (headings, paragraphs, lists, tables, code) without third-party parsers.
Discovery (which URLs to scrape) is separate: Claude web search, Wikipedia search, or teacher-supplied URLs.
"""
from __future__ import annotations

import hashlib
import ipaddress
import logging
import re
import socket
import threading
import time
from dataclasses import dataclass
from html import unescape
from html.parser import HTMLParser
import urllib.request
from urllib import robotparser
from urllib.parse import quote, urljoin, urlparse

import httpx

log = logging.getLogger(__name__)
USER_AGENT = "VisualELearningBot/0.2 (+educational research; respects robots.txt)"
MAX_BYTES = 3 * 1024 * 1024
MAX_TEXT_CHARS = 60_000
TIMEOUT = 20.0


class ScrapeError(RuntimeError):
    pass


@dataclass
class Page:
    url: str
    final_url: str
    title: str
    text: str
    sha256: str


# ------------------------------------------------------------------------------ safety
def _host_is_public(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as e:
        raise ScrapeError(f"DNS lookup failed for {host}") from e
    return all(_ip_is_public(info[4][0]) for info in infos)


def _ip_is_public(ip: str) -> bool:
    a = ipaddress.ip_address(ip)
    return not (a.is_private or a.is_loopback or a.is_link_local or a.is_reserved or a.is_multicast or a.is_unspecified)


def check_connected_peer(r: httpx.Response) -> None:
    """DNS-rebinding guard: the address we actually connected to must be public too.
    shortcut: skipped when traffic goes through an HTTP proxy (the proxy resolves DNS); harden the proxy if used."""
    stream = r.extensions.get("network_stream")
    peer = stream.get_extra_info("server_addr") if stream else None
    if peer and not urllib.request.getproxies() and not _ip_is_public(peer[0]):
        raise ScrapeError(f"Refusing private/internal address {peer[0]}")


def check_url(url: str) -> str:
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise ScrapeError(f"Refusing non-web URL {url!r}")
    if p.username or p.password:
        raise ScrapeError("Refusing URL with credentials")
    if not _host_is_public(p.hostname):
        raise ScrapeError(f"Refusing private/internal address {p.hostname}")
    return url


# ------------------------------------------------------------------------------ extraction
class _MainText(HTMLParser):
    SKIP = {"script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg", "iframe", "button",
            "select", "template"}
    BLOCK = {"p", "div", "section", "article", "main", "li", "tr", "br", "h1", "h2", "h3", "h4", "h5", "h6",
             "pre", "blockquote", "dd", "dt", "figcaption", "table", "ul", "ol"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.parts: list[str] = []
        self.title = ""
        self._in_title = False
        self._noise_depth = 0
        self._stack: list[bool] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        noisy = bool(re.search(r"(cookie|banner|sidebar|advert|promo|newsletter|share|comment|breadcrumb|menu|popup)",
                               f"{a.get('class', '')} {a.get('id', '')}", re.I))
        if tag in self.SKIP or a.get("aria-hidden") == "true" or a.get("hidden") is not None:
            self.skip_depth += 1
        if tag not in ("br", "img", "hr", "meta", "link", "input"):
            self._stack.append(noisy)
            self._noise_depth += noisy
        if tag == "title":
            self._in_title = True
        if tag in self.BLOCK:
            self.parts.append("\n")
        if tag in ("h1", "h2", "h3"):
            self.parts.append("## ")
        if tag == "li":
            self.parts.append("- ")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip_depth:
            self.skip_depth -= 1
        if tag not in ("br", "img", "hr", "meta", "link", "input") and self._stack:
            self._noise_depth -= self._stack.pop()
        if tag == "title":
            self._in_title = False
        if tag in self.BLOCK:
            self.parts.append("\n")
        if tag in ("td", "th"):
            self.parts.append(" | ")

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif not self.skip_depth and not self._noise_depth:
            self.parts.append(data)


def extract_main_text(html: str) -> tuple[str, str]:
    p = _MainText()
    try:
        p.feed(html)
        p.close()
    except Exception:  # noqa: BLE001 - malformed html: keep what we have
        pass
    lines = [re.sub(r"[ \t ]+", " ", ln).strip() for ln in "".join(p.parts).split("\n")]
    lines = [ln for ln in lines if ln and ln not in ("-", "##", "|")]
    out, seen = [], set()
    for ln in lines:  # drop exact duplicate boilerplate lines
        if len(ln) < 80 and ln in seen:
            continue
        seen.add(ln)
        out.append(ln)
    text = "\n".join(out)
    return unescape(p.title).strip(), text[:MAX_TEXT_CHARS]


# ------------------------------------------------------------------------------ fetching
class Scraper:
    def __init__(self, min_interval_s: float = 1.0):
        self.min_interval_s = min_interval_s
        self._last: dict[str, float] = {}
        self._robots: dict[str, robotparser.RobotFileParser | None] = {}
        self._lock = threading.Lock()
        self.client = httpx.Client(headers={"User-Agent": USER_AGENT, "Accept": "text/html,text/plain;q=0.9"},
                                   timeout=TIMEOUT, follow_redirects=False)

    def _allowed_by_robots(self, url: str) -> bool:
        p = urlparse(url)
        base = f"{p.scheme}://{p.netloc}"
        if base not in self._robots:
            rp = robotparser.RobotFileParser()
            try:
                r = self.client.get(base + "/robots.txt")
                rp.parse(r.text.splitlines() if r.status_code == 200 else [])
                self._robots[base] = rp
            except httpx.HTTPError:
                self._robots[base] = None  # unreachable robots.txt => allowed (standard behaviour)
        rp = self._robots[base]
        return True if rp is None else rp.can_fetch(USER_AGENT, url)

    def _throttle(self, host: str) -> None:
        with self._lock:
            wait = self._last.get(host, 0) + self.min_interval_s - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self._last[host] = time.monotonic()

    def fetch(self, url: str) -> Page:
        current = check_url(url)
        for _ in range(5):  # manual redirects so every hop is SSRF-checked
            if not self._allowed_by_robots(current):
                raise ScrapeError("Disallowed by robots.txt")
            self._throttle(urlparse(current).hostname or "")
            with self.client.stream("GET", current) as r:
                check_connected_peer(r)
                if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                    current = check_url(urljoin(current, r.headers["location"]))
                    continue
                if r.status_code != 200:
                    raise ScrapeError(f"HTTP {r.status_code}")
                ctype = r.headers.get("content-type", "")
                if not ("html" in ctype or ctype.startswith("text/")):
                    raise ScrapeError(f"Unsupported content type {ctype or 'unknown'}")
                body = bytearray()
                for chunk in r.iter_bytes():
                    body += chunk
                    if len(body) > MAX_BYTES:
                        break
                html = bytes(body).decode(r.encoding or "utf-8", errors="replace")
            title, text = extract_main_text(html) if "html" in ctype else ("", html[:MAX_TEXT_CHARS])
            if len(text) < 200:
                raise ScrapeError("Page has too little readable text")
            return Page(url=url, final_url=current, title=title or current, text=text,
                        sha256=hashlib.sha256(text.encode()).hexdigest())
        raise ScrapeError("Too many redirects")


# ------------------------------------------------------------------------------ discovery without an LLM
def wikipedia_search(query: str, limit: int = 2, lang: str = "en") -> list[dict[str, str]]:
    """Free discovery for the offline path: Wikipedia search API -> article URLs."""
    url = (f"https://{lang}.wikipedia.org/w/api.php?action=opensearch&format=json&namespace=0&limit={limit}"
           f"&search={quote(query)}")
    try:
        r = httpx.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
        r.raise_for_status()
        data = r.json()
        return [{"title": t, "url": u} for t, u in zip(data[1], data[3])]
    except (httpx.HTTPError, ValueError, IndexError) as e:
        log.warning("Wikipedia search failed for %r: %s", query, e)
        return []
