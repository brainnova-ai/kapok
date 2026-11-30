import uuid
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.tasks.models import Task
from kapok.users.models import User, enum_values


class FeedbackKind(StrEnum):
    QUESTION = "question"
    CHANGE = "change"
    BUG = "bug"
    PRAISE = "praise"


class FeedbackItem(IdMixin, TimestampMixin, Base):
    """Feedback on kapok itself, given in its comment mode. Each one is a task (in the
    project "kapok Feedback"); this row keeps what kind it is and where it was given."""

    __tablename__ = "feedback_items"

    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id"), unique=True)
    kind: Mapped[FeedbackKind] = mapped_column(
        Enum(FeedbackKind, name="feedback_kind", values_callable=enum_values)
    )
    # The app page it was given on (path and query, e.g. "/timesheet?week=2026-W45").
    page_path: Mapped[str] = mapped_column(String(500))
    # The area picked on that page (its data-feedback key and visible label); empty for
    # general feedback.
    element_key: Mapped[str | None] = mapped_column(String(100))
    element_label: Mapped[str | None] = mapped_column(String(200))
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))

    task: Mapped[Task] = relationship(lazy="raise_on_sql")
    created_by: Mapped[User] = relationship(lazy="raise_on_sql")
