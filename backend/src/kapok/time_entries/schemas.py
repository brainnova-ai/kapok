import uuid
from datetime import date, datetime, time
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from kapok.projects.schemas import CustomerRef, ProjectRef
from kapok.tasks.schemas import TaskRef
from kapok.users.schemas import UserRef

DurationMinutes = Annotated[int, Field(ge=1, le=24 * 60)]
Note = Annotated[str, Field(max_length=2000)]
CalendarId = Annotated[str, Field(min_length=1, max_length=1024)]


class TimerStart(BaseModel):
    task_id: uuid.UUID
    note: Note = ""


class TimeEntryCreate(BaseModel):
    """A manual entry. `billable` defaults to the task's effective flag. With
    `start_time` (local clock, on `work_date`) it also keeps when it started and ended."""

    task_id: uuid.UUID
    work_date: date
    duration_minutes: DurationMinutes
    start_time: time | None = None
    note: Note = ""
    billable: bool | None = None
    # Admins may log time for someone else; everyone else logs their own.
    user_id: uuid.UUID | None = None
    # Booked from an appointment of your Google Calendar (GET /api/calendar/events).
    calendar_event_id: CalendarId | None = None
    calendar_series_id: CalendarId | None = None


class JourFixePart(BaseModel):
    task_id: uuid.UUID
    duration_minutes: DurationMinutes


class JourFixeBooking(BaseModel):
    """A jour fixe (meeting) split across projects: each part becomes your own entry on
    its task (a task with `jour_fixe`), without a note. The parts can't add up to more
    than `total_minutes`; what's left goes to `rest_task_id`."""

    work_date: date
    total_minutes: DurationMinutes
    parts: Annotated[list[JourFixePart], Field(max_length=100)] = []
    rest_task_id: uuid.UUID | None = None


class TimeEntryUpdate(BaseModel):
    """Only the fields that are sent are changed. Moving an entry to another task takes
    that task's billable flag and rate, unless `billable` is sent too. `start_time` (local
    clock) sets when it started; an entry with a start keeps it when its day or duration
    changes, and its end follows. A running entry only takes `task_id` and `note`."""

    task_id: uuid.UUID | None = None
    work_date: date | None = None
    duration_minutes: DurationMinutes | None = None
    start_time: time | None = None
    note: Note | None = None
    billable: bool | None = None
    archived: bool | None = None


class TimeEntryTaskRef(TaskRef):
    """The entry's task, with the parent for subtasks (the hours report names both)."""

    parent: TaskRef | None


class TimeEntryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    task: TimeEntryTaskRef
    project: ProjectRef
    customer: CustomerRef
    user: UserRef
    work_date: date
    duration_minutes: int | None
    running: bool
    started_at: datetime | None
    ended_at: datetime | None
    billable: bool
    hourly_rate_cents: int | None
    note: str
    # The customer's month is invoiced: the entry can't be changed until it's unlocked.
    locked: bool
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime
