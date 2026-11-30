import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from functools import lru_cache
from typing import Any

import holidays
from fastapi import status
from sqlalchemy import Select, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.capacity.models import Absence, WorkSchedule
from kapok.capacity.schemas import (
    AbsenceCreate,
    AbsenceUpdate,
    CapacityRead,
    DayAbsence,
    DayCapacity,
    Holiday,
    PartialDay,
    TeamCapacity,
    TeamMemberCapacity,
    WorkScheduleCreate,
    WorkScheduleUpdate,
)
from kapok.config import get_settings
from kapok.dates import days_between
from kapok.errors import api_error
from kapok.google_calendar import service as google_calendar
from kapok.time_entries.models import TimeEntry
from kapok.users import service as users
from kapok.users.models import User
from kapok.users.schemas import UserRef

FORBIDDEN = "capacity_forbidden"
USER_INVALID = "capacity_user_invalid"
RANGE_TOO_LONG = "capacity_range_too_long"
SCHEDULE_NOT_FOUND = "work_schedule_not_found"
SCHEDULE_DATE_TAKEN = "work_schedule_date_taken"
ABSENCE_NOT_FOUND = "absence_not_found"
ABSENCE_DATES_INVALID = "absence_dates_invalid"
ABSENCE_OVERLAPS = "absence_overlaps"

# The longest range a capacity or holiday request may ask for (a year, leap day included).
MAX_RANGE_DAYS = 366


def check_range(start: date, end: date) -> None:
    """A range runs forward and spans at most MAX_RANGE_DAYS days (both included)."""
    if end < start or (end - start).days >= MAX_RANGE_DAYS:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, RANGE_TOO_LONG)


async def _owner(session: AsyncSession, actor: User, user_id: uuid.UUID | None) -> uuid.UUID:
    """Who a new schedule or absence belongs to: you, or anyone active as an admin."""
    return await users.resolve_owner(
        session, actor, user_id, forbidden=FORBIDDEN, invalid=USER_INVALID
    )


def _check_can_change(actor: User, owner_id: uuid.UUID) -> None:
    """Changing an existing one: your own, or anyone's (also former teammates') as an admin."""
    users.check_owner_or_admin(actor, owner_id, forbidden=FORBIDDEN)


# --- weekly hours ----------------------------------------------------------------------


def _select_schedules() -> Select[WorkSchedule]:
    return select(WorkSchedule).options(joinedload(WorkSchedule.user))


async def list_work_schedules(session: AsyncSession, user_id: uuid.UUID) -> list[WorkSchedule]:
    """The versions in force, newest first."""
    query = (
        _select_schedules()
        .where(WorkSchedule.user_id == user_id, WorkSchedule.archived_at.is_(None))
        .order_by(WorkSchedule.valid_from.desc())
    )
    return list(await session.scalars(query))


async def list_team_work_schedules(session: AsyncSession) -> list[WorkSchedule]:
    """Every active person's versions in force, newest first (one request for the team)."""
    query = (
        _select_schedules()
        .join(WorkSchedule.user)
        .where(WorkSchedule.archived_at.is_(None), User.active)
        .order_by(WorkSchedule.valid_from.desc())
    )
    return list(await session.scalars(query))


async def get_work_schedule(session: AsyncSession, schedule_id: uuid.UUID) -> WorkSchedule:
    schedule = await session.scalar(
        _select_schedules()
        .where(WorkSchedule.id == schedule_id)
        .execution_options(populate_existing=True)
    )
    if schedule is None:
        raise api_error(status.HTTP_404_NOT_FOUND, SCHEDULE_NOT_FOUND)
    return schedule


async def create_work_schedule(
    session: AsyncSession, data: WorkScheduleCreate, actor: User
) -> WorkSchedule:
    schedule = WorkSchedule(
        user_id=await _owner(session, actor, data.user_id),
        valid_from=data.valid_from,
        weekday_minutes=data.weekday_minutes,
    )
    session.add(schedule)
    await _commit_schedule(session)
    return await get_work_schedule(session, schedule.id)


async def update_work_schedule(
    session: AsyncSession, schedule_id: uuid.UUID, data: WorkScheduleUpdate, actor: User
) -> WorkSchedule:
    schedule = await get_work_schedule(session, schedule_id)
    _check_can_change(actor, schedule.user_id)
    if data.weekday_minutes is not None:
        schedule.weekday_minutes = data.weekday_minutes
    if data.archived is not None:
        schedule.archived_at = (
            (schedule.archived_at or datetime.now(UTC)) if data.archived else None
        )
    await _commit_schedule(session)
    return await get_work_schedule(session, schedule.id)


async def _commit_schedule(session: AsyncSession) -> None:
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        raise api_error(status.HTTP_409_CONFLICT, SCHEDULE_DATE_TAKEN) from error


# --- absences --------------------------------------------------------------------------


def _select_absences() -> Select[Absence]:
    return select(Absence).options(joinedload(Absence.user))


def _absences_between(start: date, end: date) -> Select[Absence]:
    """Absences in force that touch the range, earliest first."""
    return (
        select(Absence)
        .where(
            Absence.archived_at.is_(None),
            Absence.start_date <= end,
            Absence.end_date >= start,
        )
        .order_by(Absence.start_date, Absence.id)
    )


async def list_absences(
    session: AsyncSession,
    *,
    date_from: date,
    date_to: date,
    user_ids: Sequence[uuid.UUID] = (),
) -> list[Absence]:
    """Absences that touch the range, earliest first."""
    query = _absences_between(date_from, date_to).options(joinedload(Absence.user))
    if user_ids:
        query = query.where(Absence.user_id.in_(user_ids))
    return list(await session.scalars(query))


async def get_absence(session: AsyncSession, absence_id: uuid.UUID) -> Absence:
    absence = await session.scalar(
        _select_absences().where(Absence.id == absence_id).execution_options(populate_existing=True)
    )
    if absence is None:
        raise api_error(status.HTTP_404_NOT_FOUND, ABSENCE_NOT_FOUND)
    return absence


def _check_dates(start: date, end: date, partial_days: list[dict[str, Any]]) -> None:
    """The range runs forward, and the partial days lie in it, each once and with an end
    after their start (times are stored as local "HH:MM", so they always compare)."""
    days = [date.fromisoformat(part["date"]) for part in partial_days]
    if (
        start > end
        or len(set(days)) != len(days)
        or any(not start <= day <= end for day in days)
        or any(part["start"] >= part["end"] for part in partial_days)
    ):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, ABSENCE_DATES_INVALID)


def _overlaps(start: date, end: date, partial_days: list[dict[str, Any]], other: Absence) -> bool:
    """Whether two absences share time: a day both cover where either is off all day, or
    their hours meet (stored as local "HH:MM", so they compare as text)."""
    first, last = max(start, other.start_date), min(end, other.end_date)
    mine = {part["date"]: part for part in partial_days}
    theirs = {part["date"]: part for part in other.partial_days}
    day = first
    while day <= last:
        a, b = mine.get(day.isoformat()), theirs.get(day.isoformat())
        if a is None or b is None or (a["start"] < b["end"] and b["start"] < a["end"]):
            return True
        day += timedelta(days=1)
    return False


async def _check_no_overlap(
    session: AsyncSession,
    user_id: uuid.UUID,
    start: date,
    end: date,
    partial_days: list[dict[str, Any]],
    exclude: uuid.UUID | None = None,
) -> None:
    """One person can't be away twice at the same time (409 `absence_overlaps`): a
    change to the other absence comes first, e.g. a vacation shortened for days sick.
    Different people may be away at once."""
    query = _absences_between(start, end).where(Absence.user_id == user_id)
    if exclude is not None:
        query = query.where(Absence.id != exclude)
    if any(_overlaps(start, end, partial_days, other) for other in await session.scalars(query)):
        raise api_error(status.HTTP_409_CONFLICT, ABSENCE_OVERLAPS)


def _clock(value: time) -> str:
    return value.isoformat(timespec="minutes")


def _partial_json(days: list[PartialDay]) -> list[dict[str, Any]]:
    """Stored to the minute, with the minutes off worked out."""
    stored: list[dict[str, Any]] = []
    for day in days:
        start = day.start.replace(second=0, microsecond=0)
        end = day.end.replace(second=0, microsecond=0)
        minutes = (end.hour * 60 + end.minute) - (start.hour * 60 + start.minute)
        stored.append(
            {
                "date": day.date.isoformat(),
                "start": _clock(start),
                "end": _clock(end),
                "minutes": minutes,
            }
        )
    return stored


async def create_absence(session: AsyncSession, data: AbsenceCreate, actor: User) -> Absence:
    partial_days = _partial_json(data.partial_days)
    _check_dates(data.start_date, data.end_date, partial_days)
    owner = await _owner(session, actor, data.user_id)
    await _check_no_overlap(session, owner, data.start_date, data.end_date, partial_days)
    absence = Absence(
        **data.model_dump(exclude={"user_id", "partial_days"}),
        partial_days=partial_days,
        user_id=owner,
    )
    session.add(absence)
    await session.commit()
    # The person's Google Calendar, if connected (never fails the change).
    await google_calendar.sync_absence(session, absence.id)
    return await get_absence(session, absence.id)


async def update_absence(
    session: AsyncSession, absence_id: uuid.UUID, data: AbsenceUpdate, actor: User
) -> Absence:
    absence = await get_absence(session, absence_id)
    _check_can_change(actor, absence.user_id)
    start = data.start_date or absence.start_date
    end = data.end_date or absence.end_date
    partial_days = (
        _partial_json(data.partial_days) if data.partial_days is not None else absence.partial_days
    )
    # Checked before anything on the stored absence changes.
    _check_dates(start, end, partial_days)
    archived = absence.archived_at is not None if data.archived is None else data.archived
    if not archived:
        await _check_no_overlap(
            session, absence.user_id, start, end, partial_days, exclude=absence.id
        )
    absence.start_date, absence.end_date, absence.partial_days = start, end, partial_days
    if data.kind is not None:
        absence.kind = data.kind
    if data.note is not None:
        absence.note = data.note
    if data.archived is not None:
        absence.archived_at = (absence.archived_at or datetime.now(UTC)) if data.archived else None
    await session.commit()
    await google_calendar.sync_absence(session, absence.id)
    return await get_absence(session, absence.id)


# --- holidays and capacity -------------------------------------------------------------


@lru_cache
def _holidays_of_year(year: int, state: str) -> dict[date, str]:
    days: dict[date, str] = dict(
        holidays.country_holidays("DE", subdiv=state, years=year, language="de")
    )
    return days


def holidays_between(start: date, end: date) -> dict[date, str]:
    """Public holidays in the company's state (`HOLIDAY_STATE`), by day."""
    state = get_settings().holiday_state
    found: dict[date, str] = {}
    for year in range(start.year, end.year + 1):
        found.update(_holidays_of_year(year, state))
    return {day: name for day, name in found.items() if start <= day <= end}


def list_holidays(start: date, end: date) -> list[Holiday]:
    return [
        Holiday(date=day, name=name) for day, name in sorted(holidays_between(start, end).items())
    ]


async def _schedules(session: AsyncSession, user_id: uuid.UUID) -> list[WorkSchedule]:
    """Someone's versions in force, oldest first (no user loaded: just the numbers)."""
    query = (
        select(WorkSchedule)
        .where(WorkSchedule.user_id == user_id, WorkSchedule.archived_at.is_(None))
        .order_by(WorkSchedule.valid_from)
    )
    return list(await session.scalars(query))


def _scheduled(schedules: Sequence[WorkSchedule], day: date) -> int:
    """The minutes the version valid on `day` plans for its weekday (0 before the first)."""
    minutes = 0
    for schedule in schedules:  # oldest first
        if schedule.valid_from > day:
            break
        minutes = schedule.weekday_minutes[day.weekday()]
    return minutes


def _off_by_day(
    absences: Sequence[Absence], start: date, end: date
) -> dict[date, list[DayAbsence]]:
    """Each day's absences within the range, whole days first, then by start time."""
    by_day: dict[date, list[DayAbsence]] = {}
    for absence in absences:
        parts = {part["date"]: part for part in absence.partial_days}
        for day in days_between(max(start, absence.start_date), min(end, absence.end_date)):
            part = parts.get(day.isoformat())
            by_day.setdefault(day, []).append(
                DayAbsence(kind=absence.kind, start=None, end=None, minutes=None)
                if part is None
                else DayAbsence(
                    kind=absence.kind,
                    start=time.fromisoformat(part["start"]),
                    end=time.fromisoformat(part["end"]),
                    minutes=int(part["minutes"]),
                )
            )
    for off in by_day.values():
        off.sort(key=lambda a: a.start or time.min)
    return by_day


def _minutes_covered(parts: list[DayAbsence]) -> int:
    """The minutes at least one of a day's partial absences covers (sorted by start):
    absences may overlap, but no time counts twice."""
    covered = 0
    until = 0  # the end of what's counted so far, in minutes since midnight
    for part in parts:
        if part.start is None or part.end is None:
            continue
        start = part.start.hour * 60 + part.start.minute
        end = part.end.hour * 60 + part.end.minute
        covered += max(0, end - max(start, until))
        until = max(until, end)
    return covered


def _capacity(scheduled: int, holiday: str | None, off: list[DayAbsence]) -> int:
    """What's left of the scheduled minutes after a holiday or the absences."""
    if holiday is not None or any(a.minutes is None for a in off):
        return 0
    return max(0, scheduled - _minutes_covered(off))


def _days(
    start: date,
    end: date,
    schedules: Sequence[WorkSchedule],
    off_by_day: dict[date, list[DayAbsence]],
    logged: dict[date, int],
    public: dict[date, str],
) -> list[DayCapacity]:
    days: list[DayCapacity] = []
    for day in days_between(start, end):
        scheduled = _scheduled(schedules, day)
        off = off_by_day.get(day, [])
        days.append(
            DayCapacity(
                date=day,
                scheduled_minutes=scheduled,
                capacity_minutes=_capacity(scheduled, public.get(day), off),
                logged_minutes=logged.get(day, 0),
                holiday=public.get(day),
                absences=off,
            )
        )
    return days


def _logged_per_day(start: date, end: date) -> Select[uuid.UUID, date, int | None]:
    """Finished time per person and day in the range."""
    return (
        select(TimeEntry.user_id, TimeEntry.work_date, func.sum(TimeEntry.duration_minutes))
        .where(
            TimeEntry.archived_at.is_(None),
            TimeEntry.duration_minutes.is_not(None),
            TimeEntry.work_date.between(start, end),
        )
        .group_by(TimeEntry.user_id, TimeEntry.work_date)
    )


async def _day_capacities(
    session: AsyncSession,
    user_id: uuid.UUID,
    start: date,
    end: date,
    schedules: Sequence[WorkSchedule],
) -> list[DayCapacity]:
    """One person's days: scheduled hours, what's left after holidays and absences, and
    the time they logged."""
    absences = await session.scalars(
        _absences_between(start, end).where(Absence.user_id == user_id)
    )
    logged_rows = await session.execute(
        _logged_per_day(start, end).where(TimeEntry.user_id == user_id)
    )
    logged = {day: int(minutes or 0) for _, day, minutes in logged_rows}
    return _days(
        start,
        end,
        schedules,
        _off_by_day(list(absences), start, end),
        logged,
        holidays_between(start, end),
    )


def _capacity_between(
    schedules: Sequence[WorkSchedule],
    off_by_day: dict[date, list[DayAbsence]],
    public: dict[date, str],
    start: date,
    end: date,
) -> int:
    """The capacity from `start` to `end` as a plain number, no per-day objects (the
    history grows every day)."""
    return sum(
        _capacity(_scheduled(schedules, day), public.get(day), off_by_day.get(day, []))
        for day in days_between(start, end)
    )


async def _history_balance(
    session: AsyncSession,
    user_id: uuid.UUID,
    schedules: Sequence[WorkSchedule],
    start: date,
    end: date,
) -> int:
    """Logged minus capacity from `start` to `end`, the logged time summed in one query."""
    if end < start:
        return 0
    logged = await session.scalar(
        select(func.coalesce(func.sum(TimeEntry.duration_minutes), 0)).where(
            TimeEntry.user_id == user_id,
            TimeEntry.archived_at.is_(None),
            TimeEntry.duration_minutes.is_not(None),
            TimeEntry.work_date.between(start, end),
        )
    )
    absences = await session.scalars(
        _absences_between(start, end).where(Absence.user_id == user_id)
    )
    off_by_day = _off_by_day(list(absences), start, end)
    capacity = _capacity_between(schedules, off_by_day, holidays_between(start, end), start, end)
    return int(logged or 0) - capacity


def _day_balance(day: DayCapacity, today: date) -> int:
    """A day's part of the overtime balance: all of it once the day is over; today only
    the time beyond its capacity (what's still missing can be logged until the evening)."""
    difference = day.logged_minutes - day.capacity_minutes
    return max(0, difference) if day.date == today else difference


def _capacity_read(
    days: list[DayCapacity], first: date | None, today: date, before: int
) -> CapacityRead:
    """The range's days with their totals; `before` is the balance up to the day before."""
    in_range = sum(
        _day_balance(d, today) for d in days if first is not None and first <= d.date <= today
    )
    return CapacityRead(
        has_schedule=first is not None,
        days=days,
        scheduled_minutes=sum(d.scheduled_minutes for d in days),
        capacity_minutes=sum(d.capacity_minutes for d in days),
        logged_minutes=sum(d.logged_minutes for d in days),
        balance_minutes=in_range,
        balance_before=before,
        balance_after=before + in_range,
    )


async def get_capacity(
    session: AsyncSession, user_id: uuid.UUID, start: date, end: date, today: date
) -> CapacityRead:
    """The days of the range, and the overtime balance: from the first weekly hours on
    (before that, nothing was agreed) and up to `today`, which counts as `_day_balance`
    says (days to come aren't missed yet)."""
    schedules = await _schedules(session, user_id)
    days = await _day_capacities(session, user_id, start, end, schedules)
    first = schedules[0].valid_from if schedules else None
    before = 0
    if first is not None:
        yesterday = today - timedelta(days=1)
        before = await _history_balance(
            session, user_id, schedules, first, min(start - timedelta(days=1), yesterday)
        )
        if start > today >= first:  # a range to come: today is part of what's before it
            [today_capacity] = await _day_capacities(session, user_id, today, today, schedules)
            before += _day_balance(today_capacity, today)
    return _capacity_read(days, first, today, before)


@dataclass(frozen=True)
class _Member:
    user: User
    schedules: list[WorkSchedule]
    days: list[DayCapacity]


async def _team_days(session: AsyncSession, start: date, end: date) -> list[_Member]:
    """Every active person's versions and days, loaded for the whole team at once (the
    same numbers as `_day_capacities`)."""
    team = await users.list_users(session)
    ids = [user.id for user in team]
    schedules: dict[uuid.UUID, list[WorkSchedule]] = defaultdict(list)
    for schedule in await session.scalars(
        select(WorkSchedule)
        .where(WorkSchedule.user_id.in_(ids), WorkSchedule.archived_at.is_(None))
        .order_by(WorkSchedule.valid_from)
    ):
        schedules[schedule.user_id].append(schedule)
    absences: dict[uuid.UUID, list[Absence]] = defaultdict(list)
    for absence in await session.scalars(
        _absences_between(start, end).where(Absence.user_id.in_(ids))
    ):
        absences[absence.user_id].append(absence)
    logged: dict[uuid.UUID, dict[date, int]] = defaultdict(dict)
    for user_id, day, minutes in await session.execute(
        _logged_per_day(start, end).where(TimeEntry.user_id.in_(ids))
    ):
        logged[user_id][day] = int(minutes or 0)
    public = holidays_between(start, end)
    return [
        _Member(
            user=user,
            schedules=schedules[user.id],
            days=_days(
                start,
                end,
                schedules[user.id],
                _off_by_day(absences[user.id], start, end),
                logged[user.id],
                public,
            ),
        )
        for user in team
    ]


async def _team_history_balances(
    session: AsyncSession, team: list[_Member], end: date
) -> dict[uuid.UUID, int]:
    """`_history_balance` for everyone at once: from each person's first weekly hours to
    `end`, in two queries and with the holidays looked up once."""
    firsts = {m.user.id: m.schedules[0].valid_from for m in team if m.schedules}
    firsts = {user_id: first for user_id, first in firsts.items() if first <= end}
    if not firsts:
        return {}
    start = min(firsts.values())
    first_schedule = (
        select(WorkSchedule.user_id, func.min(WorkSchedule.valid_from).label("first"))
        .where(WorkSchedule.archived_at.is_(None))
        .group_by(WorkSchedule.user_id)
        .subquery()
    )
    logged_rows = await session.execute(
        select(TimeEntry.user_id, func.sum(TimeEntry.duration_minutes))
        .join(first_schedule, first_schedule.c.user_id == TimeEntry.user_id)
        .where(
            TimeEntry.user_id.in_(list(firsts)),
            TimeEntry.archived_at.is_(None),
            TimeEntry.duration_minutes.is_not(None),
            TimeEntry.work_date >= first_schedule.c.first,
            TimeEntry.work_date <= end,
        )
        .group_by(TimeEntry.user_id)
    )
    logged = {user_id: int(minutes or 0) for user_id, minutes in logged_rows}
    absences: dict[uuid.UUID, list[Absence]] = defaultdict(list)
    for absence in await session.scalars(
        _absences_between(start, end).where(Absence.user_id.in_(list(firsts)))
    ):
        absences[absence.user_id].append(absence)
    public = holidays_between(start, end)
    by_id = {m.user.id: m for m in team}
    return {
        user_id: logged.get(user_id, 0)
        - _capacity_between(
            by_id[user_id].schedules,
            _off_by_day(absences[user_id], first, end),
            public,
            first,
            end,
        )
        for user_id, first in firsts.items()
    }


async def get_team_days(session: AsyncSession, start: date, end: date) -> list[TeamCapacity]:
    """Every active person's days in the range, without the balance (for planning)."""
    return [
        TeamCapacity(
            user=UserRef.model_validate(m.user), has_schedule=bool(m.schedules), days=m.days
        )
        for m in await _team_days(session, start, end)
    ]


async def get_team_capacity(
    session: AsyncSession, start: date, end: date, today: date
) -> list[TeamMemberCapacity]:
    """Every active person's days in the range and their overtime balance (the team week),
    counted like `get_capacity`."""
    team = await _team_days(session, start, end)
    yesterday = today - timedelta(days=1)
    before = await _team_history_balances(session, team, min(start - timedelta(days=1), yesterday))
    if start > today:  # a range to come: today is part of what's before it (as above)
        for m in await _team_days(session, today, today):
            if m.schedules and m.schedules[0].valid_from <= today:
                before[m.user.id] = before.get(m.user.id, 0) + _day_balance(m.days[0], today)
    members: list[TeamMemberCapacity] = []
    for m in team:
        first = m.schedules[0].valid_from if m.schedules else None
        read = _capacity_read(m.days, first, today, before.get(m.user.id, 0))
        # dict() is shallow: the days go over as they are, not validated a second time.
        members.append(TeamMemberCapacity(user=UserRef.model_validate(m.user), **dict(read)))
    return members
