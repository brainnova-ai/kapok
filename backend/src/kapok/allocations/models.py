import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.projects.models import Project
from kapok.users.models import User

# A week's hours: more than one person can put in, but catches typos.
MINUTES_PER_WEEK_MAX = 7 * 24 * 60


class Allocation(IdMixin, TimestampMixin, Base):
    """A reservation ("Reservierung"): time a project is planned to need per week, from
    one day to another (both included), before there are tasks for it. The planning
    counts it as a floor that the project's estimated tasks fill up, so nothing counts
    twice. No link to tasks."""

    __tablename__ = "allocations"

    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True)
    # Empty: someone, not decided yet who.
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    minutes_per_week: Mapped[int]
    starts_on: Mapped[date]
    ends_on: Mapped[date]
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    archived_at: Mapped[datetime | None]

    project: Mapped[Project] = relationship(lazy="raise_on_sql")
    user: Mapped[User | None] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        CheckConstraint(
            f"minutes_per_week BETWEEN 1 AND {MINUTES_PER_WEEK_MAX}",
            name="minutes_per_week_range",
        ),
        CheckConstraint("starts_on <= ends_on", name="dates_in_order"),
    )
