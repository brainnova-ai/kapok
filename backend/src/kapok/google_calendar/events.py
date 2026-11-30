"""The person's appointments from their Google Calendar, to book time on (the timesheet's
"Termine"): read from Google when asked, never stored. Only what booking needs: title and
time, whether it's booked already, and for a repeating one the task its last occurrence
was booked on. The day plan takes only how long each day's appointments are
(`busy_minutes`), kept in memory for a few minutes."""

import logging
import time as clock
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.config import get_settings
from kapok.google_calendar import crypto, service
from kapok.google_calendar.api import AccessRevokedError, CalendarApiError
from kapok.tasks.models import Task
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User

logger = logging.getLogger(__name__)

# Why the appointments couldn't be read (besides service.RECONNECT).
READ_FAILED = "calendar_read_failed"
# Kinds of events that aren't appointments to book: being away, where one works, birthdays.
SKIPPED_TYPES = {"outOfOffice", "workingLocation", "birthday"}
# Answers to an invitation that mean you weren't (or aren't yet) there.
NOT_ATTENDING = {"declined", "needsAction"}
DAY_MINUTES = 24 * 60
# How long the day plan reuses what it read of someone's appointments.
BUSY_SECONDS = 300


@dataclass(frozen=True)
class Appointment:
    id: str
    series_id: str | None
    title: str
    start: datetime
    end: datetime
    work_date: date
    minutes: int
    entry_ids: list[uuid.UUID]
    suggested_task: Task | None


@dataclass(frozen=True)
class Appointments:
    connected: bool
    error: str | None
    appointments: list[Appointment]


def _when(value: dict[str, Any] | None) -> datetime | None:
    """A timed event's start or end; None for an all-day one (only a date)."""
    moment = (value or {}).get("dateTime")
    if not isinstance(moment, str):
        return None
    return datetime.fromisoformat(moment)


def bookable(event: dict[str, Any]) -> bool:
    """An appointment you were at: timed, not cancelled, not an absence or the like, and
    either yours or an invitation you accepted (or might come to)."""
    if event.get("status") == "cancelled" or event.get("eventType") in SKIPPED_TYPES:
        return False
    if _when(event.get("start")) is None or _when(event.get("end")) is None:
        return False
    attendees: list[dict[str, Any]] = event.get("attendees") or []
    me = next((person for person in attendees if person.get("self")), None)
    return me is None or me.get("responseStatus") not in NOT_ATTENDING


@dataclass(frozen=True)
class _Read:
    connected: bool
    error: str | None
    events: list[dict[str, Any]]


async def _read_events(session: AsyncSession, user: User, date_from: date, date_to: date) -> _Read:
    """The person's events on these days (local time) from Google, as it sends them."""
    connection = await service.get_connection(session, user.id)
    api = service.get_api()
    if connection is None or api is None:
        return _Read(connected=False, error=None, events=[])
    zone = ZoneInfo(get_settings().time_zone)
    try:
        access = await api.access_token(
            crypto.decrypt(service.token_key(), connection.refresh_token)
        )
        events = await api.list_events(
            access,
            datetime.combine(date_from, time(), zone),
            datetime.combine(date_to + timedelta(days=1), time(), zone),
        )
    except AccessRevokedError:
        connection.error, connection.error_at = service.RECONNECT, datetime.now(UTC)
        await session.commit()
        return _Read(connected=True, error=service.RECONNECT, events=[])
    except CalendarApiError, crypto.TokenKeyError:
        logger.warning("Appointments not read for %s", user.id, exc_info=True)
        return _Read(connected=True, error=READ_FAILED, events=[])
    return _Read(connected=True, error=None, events=events)


async def list_appointments(
    session: AsyncSession, user: User, date_from: date, date_to: date
) -> Appointments:
    """Your appointments on these days (local time), by start."""
    read = await _read_events(session, user, date_from, date_to)
    if not read.connected or read.error is not None:
        return Appointments(connected=read.connected, error=read.error, appointments=[])
    zone = ZoneInfo(get_settings().time_zone)
    timed = [event for event in read.events if bookable(event)]
    booked = await _booked(session, user, [str(event.get("id")) for event in timed])
    tasks = await _series_tasks(
        session, user, {s for event in timed if (s := event.get("recurringEventId"))}
    )
    appointments: list[Appointment] = []
    for event in timed:
        start, end = _when(event["start"]), _when(event["end"])
        # bookable() checked both.
        assert start is not None
        assert end is not None
        local_start = start.astimezone(zone)
        if not date_from <= local_start.date() <= date_to:
            continue  # started the day before
        series = event.get("recurringEventId")
        minutes = round((end - start).total_seconds() / 60)
        appointments.append(
            Appointment(
                id=str(event["id"]),
                series_id=series if isinstance(series, str) else None,
                title=str(event.get("summary") or ""),
                start=local_start,
                end=end.astimezone(zone),
                work_date=local_start.date(),
                minutes=max(0, min(minutes, DAY_MINUTES)),
                entry_ids=booked.get(str(event["id"]), []),
                suggested_task=tasks.get(series) if isinstance(series, str) else None,
            )
        )
    # Read fine: an earlier failure to put an absence in doesn't stop booking.
    return Appointments(connected=True, error=None, appointments=appointments)


type Span = tuple[datetime, datetime]

# What was read of each person's appointments for a range, and until when it's used.
_busy: dict[tuple[uuid.UUID, date, date], tuple[float, list[Span]]] = {}


def forget_busy() -> None:
    """Drops what was kept of everyone's appointments (tests)."""
    _busy.clear()


async def busy_minutes(
    session: AsyncSession, user: User, date_from: date, date_to: date, now: datetime
) -> dict[date, int] | None:
    """How long the person's appointments (those `bookable`) take on each of these days,
    overlaps counted once; of today only what's still ahead of `now` (what's over is in the
    logged time, or wasn't work). None when no calendar is connected or it can't be read.
    Google is asked at most every few minutes per person and range; only the times are
    kept, in memory."""
    key = (user.id, date_from, date_to)
    kept = _busy.get(key)
    if kept is not None and kept[0] > clock.monotonic():
        spans = kept[1]
    else:
        read = await _read_events(session, user, date_from, date_to)
        if not read.connected or read.error is not None:
            return None
        spans = [
            (start, end)
            for event in read.events
            if bookable(event)
            and (start := _when(event.get("start"))) is not None
            and (end := _when(event.get("end"))) is not None
        ]
        moment = clock.monotonic()
        for old in [k for k, (until, _) in _busy.items() if until <= moment]:
            del _busy[old]
        _busy[key] = (moment + BUSY_SECONDS, spans)
    return minutes_per_day(spans, date_from, date_to, now, ZoneInfo(get_settings().time_zone))


def minutes_per_day(
    spans: list[Span], date_from: date, date_to: date, now: datetime, zone: ZoneInfo
) -> dict[date, int]:
    """The minutes of each day (in `zone`) the spans cover after `now`, overlaps once."""
    result: dict[date, int] = {}
    day = date_from
    while day <= date_to:
        start = max(datetime.combine(day, time(), zone), now)
        end = datetime.combine(day + timedelta(days=1), time(), zone)
        clipped = sorted(
            (max(a, start), min(b, end)) for a, b in spans if min(b, end) > max(a, start)
        )
        total = timedelta()
        current: Span | None = None
        for a, b in clipped:
            if current is None or a > current[1]:
                if current is not None:
                    total += current[1] - current[0]
                current = (a, b)
            else:
                current = (current[0], max(current[1], b))
        if current is not None:
            total += current[1] - current[0]
        if total:
            result[day] = round(total.total_seconds() / 60)
        day += timedelta(days=1)
    return result


async def _booked(
    session: AsyncSession, user: User, event_ids: list[str]
) -> dict[str, list[uuid.UUID]]:
    """Your entries booked on these appointments."""
    if not event_ids:
        return {}
    rows = await session.execute(
        select(TimeEntry.calendar_event_id, TimeEntry.id).where(
            TimeEntry.user_id == user.id,
            TimeEntry.archived_at.is_(None),
            TimeEntry.calendar_event_id.in_(event_ids),
        )
    )
    result: dict[str, list[uuid.UUID]] = {}
    for event_id, entry_id in rows:
        if event_id is not None:
            result.setdefault(event_id, []).append(entry_id)
    return result


async def _series_tasks(session: AsyncSession, user: User, series_ids: set[str]) -> dict[str, Task]:
    """For each repeating appointment, the task you booked it on last (if it's still
    there)."""
    if not series_ids:
        return {}
    entries = await session.scalars(
        select(TimeEntry)
        .join(TimeEntry.task)
        .where(
            TimeEntry.user_id == user.id,
            TimeEntry.archived_at.is_(None),
            TimeEntry.calendar_series_id.in_(series_ids),
            Task.archived_at.is_(None),
        )
        .options(joinedload(TimeEntry.task).joinedload(Task.project))
        .order_by(TimeEntry.created_at.desc())
    )
    result: dict[str, Task] = {}
    for entry in entries:
        if entry.calendar_series_id is not None:
            result.setdefault(entry.calendar_series_id, entry.task)
    return result
