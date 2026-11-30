import uuid
from datetime import date, datetime, time
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from kapok.capacity.models import AbsenceKind
from kapok.users.schemas import UserRef

DayMinutes = Annotated[int, Field(ge=0, le=24 * 60)]
# Monday first.
WeekdayMinutes = Annotated[list[DayMinutes], Field(min_length=7, max_length=7)]
# The overtime balance adds up every day from the first version on, so no year 0001.
ValidFrom = Annotated[date, Field(ge=date(2000, 1, 1))]
AbsenceNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


def _local(value: time) -> time:
    if value.tzinfo is not None:
        raise ValueError("a local clock time without a UTC offset")
    return value


# A clock time in the team's time zone; "08:00+02:00" is rejected, so times always compare.
LocalTime = Annotated[time, AfterValidator(_local)]


class PartialDay(BaseModel):
    """A day of an absence that is off only from `start` to `end` (local clock times,
    to the minute)."""

    date: date
    start: LocalTime
    end: LocalTime


class PartialDayRead(PartialDay):
    minutes: int


PartialDays = Annotated[list[PartialDay], Field(max_length=366)]


class WorkScheduleCreate(BaseModel):
    """`user_id` defaults to you; someone else's needs an admin."""

    user_id: uuid.UUID | None = None
    valid_from: ValidFrom
    weekday_minutes: WeekdayMinutes


class WorkScheduleUpdate(BaseModel):
    """`archived: true` removes the version, so the one before applies again."""

    weekday_minutes: WeekdayMinutes | None = None
    archived: bool | None = None


class WorkScheduleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user: UserRef
    valid_from: date
    weekday_minutes: list[int]
    archived_at: datetime | None
    created_at: datetime


class AbsenceCreate(BaseModel):
    """`user_id` defaults to you; someone else's needs an admin. Both days are included
    and off entirely, except the `partial_days` (within the range, each once), which are
    off only between their clock times. One person's absences can't overlap (409
    `absence_overlaps`); different people may be away at the same time."""

    user_id: uuid.UUID | None = None
    kind: AbsenceKind
    start_date: date
    end_date: date
    partial_days: PartialDays = []
    note: AbsenceNote = ""


class AbsenceUpdate(BaseModel):
    """Only the fields that are sent are changed; `archived: true` deletes it."""

    kind: AbsenceKind | None = None
    start_date: date | None = None
    end_date: date | None = None
    partial_days: PartialDays | None = None
    note: AbsenceNote | None = None
    archived: bool | None = None


class AbsenceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user: UserRef
    kind: AbsenceKind
    start_date: date
    end_date: date
    partial_days: list[PartialDayRead]
    note: str
    archived_at: datetime | None
    created_at: datetime


class Holiday(BaseModel):
    date: date
    name: str


class DayAbsence(BaseModel):
    kind: AbsenceKind
    # The clock times and minutes when only part of the day is off; empty when the
    # whole day is.
    start: time | None
    end: time | None
    minutes: int | None


class DayCapacity(BaseModel):
    date: date
    # From the weekly hours valid that day (0 before the first version).
    scheduled_minutes: int
    # What's left after holidays and absences.
    capacity_minutes: int
    # Finished time that day, billable or not.
    logged_minutes: int
    holiday: str | None
    # Earliest first (whole days first).
    absences: list[DayAbsence]


class CapacityRead(BaseModel):
    """One person's days in a range, with totals and the overtime balance. The balance
    starts at the first weekly hours version; days before it don't count."""

    has_schedule: bool
    days: list[DayCapacity]
    scheduled_minutes: int
    capacity_minutes: int
    logged_minutes: int
    # Logged minus capacity within the range.
    balance_minutes: int
    # The running balance up to the day before the range, and up to its last day.
    balance_before: int
    balance_after: int


class TeamCapacity(BaseModel):
    """One person's days, without the balance (what planning needs)."""

    user: UserRef
    has_schedule: bool
    days: list[DayCapacity]


class TeamMemberCapacity(CapacityRead):
    """One person's days and balance, for the team's week views."""

    user: UserRef
