import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.users.models import User

NAME_MAX = 255
LINK_MAX = 2000


class StoredFile(IdMixin, TimestampMixin, Base):
    """An uploaded file: a screenshot pasted into a text, or a file attached to a task.
    Its bytes are in the file storage (storage.py) under its id; this row says what it is
    and who uploaded it."""

    __tablename__ = "files"

    uploaded_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    # Attached to this task (listed there and on its project's Dateien tab); empty for an
    # image in a text, which only the text links.
    task_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id"), index=True)
    # Or the project's own, not any one task's (its Dateien tab, "Projektdateien").
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id"), index=True)
    # A link (e.g. to a file in Google Drive) instead of a file: nothing is stored, it
    # opens there, with the access rights it has there.
    link_url: Mapped[str | None] = mapped_column(String(LINK_MAX))
    # The checked type (see images.sniff), not what the browser claimed.
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int]
    # The name it had on the uploader's computer ("image.png" for a pasted screenshot).
    name: Mapped[str] = mapped_column(String(NAME_MAX))
    archived_at: Mapped[datetime | None]

    uploaded_by: Mapped[User] = relationship(lazy="raise_on_sql")
    task: Mapped[Task | None] = relationship(lazy="raise_on_sql")
    project: Mapped[Project | None] = relationship(lazy="raise_on_sql")
