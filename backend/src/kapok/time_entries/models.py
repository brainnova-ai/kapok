import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.customers.models import Customer
from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.users.models import User


class TimeEntry(IdMixin, TimestampMixin, Base):
    """Time someone spent on a task: from the timer (started_at/ended_at) or typed in."""

    __tablename__ = "time_entries"

    # active_history: billing/guard.py needs the old task and day of an entry that moves.
    task_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tasks.id"), index=True, active_history=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    # The day the time counts for in reports and the timesheet (app time zone).
    work_date: Mapped[date] = mapped_column(index=True, active_history=True)
    # Empty while the timer runs; always whole minutes.
    duration_minutes: Mapped[int | None]
    # Set for timer entries only; manual entries have just a date and a duration.
    started_at: Mapped[datetime | None]
    ended_at: Mapped[datetime | None]
    # Copied from the task and project when the entry is saved, so later changes to
    # rates or billable defaults don't rewrite past hours.
    billable: Mapped[bool]
    # Through what it was entered: empty for the app, "claude" for the MCP tools.
    via: Mapped[str | None] = mapped_column(String(20))
    hourly_rate_cents: Mapped[int | None]
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    # Booked from an appointment in the person's Google Calendar: its id (marks it as
    # booked) and, for a repeating one, the series' (its next occurrence suggests the
    # same task). Google's ids are up to 1024 characters.
    calendar_event_id: Mapped[str | None] = mapped_column(String(1024))
    calendar_series_id: Mapped[str | None] = mapped_column(String(1024))
    archived_at: Mapped[datetime | None]

    task: Mapped[Task] = relationship(lazy="raise_on_sql")
    user: Mapped[User] = relationship(lazy="raise_on_sql")
    # Whether the customer's month is invoiced and locked (billing); filled in by the
    # entry queries, not stored here.
    locked = False

    __table_args__ = (
        CheckConstraint("duration_minutes >= 0", name="duration_not_negative"),
        CheckConstraint("hourly_rate_cents >= 0", name="rate_not_negative"),
        # A running entry (no duration yet) always comes from the timer.
        CheckConstraint(
            "duration_minutes IS NOT NULL OR (started_at IS NOT NULL AND ended_at IS NULL)",
            name="running_has_start",
        ),
        # One running timer per user.
        Index(
            "uq_time_entries_running_user",
            "user_id",
            unique=True,
            postgresql_where=text("duration_minutes IS NULL"),
        ),
    )

    @property
    def running(self) -> bool:
        return self.duration_minutes is None

    @property
    def project(self) -> Project:
        return self.task.project

    @property
    def customer(self) -> Customer:
        customer = self.task.project.customer
        assert customer is not None  # no time on templates, the only projects without one
        return customer
