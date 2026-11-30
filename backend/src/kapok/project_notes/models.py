import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String, Text, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.users.models import User

TITLE_MAX = 200


class ProjectNote(IdMixin, TimestampMixin, Base):
    """One note on a project's "Notizen" tab (links to documents, contacts, agreements):
    each its own entry, so they don't run together into one long text."""

    __tablename__ = "project_notes"

    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True)
    # May be empty; the tab shows "Ohne Titel" then.
    title: Mapped[str] = mapped_column(String(TITLE_MAX), default="", server_default="")
    body_md: Mapped[str] = mapped_column(Text, default="", server_default="")
    # Empty for the notes moved from the old single text (nobody wrote them as such).
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    # Shown at the top, before the newest (access, contacts and the like).
    pinned: Mapped[bool] = mapped_column(default=False, server_default=false())
    archived_at: Mapped[datetime | None]

    created_by: Mapped[User | None] = relationship(lazy="raise_on_sql")
