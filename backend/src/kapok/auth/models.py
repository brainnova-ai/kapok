import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from kapok.db.base import Base, IdMixin, TimestampMixin


class UserSession(IdMixin, TimestampMixin, Base):
    """A browser signed in with Google. The cookie holds the secret, the table only its
    hash. Signing out deletes the row (a session is no record worth archiving)."""

    __tablename__ = "user_sessions"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    # SHA-256 of the cookie's secret, hex.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    # Moves forward while the browser is used, so only an unused session runs out.
    expires_at: Mapped[datetime]
