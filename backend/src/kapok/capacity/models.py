import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import CheckConstraint, Enum, ForeignKey, Index, Integer, String, text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.users.models import User, enum_values


class WorkSchedule(IdMixin, TimestampMixin, Base):
    """Someone's working hours per weekday from `valid_from` on, until a later version
    takes over. Versions keep past weeks right when hours change."""

    __tablename__ = "work_schedules"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    valid_from: Mapped[date]
    # Minutes per weekday, Monday first.
    weekday_minutes: Mapped[list[int]] = mapped_column(ARRAY(Integer))
    archived_at: Mapped[datetime | None]

    user: Mapped[User] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        CheckConstraint(
            "cardinality(weekday_minutes) = 7 "
            "AND 0 <= ALL (weekday_minutes) AND 1440 >= ALL (weekday_minutes)",
            name="weekday_minutes_valid",
        ),
        # One version per day and person (an archived one makes room again).
        Index(
            "uq_work_schedules_user_id_valid_from",
            "user_id",
            "valid_from",
            unique=True,
            postgresql_where=text("archived_at IS NULL"),
        ),
    )


class AbsenceKind(StrEnum):
    VACATION = "vacation"
    SICK = "sick"
    OTHER = "other"


class Absence(IdMixin, TimestampMixin, Base):
    """Days someone doesn't work (both days included). Approval happens elsewhere; this
    only records them, so capacity is right."""

    __tablename__ = "absences"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[AbsenceKind] = mapped_column(
        Enum(AbsenceKind, name="absence_kind", values_callable=enum_values)
    )
    start_date: Mapped[date]
    end_date: Mapped[date]
    # Days in the range that are off for only some hours, e.g.
    # [{"date": "2026-10-15", "start": "08:00", "end": "11:00", "minutes": 180}]; every
    # other day is off entirely.
    partial_days: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    archived_at: Mapped[datetime | None]

    user: Mapped[User] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        CheckConstraint("start_date <= end_date", name="dates_in_order"),
        Index("ix_absences_start_date_end_date", "start_date", "end_date"),
    )
