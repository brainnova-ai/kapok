"""Serves the built frontend (STATIC_DIR) in production, so one container answers both
the app and its API. Local development uses Vite's dev server instead."""

from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.exception_handlers import http_exception_handler
from fastapi.responses import FileResponse
from starlette.exceptions import HTTPException

# Vite puts content-hashed files here, so a cached copy never goes stale.
ASSETS_PREFIX = "assets/"


def is_api_path(path: str) -> bool:
    return path == "/api" or path.startswith("/api/")


def serve_frontend(app: FastAPI, directory: Path) -> None:
    """Paths no route answers get the file of that name from `directory`, or index.html so
    the frontend's router can show the page (SPA routing). Paths under /api keep their
    normal 404, and existing routes are untouched because this only handles 404s."""
    root = directory.resolve()
    index = root / "index.html"

    async def not_found(request: Request, error: Exception) -> Response:
        assert isinstance(error, HTTPException)  # handlers by status code only get these
        path = request.url.path
        relative = path.lstrip("/")
        if is_api_path(path) or request.method not in ("GET", "HEAD"):
            return await http_exception_handler(request, error)

        file = (root / relative).resolve()
        if relative and file.is_relative_to(root) and file.is_file():
            if relative.startswith(ASSETS_PREFIX):
                cache = "public, max-age=31536000, immutable"
            else:
                cache = "no-cache"
            return FileResponse(file, headers={"Cache-Control": cache})
        if relative.startswith(ASSETS_PREFIX):
            # A missing script must not come back as HTML (an old tab after a deploy).
            return await http_exception_handler(request, error)
        # index.html links the current assets, so browsers must check for a new one.
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    app.add_exception_handler(404, not_found)
