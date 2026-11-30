"""Absences into the people's Google Calendars: whoever connected their calendar gets an
"Abwesend" (out-of-office) event for each absence, kept up to date when it changes and
removed when it's deleted. One way only: changes in Google don't come back."""

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.capacity.models import Absence, AbsenceKind
from kapok.config import get_settings
from kapok.dates import local_today
from kapok.google_calendar import crypto
from kapok.google_calendar.api import (
    AccessRevokedError,
    CalendarApi,
    CalendarApiError,
    GoogleCalendarApi,
)
from kapok.google_calendar.models import AbsenceCalendarEvent, CalendarConnection
from kapok.users.models import User

logger = logging.getLogger(__name__)

# Why the last update of someone's calendar failed (CalendarConnection.error).
RECONNECT = "calendar_reconnect"
SYNC_FAILED = "calendar_sync_failed"
UNAVAILABLE = "calendar_unavailable"

# What the event says: a vacation as such, everything else (sickness included) only
# that the person is away.
TITLES = {AbsenceKind.VACATION: "Urlaub"}
TITLE_AWAY = "Abwesend"
DECLINE_MESSAGE = "Abwesend (in kapok eingetragen)"

# Tests stand in for Google here (use_api).
_api_override: CalendarApi | None = None


def use_api(api: CalendarApi | None) -> None:
    global _api_override
    _api_override = api


def get_api() -> CalendarApi | None:
    """Google's calendar, or None when the app has no OAuth client or token key."""
    if _api_override is not None:
        return _api_override
    settings = get_settings()
    if (
        settings.google_client_id is None
        or settings.google_client_secret is None
        or settings.calendar_token_key is None
    ):
        return None
    return GoogleCalendarApi(settings.google_client_id, settings.google_client_secret)


def token_key() -> str:
    key = get_settings().calendar_token_key
    if key is None:
        raise crypto.TokenKeyError("CALENDAR_TOKEN_KEY not set")
    return key


@dataclass(frozen=True)
class Segment:
    event_id: str
    start: datetime
    end: datetime


def event_id(absence_id: uuid.UUID, day: date, partial: bool) -> str:
    """kapok's id for an event in Google: Google allows lowercase letters a-v and digits
    (base32hex), 5 to 1024 of them, so the absence's id in hex and the day."""
    return f"kapok{absence_id.hex}{day:%Y%m%d}{'p' if partial else ''}"


def segments(absence: Absence, zone: ZoneInfo) -> list[Segment]:
    """The events for an absence: each stretch of whole days as one (midnight to
    midnight, local time), each day off for only some hours as its own."""
    parts = {part["date"]: part for part in absence.partial_days}
    result: list[Segment] = []
    run_start: date | None = None
    day = absence.start_date

    def close_run(until: date) -> None:
        nonlocal run_start
        if run_start is not None:
            result.append(
                Segment(
                    event_id(absence.id, run_start, partial=False),
                    datetime.combine(run_start, time(), zone),
                    datetime.combine(until, time(), zone),
                )
            )
            run_start = None

    while day <= absence.end_date:
        part = parts.get(day.isoformat())
        if part is None:
            run_start = run_start or day
        else:
            close_run(day)
            result.append(
                Segment(
                    event_id(absence.id, day, partial=True),
                    datetime.combine(day, time.fromisoformat(part["start"]), zone),
                    datetime.combine(day, time.fromisoformat(part["end"]), zone),
                )
            )
        day += timedelta(days=1)
    close_run(absence.end_date + timedelta(days=1))
    return result


def event_body(absence: Absence, segment: Segment, zone_name: str) -> dict[str, Any]:
    """An out-of-office event: it shows the person as away and declines new invitations
    for that time. No note: it could say more than "away" (e.g. about health)."""
    return {
        "eventType": "outOfOffice",
        "status": "confirmed",
        "summary": TITLES.get(absence.kind, TITLE_AWAY),
        "start": {"dateTime": segment.start.isoformat(), "timeZone": zone_name},
        "end": {"dateTime": segment.end.isoformat(), "timeZone": zone_name},
        "transparency": "opaque",
        "outOfOfficeProperties": {
            "autoDeclineMode": "declineOnlyNewConflictingInvitations",
            "declineMessage": DECLINE_MESSAGE,
        },
    }


async def get_connection(session: AsyncSession, user_id: uuid.UUID) -> CalendarConnection | None:
    return await session.scalar(
        select(CalendarConnection).where(CalendarConnection.user_id == user_id)
    )


async def connect(
    session: AsyncSession, user: User, *, google_email: str, refresh_token: str
) -> CalendarConnection:
    """Stores the person's calendar access (encrypted) and puts their coming absences in."""
    connection = await get_connection(session, user.id) or CalendarConnection(user_id=user.id)
    connection.google_email = google_email
    connection.refresh_token = crypto.encrypt(token_key(), refresh_token)
    connection.error = connection.error_at = None
    session.add(connection)
    await session.commit()
    upcoming = await session.scalars(
        select(Absence.id).where(
            Absence.user_id == user.id,
            Absence.archived_at.is_(None),
            Absence.end_date >= local_today(),
        )
    )
    for absence_id in list(upcoming):
        await sync_absence(session, absence_id)
    return connection


async def disconnect(session: AsyncSession, user: User) -> None:
    """Takes kapok's events out of the calendar again (as far as Google lets it), gives
    the access back to Google and forgets it."""
    connection = await get_connection(session, user.id)
    if connection is None:
        return
    events = list(
        await session.scalars(
            select(AbsenceCalendarEvent).where(AbsenceCalendarEvent.user_id == user.id)
        )
    )
    api = get_api()
    if api is not None:
        try:
            refresh = crypto.decrypt(token_key(), connection.refresh_token)
            access = await api.access_token(refresh)
            for event in events:
                await api.delete_event(access, event.event_id)
            await api.revoke(refresh)
        except CalendarApiError, crypto.TokenKeyError:
            logger.warning("Calendar events not removed for %s", user.id, exc_info=True)
    await session.execute(
        delete(AbsenceCalendarEvent).where(AbsenceCalendarEvent.user_id == user.id)
    )
    await session.delete(connection)
    await session.commit()


async def sync_absence(session: AsyncSession, absence_id: uuid.UUID) -> None:
    """Brings the person's calendar in line with the absence: its events created or
    changed, those it no longer has (or all, once it's deleted) removed. Never fails the
    change itself: a problem is kept on the connection (and shown to the person)."""
    absence = await session.get(Absence, absence_id, populate_existing=True)
    if absence is None:
        return
    connection = await get_connection(session, absence.user_id)
    api = get_api()
    if connection is None or api is None:
        return
    settings = get_settings()
    zone = ZoneInfo(settings.time_zone)
    wanted = [] if absence.archived_at is not None else segments(absence, zone)
    stored = list(
        await session.scalars(
            select(AbsenceCalendarEvent).where(AbsenceCalendarEvent.absence_id == absence.id)
        )
    )
    # Noted before Google is asked, so an event created halfway through a failure is
    # still known (and removed) next time; removing one that never came is harmless.
    known = {event.event_id for event in stored}
    session.add_all(
        AbsenceCalendarEvent(
            absence_id=absence.id, user_id=absence.user_id, event_id=segment.event_id
        )
        for segment in wanted
        if segment.event_id not in known
    )
    try:
        access = await api.access_token(crypto.decrypt(token_key(), connection.refresh_token))
        for segment in wanted:
            await api.put_event(access, segment.event_id, event_body(absence, segment, zone.key))
        wanted_ids = {segment.event_id for segment in wanted}
        for event in stored:
            if event.event_id not in wanted_ids:
                await api.delete_event(access, event.event_id)
                await session.delete(event)
        connection.error = connection.error_at = None
    except AccessRevokedError:
        logger.warning("Calendar access revoked for %s", absence.user_id)
        connection.error, connection.error_at = RECONNECT, datetime.now(UTC)
    except CalendarApiError, crypto.TokenKeyError:
        logger.warning("Calendar not updated for %s", absence.user_id, exc_info=True)
        connection.error, connection.error_at = SYNC_FAILED, datetime.now(UTC)
    await session.commit()
