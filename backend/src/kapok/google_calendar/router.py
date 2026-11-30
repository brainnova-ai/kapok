"""Connecting someone's Google Calendar: to Google and back (like signing in, with the
calendar scope), and the connection's state for the app."""

import base64
import logging
import secrets
import uuid
from datetime import date, datetime
from typing import Annotated
from urllib.parse import parse_qsl, urlencode, urlsplit

from fastapi import APIRouter, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from kapok.auth import cookies, google
from kapok.auth.router import safe_next
from kapok.config import get_settings
from kapok.db.session import SessionDep
from kapok.errors import api_error, error_responses
from kapok.google_calendar import api, events, service
from kapok.google_calendar.crypto import TokenKeyError
from kapok.tasks.schemas import TaskRef
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/calendar", tags=["calendar"])

logger = logging.getLogger(__name__)

CALLBACK_PATH = "/api/calendar/callback"
CONNECT_SECONDS = 10 * 60
COOKIE = "calendar_connect"
# Why connecting didn't work, for the page the person comes back to (?calendar_error=).
CANCELLED = "calendar_cancelled"
FAILED = "calendar_failed"
WRONG_ACCOUNT = "calendar_wrong_account"
# Appointments are read for a week or so at a time.
MAX_DAYS = 42
RANGE_TOO_LONG = "calendar_range_too_long"


def redirect_uri() -> str:
    return get_settings().public_url.rstrip("/") + CALLBACK_PATH


def with_result(path: str, key: str, value: str) -> str:
    url = urlsplit(path)
    query = urlencode([*parse_qsl(url.query), (key, value)])
    return safe_next(url._replace(query=query).geturl())


class Connecting(BaseModel):
    """A connection in progress, kept in a cookie while the browser is at Google."""

    state: str
    nonce: str
    verifier: str
    next: str

    def encode(self) -> str:
        return base64.urlsafe_b64encode(self.model_dump_json().encode()).decode()

    @classmethod
    def decode(cls, value: str | None) -> Connecting | None:
        if value is None:
            return None
        try:
            return cls.model_validate_json(base64.urlsafe_b64decode(value))
        except ValueError:
            return None


class CalendarConnectionRead(BaseModel):
    # Whether this kapok can connect calendars at all (Google client and token key set).
    available: bool
    connected: bool
    google_email: str | None
    # Why the last update failed (calendar_reconnect, calendar_sync_failed), and when.
    error: str | None
    error_at: datetime | None


@router.get("/connection")
async def get_calendar_connection(session: SessionDep, user: CurrentUser) -> CalendarConnectionRead:
    """Your calendar connection."""
    connection = await service.get_connection(session, user.id)
    return CalendarConnectionRead(
        available=service.get_api() is not None,
        connected=connection is not None,
        google_email=connection.google_email if connection else None,
        error=connection.error if connection else None,
        error_at=connection.error_at if connection else None,
    )


@router.delete("/connection", status_code=status.HTTP_204_NO_CONTENT)
async def disconnect_calendar(session: SessionDep, user: CurrentUser) -> None:
    """Disconnects your calendar: kapok's events go, Google's access is given back."""
    await service.disconnect(session, user)


class AppointmentRead(BaseModel):
    """An appointment of your calendar (local time), to book time on."""

    id: str
    # The series of a repeating appointment.
    series_id: str | None
    title: str
    start: datetime
    end: datetime
    work_date: date
    minutes: int
    # Your entries booked on it.
    entry_ids: list[uuid.UUID]
    # For a repeating one: the task its last booked occurrence went on.
    suggested_task: TaskRef | None


class AppointmentsRead(BaseModel):
    connected: bool
    # Why the appointments couldn't be read (calendar_reconnect, calendar_read_failed).
    error: str | None
    appointments: list[AppointmentRead]


@router.get("/events", responses=error_responses(422))
async def list_calendar_events(
    session: SessionDep, user: CurrentUser, date_from: date, date_to: date
) -> AppointmentsRead:
    """Your appointments on these days (at most MAX_DAYS), from your Google Calendar:
    timed ones you were at, not absences. Read from Google each time, never stored."""
    if date_to < date_from or (date_to - date_from).days >= MAX_DAYS:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, RANGE_TOO_LONG)
    result = await events.list_appointments(session, user, date_from, date_to)
    return AppointmentsRead(
        connected=result.connected,
        error=result.error,
        appointments=[
            AppointmentRead(
                id=item.id,
                series_id=item.series_id,
                title=item.title,
                start=item.start,
                end=item.end,
                work_date=item.work_date,
                minutes=item.minutes,
                entry_ids=item.entry_ids,
                suggested_task=(
                    TaskRef.model_validate(item.suggested_task) if item.suggested_task else None
                ),
            )
            for item in result.appointments
        ],
    )


# The browser navigates here (not the generated client).
@router.get("/connect", include_in_schema=False)
async def start_calendar_connect(
    user: CurrentUser, next_path: Annotated[str, Query(alias="next")] = "/"
) -> Response:
    """Sends the browser to Google to allow kapok into the calendar."""
    settings = get_settings()
    next_path = safe_next(next_path)
    if settings.google_client_id is None or service.get_api() is None:
        return RedirectResponse(
            with_result(next_path, "calendar_error", service.UNAVAILABLE),
            status.HTTP_303_SEE_OTHER,
        )
    connecting = Connecting(
        state=secrets.token_urlsafe(32),
        nonce=secrets.token_urlsafe(32),
        verifier=secrets.token_urlsafe(64),
        next=next_path,
    )
    url = api.authorize_url(
        client_id=settings.google_client_id,
        redirect_uri=redirect_uri(),
        state=connecting.state,
        nonce=connecting.nonce,
        verifier=connecting.verifier,
        email=user.email,
    )
    response = RedirectResponse(url, status.HTTP_303_SEE_OTHER)
    cookies.set_cookie(response, COOKIE, connecting.encode(), max_age=CONNECT_SECONDS)
    return response


@router.get("/callback", include_in_schema=False)
async def finish_calendar_connect(
    request: Request,
    session: SessionDep,
    user: CurrentUser,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
) -> Response:
    """Where Google sends the browser back: keeps the access if it's the person's own
    account, and returns to where they were (`?calendar=connected`, or
    `?calendar_error=<code>`)."""
    connecting = Connecting.decode(cookies.read_cookie(request, COOKIE))
    back = connecting.next if connecting else "/"
    result = ("calendar_error", FAILED)
    calendar = service.get_api()
    settings = get_settings()
    if error is not None:
        result = ("calendar_error", CANCELLED if error == "access_denied" else FAILED)
    elif (
        connecting is not None
        and code is not None
        and state is not None
        and calendar is not None
        and settings.google_client_id is not None
        # Bytes: compare_digest raises on non-ASCII strings.
        and secrets.compare_digest(state.encode(), connecting.state.encode())
    ):
        try:
            grant = await calendar.exchange_code(
                code=code, verifier=connecting.verifier, redirect_uri=redirect_uri()
            )
            account = await google.verify_id_token(
                grant.id_token, client_id=settings.google_client_id, nonce=connecting.nonce
            )
            # Only the person's own calendar: another Google account (e.g. a private one)
            # would put work absences where they don't belong.
            if account.email.casefold() != user.email.casefold() or not account.email_verified:
                result = ("calendar_error", WRONG_ACCOUNT)
            else:
                await service.connect(
                    session, user, google_email=account.email, refresh_token=grant.refresh_token
                )
                result = ("calendar", "connected")
        except api.CalendarApiError, google.GoogleError, TokenKeyError:
            logger.exception("Connecting a calendar failed")
    response = RedirectResponse(with_result(back, *result), status.HTTP_303_SEE_OTHER)
    cookies.clear_cookie(response, COOKIE)
    return response
