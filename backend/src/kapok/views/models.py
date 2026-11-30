import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import CheckConstraint, Enum, ForeignKey, Index, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.users.models import enum_values


class ViewPage(StrEnum):
    """The task list a saved view belongs to."""

    PROJECT = "project"
    MY_WORK = "my_work"


class SavedView(IdMixin, TimestampMixin, Base):
    """A person's named filter combination for a task list ("Favoriten" in the app): the
    list's URL filters, to open again with one click. Only its owner sees it."""

    __tablename__ = "saved_views"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    page: Mapped[ViewPage] = mapped_column(
        Enum(ViewPage, name="view_page", values_callable=enum_values)
    )
    # The project whose list it is; set exactly for page "project".
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id"))
    name: Mapped[str] = mapped_column(String(100))
    # The list's filters as in its URL (see schemas.ViewFilters).
    filters: Mapped[dict[str, Any]] = mapped_column(JSONB)
    archived_at: Mapped[datetime | None]

    project: Mapped[Project | None] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        CheckConstraint(
            "(page = 'project') = (project_id IS NOT NULL)", name="project_for_project_page"
        ),
        # One name per person and list (archived ones aside); my_work has no project, so
        # NULLs count as equal. Lookups by person go through it too.
        Index(
            "uq_saved_views_name",
            "user_id",
            "page",
            "project_id",
            func.lower(name),
            unique=True,
            postgresql_where=text("archived_at IS NULL"),
            postgresql_nulls_not_distinct=True,
        ),
    )


class FavoriteTask(IdMixin, TimestampMixin, Base):
    """A task (or subtask) a person starred, to find it again on their Favoriten page.
    Only its owner sees it; unstarring archives it."""

    __tablename__ = "favorite_tasks"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id"))
    archived_at: Mapped[datetime | None]

    task: Mapped[Task] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        # One star per person and task (archived ones aside); lookups by person use it.
        Index(
            "uq_favorite_tasks_user_id_task_id",
            "user_id",
            "task_id",
            unique=True,
            postgresql_where=text("archived_at IS NULL"),
        ),
    )
