"""Time entries. Locked (invoiced) months aren't checked here: every write is checked when
it's flushed (billing/guard.py), which refuses it with 409 time_entry_locked."""

import uuid
from collections.abc import Sequence
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import status
from sqlalchemy import Select, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.billing import service as billing
from kapok.changes import change_via
from kapok.config import get_settings
from kapok.dates import local_date
from kapok.errors import api_error
from kapok.projects.models import Project
from kapok.tasks import service as tasks
from kapok.tasks.models import Task
from kapok.time_entries.models import TimeEntry
from kapok.time_entries.schemas import (
    JourFixeBooking,
    TimeEntryCreate,
    TimeEntryUpdate,
    TimerStart,
)
from kapok.users import service as users
from kapok.users.models import User

NOT_FOUND = "time_entry_not_found"
FORBIDDEN = "time_entry_forbidden"
NO_RUNNING_TIMER = "time_entry_no_running_timer"
RUNNING = "time_entry_running"
TASK_INVALID = "time_entry_task_invalid"
TASK_TEMPLATE = "time_entry_task_template"
USER_INVALID = "time_entry_user_invalid"
JOUR_FIXE_OVER = "time_entry_jour_fixe_over"
JOUR_FIXE_REST_MISSING = "time_entry_jour_fixe_rest_missing"
JOUR_FIXE_TASK_INVALID = "time_entry_jour_fixe_task_invalid"
JOUR_FIXE_OFF = "time_entry_jour_fixe_off"


def _select_entries() -> Select[TimeEntry]:
    """Entries with everything TimeEntryRead needs, so nothing lazy-loads later."""
    return select(TimeEntry).options(
        joinedload(TimeEntry.task).joinedload(Task.project).joinedload(Project.customer),
        joinedload(TimeEntry.task).joinedload(Task.parent).joinedload(Task.project),
        joinedload(TimeEntry.user),
    )


async def list_entries(
    session: AsyncSession,
    *,
    user_ids: Sequence[uuid.UUID] = (),
    task_id: uuid.UUID | None = None,
    with_subtasks: bool = False,
    project_ids: Sequence[uuid.UUID] = (),
    customer_ids: Sequence[uuid.UUID] = (),
    date_from: date | None = None,
    date_to: date | None = None,
    include_running: bool = True,
) -> list[TimeEntry]:
    """Newest day first; within a day, the latest entry first. `with_subtasks` adds the
    time on `task_id`'s subtasks."""
    query = (
        _select_entries()
        .join(TimeEntry.task)
        .join(Task.project)
        .where(TimeEntry.archived_at.is_(None))
        .order_by(TimeEntry.work_date.desc(), TimeEntry.id.desc())
    )
    if user_ids:
        query = query.where(TimeEntry.user_id.in_(user_ids))
    if task_id is not None and with_subtasks:
        query = query.where(or_(TimeEntry.task_id == task_id, Task.parent_id == task_id))
    elif task_id is not None:
        query = query.where(TimeEntry.task_id == task_id)
    if project_ids:
        query = query.where(Task.project_id.in_(project_ids))
    if customer_ids:
        query = query.where(Project.customer_id.in_(customer_ids))
    if date_from is not None:
        query = query.where(TimeEntry.work_date >= date_from)
    if date_to is not None:
        query = query.where(TimeEntry.work_date <= date_to)
    if not include_running:
        query = query.where(TimeEntry.duration_minutes.is_not(None))
    return await _mark_locked(session, list(await session.scalars(query)))


async def get_entry(session: AsyncSession, entry_id: uuid.UUID) -> TimeEntry:
    [entry] = await _mark_locked(session, [await _load(session, entry_id)])
    return entry


async def _load(session: AsyncSession, entry_id: uuid.UUID) -> TimeEntry:
    """The entry without `locked` filled in."""
    entry = await session.scalar(
        _select_entries().where(TimeEntry.id == entry_id).execution_options(populate_existing=True)
    )
    if entry is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return entry


async def _mark_locked(session: AsyncSession, entries: list[TimeEntry]) -> list[TimeEntry]:
    """Sets `locked` on entries whose customer's month is invoiced (one query)."""
    locked = await billing.locked_months(
        session, ((entry.customer.id, entry.work_date) for entry in entries)
    )
    for entry in entries:
        entry.locked = (entry.customer.id, billing.month_of(entry.work_date)) in locked
    return entries


async def get_running(session: AsyncSession, user: User) -> TimeEntry | None:
    if (running := await _running(session, user)) is None:
        return None
    [running] = await _mark_locked(session, [running])
    return running


async def _running(session: AsyncSession, user: User) -> TimeEntry | None:
    return await session.scalar(
        _select_entries().where(TimeEntry.user_id == user.id, TimeEntry.duration_minutes.is_(None))
    )


async def start_timer(session: AsyncSession, data: TimerStart, user: User) -> TimeEntry:
    """Starts a timer on a task. A timer that is already running is stopped first."""
    task = await _task(session, data.task_id)
    now = datetime.now(UTC)
    if (running := await _running(session, user)) is not None:
        _stop(running, now)
        await session.flush()  # frees the one-running-timer slot before the insert

    entry = TimeEntry(
        task_id=task.id,
        user_id=user.id,
        work_date=local_date(now),
        started_at=now,
        note=data.note,
        via=change_via.get(),
        **_billing(task),
    )
    session.add(entry)
    await tasks.mark_started(session, task.id, user)
    await session.commit()
    return await get_entry(session, entry.id)


async def stop_timer(session: AsyncSession, user: User) -> TimeEntry:
    running = await _running(session, user)
    if running is None:
        raise api_error(status.HTTP_409_CONFLICT, NO_RUNNING_TIMER)
    _stop(running, datetime.now(UTC))
    await session.commit()
    return await get_entry(session, running.id)


async def create_entry(session: AsyncSession, data: TimeEntryCreate, user: User) -> TimeEntry:
    owner_id = await users.resolve_owner(
        session, user, data.user_id, forbidden=FORBIDDEN, invalid=USER_INVALID
    )

    task = await _task(session, data.task_id)
    values = _billing(task)
    if data.billable is not None:
        values["billable"] = data.billable

    started_at = ended_at = None
    if data.start_time is not None:
        started_at, ended_at = _span(data.work_date, data.start_time, data.duration_minutes)
    entry = TimeEntry(
        task_id=task.id,
        user_id=owner_id,
        work_date=data.work_date,
        duration_minutes=data.duration_minutes,
        started_at=started_at,
        ended_at=ended_at,
        note=data.note,
        via=change_via.get(),
        calendar_event_id=data.calendar_event_id,
        calendar_series_id=data.calendar_series_id,
        **values,
    )
    session.add(entry)
    await tasks.mark_started(session, task.id, user)
    await session.commit()
    return await get_entry(session, entry.id)


async def book_jour_fixe(
    session: AsyncSession, data: JourFixeBooking, user: User
) -> list[TimeEntry]:
    """Your entries for a jour fixe, all or none: one per part (the same task's parts
    together), the rest of the total on `rest_task_id`. Every task must be a jour fixe
    task (see JourFixeBooking). Only where JOUR_FIXE is on (404 otherwise)."""
    if not get_settings().jour_fixe:
        raise api_error(status.HTTP_404_NOT_FOUND, JOUR_FIXE_OFF)
    minutes: dict[uuid.UUID, int] = {}
    for part in data.parts:
        minutes[part.task_id] = minutes.get(part.task_id, 0) + part.duration_minutes
    rest = data.total_minutes - sum(minutes.values())
    if rest < 0:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, JOUR_FIXE_OVER)
    if rest > 0:
        if data.rest_task_id is None:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, JOUR_FIXE_REST_MISSING)
        minutes[data.rest_task_id] = minutes.get(data.rest_task_id, 0) + rest

    entries: list[TimeEntry] = []
    for task_id, duration in minutes.items():
        task = await _task(session, task_id)
        if not task.jour_fixe or task.archived_at is not None:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, JOUR_FIXE_TASK_INVALID)
        entry = TimeEntry(
            task_id=task.id,
            user_id=user.id,
            work_date=data.work_date,
            duration_minutes=duration,
            via=change_via.get(),
            **_billing(task),
        )
        session.add(entry)
        entries.append(entry)
        await tasks.mark_started(session, task.id, user)
    await session.commit()
    return [await get_entry(session, entry.id) for entry in entries]


async def update_entry(
    session: AsyncSession, entry_id: uuid.UUID, data: TimeEntryUpdate, user: User
) -> TimeEntry:
    entry = await _load(session, entry_id)
    _check_can_edit(entry, user)
    changes = data.model_dump(exclude_unset=True)
    for field, value in list(changes.items()):
        if value is None:
            del changes[field]  # nothing on an entry can be cleared

    if entry.running and changes.keys() - {"task_id", "note"}:
        raise api_error(status.HTTP_409_CONFLICT, RUNNING)

    # Looked up before anything changes, so all of it is flushed (and checked) at once.
    new_task = None
    if (task_id := changes.pop("task_id", None)) is not None and task_id != entry.task_id:
        new_task = await _task(session, task_id)

    # Any change is refused in a locked month, deleting and restoring too, and so is a
    # move into one (billing/guard.py).
    restored = False
    if (archived := changes.pop("archived", None)) is not None:
        restored = not archived and entry.archived_at is not None
        entry.archived_at = (entry.archived_at or datetime.now(UTC)) if archived else None
    if new_task is not None:
        entry.task_id = new_task.id
        for field, value in _billing(new_task).items():
            setattr(entry, field, value)
    start_time = changes.pop("start_time", None)
    for field, value in changes.items():
        setattr(entry, field, value)

    # Start and end stay on the entry's day and add up to its duration.
    if not entry.running and (
        start_time is not None
        or (entry.started_at is not None and changes.keys() & {"work_date", "duration_minutes"})
    ):
        assert entry.duration_minutes is not None  # stopped entries have one
        if start_time is None:
            assert entry.started_at is not None
            start_time = entry.started_at.astimezone(_zone()).time()
        entry.started_at, entry.ended_at = _span(
            entry.work_date, start_time, entry.duration_minutes
        )

    # Time that lands on a task (moved there, or brought back) starts it.
    if new_task is not None or restored:
        await tasks.mark_started(session, entry.task_id, user)
    await session.commit()
    return await get_entry(session, entry.id)


def _zone() -> ZoneInfo:
    return ZoneInfo(get_settings().time_zone)


def _span(work_date: date, start: time, minutes: int) -> tuple[datetime, datetime]:
    """Start and end of an entry that starts at a local clock time on its day."""
    started_at = datetime.combine(work_date, start.replace(tzinfo=None), _zone())
    return started_at, started_at + timedelta(minutes=minutes)


def _check_can_edit(entry: TimeEntry, user: User) -> None:
    users.check_owner_or_admin(user, entry.user_id, forbidden=FORBIDDEN)


def _stop(entry: TimeEntry, now: datetime) -> None:
    assert entry.started_at is not None  # running entries always have a start
    seconds = (now - entry.started_at).total_seconds()
    # Rounded to the nearest minute; a timer that ran at all counts at least one.
    entry.duration_minutes = max(1, round(seconds / 60))
    entry.ended_at = now


async def _task(session: AsyncSession, task_id: uuid.UUID) -> Task:
    task = await session.scalar(
        select(Task)
        .options(joinedload(Task.project).joinedload(Project.customer))
        .where(Task.id == task_id)
    )
    if task is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TASK_INVALID)
    if task.project.is_template:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TASK_TEMPLATE)
    return task


def _billing(task: Task) -> dict[str, bool | int | None]:
    """The billable flag and hourly rate an entry on this task gets right now."""
    return {
        "billable": task.billable_effective,
        "hourly_rate_cents": task.project.effective_hourly_rate_cents,
    }
