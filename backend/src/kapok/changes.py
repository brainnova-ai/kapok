"""Through what a change is made, for the history: None for the app itself, "claude" for
the MCP tools, "github" for the GitHub webhook. Set for the duration of one action; the
services read it when they write."""

from collections.abc import Generator
from contextlib import contextmanager
from contextvars import ContextVar

CLAUDE = "claude"
GITHUB = "github"

change_via: ContextVar[str | None] = ContextVar("change_via", default=None)


@contextmanager
def made_via(source: str) -> Generator[None]:
    """Changes made inside this block are marked as made through `source`."""
    reset = change_via.set(source)
    try:
        yield
    finally:
        change_via.reset(reset)
