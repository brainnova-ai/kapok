import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from kapok.db.base import Base, IdMixin, TimestampMixin


class OAuthClient(IdMixin, TimestampMixin, Base):
    """An app that may ask people for access to Claude's endpoint (claude.ai, Claude Code),
    registered by the app itself (RFC 7591). Only Claude's redirect addresses are taken
    (oauth/service.py), so registering gives nobody else a way in."""

    __tablename__ = "oauth_clients"

    # The id the app sends; public, so not a secret.
    client_id: Mapped[str] = mapped_column(String(64), unique=True)
    # What the app calls itself, e.g. "Claude"; shown when asking and on the token.
    name: Mapped[str] = mapped_column(String(100))
    redirect_uris: Mapped[list[str]] = mapped_column(JSONB)


class OAuthCode(IdMixin, TimestampMixin, Base):
    """An authorization code: someone allowed the app access; the app trades it for a
    token once, within minutes, proving with PKCE that it started the request. Only a
    hash is stored."""

    __tablename__ = "oauth_codes"

    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    client_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("oauth_clients.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    redirect_uri: Mapped[str] = mapped_column(String(500))
    # S256 of the app's verifier (base64url, unpadded).
    code_challenge: Mapped[str] = mapped_column(String(128))
    expires_at: Mapped[datetime]
    used_at: Mapped[datetime | None]
