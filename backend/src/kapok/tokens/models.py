import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from kapok.db.base import Base, IdMixin, TimestampMixin


class ApiToken(IdMixin, TimestampMixin, Base):
    """A personal access token: lets Claude (through the MCP endpoint) act as its owner.
    Only a hash is stored; the token itself is shown once, when it's created. Revoking
    archives it.

    A connection made by signing in from Claude (oauth/) is one too: its access token
    runs out after an hour (`expires_at`) and Claude gets a new one with the refresh
    token, which changes each time. Revoking ends the connection."""

    __tablename__ = "api_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    # What the person calls it, e.g. "Claude Code Laptop"; for a sign-in, the app's name.
    name: Mapped[str] = mapped_column(String(100))
    # SHA-256 of the token, hex.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    last_used_at: Mapped[datetime | None]
    archived_at: Mapped[datetime | None]
    # Only for a connection made by signing in (oauth/): the app, when the access token
    # runs out, and the refresh token's hash.
    oauth_client_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("oauth_clients.id"), index=True
    )
    expires_at: Mapped[datetime | None]
    refresh_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
