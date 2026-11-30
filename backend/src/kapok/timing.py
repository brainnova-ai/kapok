"""How long each API request took, one log line each (logger `kapok.requests`), so
slow endpoints show in Grafana. Only the route's pattern (`/api/tasks/{task_id}`), method,
status and milliseconds: no ids, query strings or bodies."""

import logging
import time

from starlette.routing import BaseRoute
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger("kapok.requests")

# Not timed: the live-update stream stays open for as long as a page does, and health
# checks run every few seconds from the container and the uptime check.
UNTIMED = ("/api/events", "/api/health")


def route_pattern(scope: Scope) -> str:
    """The matched route's pattern, or "(no route)" when none matched (a 404)."""
    route = scope.get("route")
    if isinstance(route, BaseRoute):
        pattern = getattr(route, "path_format", None)
        if isinstance(pattern, str):
            # FastAPI leaves the outermost router's prefix out of the pattern: /api.
            return pattern if pattern.startswith("/api/") else f"/api{pattern}"
    return "(no route)"


class RequestTiming:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path: str = scope.get("path", "")
        if scope["type"] != "http" or not path.startswith("/api/") or path.startswith(UNTIMED):
            await self.app(scope, receive, send)
            return

        status = 500  # unless a response starts
        start = time.perf_counter()

        async def timed_send(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
            await send(message)

        try:
            await self.app(scope, receive, timed_send)
        finally:
            milliseconds = round((time.perf_counter() - start) * 1000)
            method: str = scope["method"]
            route = route_pattern(scope)
            logger.info(
                "%s %s %d %d ms",
                method,
                route,
                status,
                milliseconds,
                extra={
                    "fields": {
                        "method": method,
                        "route": route,
                        "status": status,
                        "duration_ms": milliseconds,
                    }
                },
            )
