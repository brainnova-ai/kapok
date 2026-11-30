"""Changes only from this app's own pages. The session cookie is SameSite=Lax, but other
subdomains of the same domain count as the same site, so a change must also name this host in
the browser's Origin header. Covers every /api route in one place, signed in or not
(signing out, say); Claude's endpoint has its own tokens and host check."""

from urllib.parse import urlsplit

from fastapi import status
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

FOREIGN_ORIGIN = "auth_origin_invalid"

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# Not for browsers and without cookies: Claude's endpoint, and the OAuth endpoints Claude's
# servers and Claude Code call (oauth/).
UNCHECKED = ("/api/mcp", "/api/oauth/register", "/api/oauth/token")


def is_foreign_change(method: str, path: str, headers: Headers) -> bool:
    """True for a change to the API that another site's page sent. Requests without an
    Origin don't come from a page (curl, the tests)."""
    if method in SAFE_METHODS or not path.startswith("/api/") or path.startswith(UNCHECKED):
        return False
    origin = headers.get("origin")
    return origin is not None and urlsplit(origin).netloc != headers.get("host")


class SameOriginChanges:
    """Answers a foreign change with 403 `auth_origin_invalid` before any route runs."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and is_foreign_change(
            scope["method"], scope["path"], Headers(scope=scope)
        ):
            response = JSONResponse(
                {"detail": {"code": FOREIGN_ORIGIN}}, status_code=status.HTTP_403_FORBIDDEN
            )
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)
