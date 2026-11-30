"""A customer's logo from their website: the icon the site names for itself (an Apple
touch icon, else the largest PNG icon, else any icon), else `/apple-touch-icon.png` and
`/favicon.ico`. Fetched once when the website is set; the app shows the stored copy.

The server fetches what someone typed in, so only public addresses are allowed (no
internal or local ones, checked again after every redirect), only http(s) on the usual
ports, with short timeouts and size limits. Behind a protocol, so the tests stand in for
the internet."""

import asyncio
import ipaddress
import logging
import socket
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Protocol
from urllib.parse import urljoin, urlsplit

import httpx2

from kapok.files.images import sniff

PAGE_MAX_BYTES = 1024 * 1024
ICON_MAX_BYTES = 1024 * 1024
TIMEOUT_SECONDS = 5
MAX_REDIRECTS = 3
USER_AGENT = "kapok (logo fetcher)"
ICO = "image/x-icon"

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Icon:
    data: bytes
    content_type: str


class FaviconFetcher(Protocol):
    async def fetch(self, website: str) -> Icon | None: ...


def website_url(website: str) -> str | None:
    """The website as a fetchable address ("acme.de" → "https://acme.de"), or None."""
    website = website.strip()
    if "://" not in website:
        website = f"https://{website}"
    parts = urlsplit(website)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    return website


def icon_type(data: bytes) -> str | None:
    """An image kapok can show (not SVG: it can carry scripts), ICO included."""
    if (image := sniff(data)) is not None:
        return image
    return ICO if data[:4] == b"\x00\x00\x01\x00" else None


class _IconLinks(HTMLParser):
    """The `<link rel=…icon…>` of a page, best first."""

    def __init__(self) -> None:
        super().__init__()
        self.found: list[tuple[int, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "link":
            return
        values = {name: value or "" for name, value in attrs}
        rel = values.get("rel", "").lower().split()
        href = values.get("href", "")
        if not href or not ({"icon", "apple-touch-icon"} & set(rel)):
            return
        if href.lower().endswith(".svg") or values.get("type", "") == "image/svg+xml":
            return
        size = max(
            (
                int(width)
                for width, _, _ in (s.partition("x") for s in values.get("sizes", "").split())
                if width.isdigit()
            ),
            default=0,
        )
        rank = 1000 + size if "apple-touch-icon" in rel else size
        self.found.append((rank, href))


def icon_candidates(page: str, base: str) -> list[str]:
    """The icons to try for a page at `base`: the ones it names, best first, then the
    usual places."""
    parser = _IconLinks()
    try:
        parser.feed(page)
    except Exception:  # broken HTML: just the usual places
        parser.found = []
    named = [urljoin(base, href) for _, href in sorted(parser.found, reverse=True)]
    usual = [urljoin(base, "/apple-touch-icon.png"), urljoin(base, "/favicon.ico")]
    return list(dict.fromkeys([*named, *usual]))


async def _addresses(host: str) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


def _public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    return ip.is_global and not ip.is_multicast


class WebFaviconFetcher:
    """Fetches over the internet, public addresses only."""

    async def _allowed(self, url: str) -> bool:
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            return False
        if parts.port not in (None, 80, 443):
            return False
        try:
            addresses = await _addresses(parts.hostname)
        except OSError:
            return False
        return bool(addresses) and all(_public(address) for address in addresses)

    async def _get(
        self, client: httpx2.AsyncClient, url: str, limit: int
    ) -> tuple[str, bytes] | None:
        """The final address and the body (up to `limit` bytes), following a few
        redirects, each to an allowed address; None if anything's off."""
        for _ in range(MAX_REDIRECTS + 1):
            if not await self._allowed(url):
                return None
            async with client.stream("GET", url) as response:
                if response.is_redirect:
                    location = response.headers.get("location")
                    if not location:
                        return None
                    url = urljoin(url, location)
                    continue
                if not response.is_success:
                    return None
                body = b""
                async for chunk in response.aiter_bytes():
                    body += chunk
                    if len(body) > limit:
                        return None
                return url, body
        return None

    async def fetch(self, website: str) -> Icon | None:
        url = website_url(website)
        if url is None:
            return None
        try:
            async with httpx2.AsyncClient(
                timeout=TIMEOUT_SECONDS,
                follow_redirects=False,
                headers={"User-Agent": USER_AGENT},
            ) as client:
                page = await self._get(client, url, PAGE_MAX_BYTES)
                base, html = (page[0], page[1].decode("utf-8", "replace")) if page else (url, "")
                for candidate in icon_candidates(html, base)[:6]:
                    got = await self._get(client, candidate, ICON_MAX_BYTES)
                    if got is None:
                        continue
                    content_type = icon_type(got[1])
                    if content_type is not None:
                        return Icon(got[1], content_type)
        except httpx2.HTTPError:
            log.info("Couldn't fetch the logo of %s", url)
        return None


# Tests stand in for the internet here (use_fetcher).
_override: FaviconFetcher | None = None


def use_fetcher(fetcher: FaviconFetcher | None) -> None:
    global _override
    _override = fetcher


def get_fetcher() -> FaviconFetcher:
    return _override if _override is not None else WebFaviconFetcher()
