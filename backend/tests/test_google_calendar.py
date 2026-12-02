"""Absences into the Google Calendar, with a stand-in for Google."""

import uuid
from collections.abc import Generator
from datetime import date, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

import httpx2
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.auth import google
from kapok.capacity.models import Absence, AbsenceKind
from kapok.dates import local_today
from kapok.google_calendar import service
from kapok.google_calendar.api import AccessRevokedError, Grant
from kapok.google_calendar.models import AbsenceCalendarEvent, CalendarConnection
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
KEY = Fernet.generate_key().decode()
BERLIN = ZoneInfo("Europe/Berlin")


class FakeGoogle:
    """Google's calendar as a dict of events, and what was asked of it."""

    def __init__(self) -> None:
        self.events: dict[str, Json] = {}
        self.revoked: list[str] = []
        self.refused = False
        self.email = "tester@example.com"
        # What the calendar holds for list_events, and the times asked for.
        self.appointments: list[Json] = []
        self.listed: list[tuple[datetime, datetime]] = []

    async def exchange_code(self, *, code: str, verifier: str, redirect_uri: str) -> Grant:
        assert code == "the-code"
        return Grant(refresh_token="refresh-1", id_token="id-token")

    async def access_token(self, refresh_token: str) -> str:
        if self.refused:
            raise AccessRevokedError("revoked")
        assert refresh_token == "refresh-1"
        return "access-1"

    async def put_event(self, access_token: str, event_id: str, body: Json) -> None:
        self.events[event_id] = body

    async def delete_event(self, access_token: str, event_id: str) -> None:
        self.events.pop(event_id, None)

    async def revoke(self, refresh_token: str) -> None:
        self.revoked.append(refresh_token)

    async def list_events(
        self, access_token: str, time_min: datetime, time_max: datetime
    ) -> list[Json]:
        if self.refused:
            raise AccessRevokedError("revoked")
        self.listed.append((time_min, time_max))
        return self.appointments


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> Generator[FakeGoogle]:
    fake = FakeGoogle()
    service.use_api(fake)
    monkeypatch.setattr(service, "token_key", lambda: KEY)

    async def verify(id_token: str, *, client_id: str, nonce: str) -> google.GoogleAccount:
        return google.GoogleAccount(
            email=fake.email, email_verified=True, domain="example.com", picture=None
        )

    monkeypatch.setattr(google, "verify_id_token", verify)
    monkeypatch.setattr(
        "kapok.google_calendar.router.get_settings",
        lambda: type(
            "S", (), {"google_client_id": "client", "public_url": "http://localhost:5173"}
        )(),
    )
    yield fake
    service.use_api(None)


async def connect(session: AsyncSession, user: User) -> None:
    await service.connect(session, user, google_email=user.email, refresh_token="refresh-1")


async def absence(client: httpx2.AsyncClient, **body: object) -> Json:
    response = await client.post("/api/absences", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_events_for_whole_days_and_hours() -> None:
    vacation = Absence(
        kind=AbsenceKind.VACATION,
        start_date=date(2026, 12, 7),
        end_date=date(2026, 12, 11),
        partial_days=[{"date": "2026-12-09", "start": "08:00", "end": "12:00", "minutes": 240}],
    )
    vacation.id = uuid.UUID("0197f000-0000-7000-8000-000000000001")
    parts = service.segments(vacation, BERLIN)
    assert [(s.start, s.end) for s in parts] == [
        (datetime(2026, 12, 7, tzinfo=BERLIN), datetime(2026, 12, 9, tzinfo=BERLIN)),
        (datetime(2026, 12, 9, 8, tzinfo=BERLIN), datetime(2026, 12, 9, 12, tzinfo=BERLIN)),
        (datetime(2026, 12, 10, tzinfo=BERLIN), datetime(2026, 12, 12, tzinfo=BERLIN)),
    ]
    # Google's id rules: lowercase a-v and digits only.
    assert all(set(s.event_id) <= set("abcdefghijklmnopqrstuv0123456789") for s in parts)
    assert len({s.event_id for s in parts}) == 3

    body = service.event_body(vacation, parts[0], "Europe/Berlin")
    assert (body["eventType"], body["summary"]) == ("outOfOffice", "Urlaub")
    assert body["outOfOfficeProperties"]["autoDeclineMode"] == (
        "declineOnlyNewConflictingInvitations"
    )
    vacation.kind = AbsenceKind.SICK
    vacation.note = "Grippe"
    sick = service.event_body(vacation, parts[0], "Europe/Berlin")
    # Sickness shows only as away, and no note ever goes to Google.
    assert sick["summary"] == "Abwesend"
    assert "Grippe" not in str(sick)


def day(offset: int) -> str:
    """A day counted from a Monday at least a week ahead, so the absences of these tests
    are always still to come (connecting only puts in the coming ones)."""
    today = local_today()
    monday = today + timedelta(days=7 + (7 - today.weekday()) % 7)
    return str(monday + timedelta(days=offset))


async def test_absences_follow_into_the_calendar(
    client: httpx2.AsyncClient, session: AsyncSession, user: User, fake: FakeGoogle
) -> None:
    # Not connected: nothing happens.
    before = await absence(client, kind="vacation", start_date=day(-6), end_date=day(-6))
    assert fake.events == {}

    await connect(session, user)
    # Connecting puts the coming absences in.
    assert len(fake.events) == 1
    stored = await session.scalar(select(CalendarConnection))
    assert stored is not None
    assert "refresh-1" not in stored.refresh_token  # encrypted

    created = await absence(
        client,
        kind="vacation",
        start_date=day(0),
        end_date=day(2),
        partial_days=[{"date": day(2), "start": "08:00", "end": "12:00"}],
    )
    assert len(fake.events) == 3
    shortened = await client.patch(
        f"/api/absences/{created['id']}",
        json={"end_date": day(1), "partial_days": []},
    )
    assert shortened.status_code == 200
    assert len(fake.events) == 2  # the hours of the last day are gone
    summaries = sorted(event["summary"] for event in fake.events.values())
    assert summaries == ["Urlaub", "Urlaub"]

    await client.patch(f"/api/absences/{before['id']}", json={"archived": True})
    assert len(fake.events) == 1
    rows = await session.scalars(select(AbsenceCalendarEvent))
    assert len(list(rows)) == 1


async def test_a_refused_calendar_never_fails_the_absence(
    client: httpx2.AsyncClient, session: AsyncSession, user: User, fake: FakeGoogle
) -> None:
    await connect(session, user)
    fake.refused = True
    saved = await absence(client, kind="other", start_date=day(7), end_date=day(7))
    assert saved["kind"] == "other"
    status = (await client.get("/api/calendar/connection")).json()
    assert (status["connected"], status["error"]) == (True, "calendar_reconnect")


async def test_connecting_and_disconnecting(
    client: httpx2.AsyncClient, session: AsyncSession, user: User, fake: FakeGoogle
) -> None:
    await absence(client, kind="vacation", start_date=day(14), end_date=day(16))
    start = await client.get("/api/calendar/connect", params={"next": "/timesheet"})
    assert start.status_code == 303
    to_google = urlsplit(start.headers["location"])
    query = parse_qs(to_google.query)
    assert "calendar.events.owned" in query["scope"][0]
    assert (query["access_type"], query["login_hint"]) == (["offline"], [user.email])

    back = await client.get(
        "/api/calendar/callback", params={"code": "the-code", "state": query["state"][0]}
    )
    assert back.status_code == 303
    assert back.headers["location"] == "/timesheet?calendar=connected"
    assert len(fake.events) == 1
    status = (await client.get("/api/calendar/connection")).json()
    assert (status["connected"], status["google_email"]) == (True, user.email)

    gone = await client.delete("/api/calendar/connection")
    assert gone.status_code == 204
    assert (fake.events, fake.revoked) == ({}, ["refresh-1"])
    assert (await client.get("/api/calendar/connection")).json()["connected"] is False


async def test_only_your_own_google_account(
    client: httpx2.AsyncClient, user: User, fake: FakeGoogle
) -> None:
    fake.email = "private@gmail.com"
    start = await client.get("/api/calendar/connect")
    state = parse_qs(urlsplit(start.headers["location"]).query)["state"][0]
    back = await client.get("/api/calendar/callback", params={"code": "the-code", "state": state})
    assert back.headers["location"] == "/?calendar_error=calendar_wrong_account"
    # A forged state or a cancel at Google connects nothing either.
    forged = await client.get("/api/calendar/callback", params={"code": "x", "state": "nope"})
    assert forged.headers["location"] == "/?calendar_error=calendar_failed"
    cancelled = await client.get("/api/calendar/callback", params={"error": "access_denied"})
    assert cancelled.headers["location"] == "/?calendar_error=calendar_cancelled"
    assert (await client.get("/api/calendar/connection")).json()["connected"] is False


def appointment(event_id: str, start: str, end: str, **extra: object) -> Json:
    return {
        "id": event_id,
        "status": "confirmed",
        "summary": f"Termin {event_id}",
        "start": {"dateTime": start},
        "end": {"dateTime": end},
        **extra,
    }


async def test_appointments_to_book(
    client: httpx2.AsyncClient, session: AsyncSession, user: User, fake: FakeGoogle
) -> None:
    week = {"date_from": "2026-11-09", "date_to": "2026-11-15"}
    # Not connected: nothing to show, and Google isn't asked.
    assert (await client.get("/api/calendar/events", params=week)).json() == {
        "connected": False,
        "error": None,
        "appointments": [],
    }
    await connect(session, user)
    me_declined = [{"email": user.email, "self": True, "responseStatus": "declined"}]
    me_accepted = [{"email": user.email, "self": True, "responseStatus": "accepted"}]
    fake.appointments = [
        appointment("own", "2026-11-10T09:00:00+01:00", "2026-11-10T10:30:00+01:00"),
        appointment(
            "daily_20261111T080000Z",
            "2026-11-11T09:00:00+01:00",
            "2026-11-11T09:15:00+01:00",
            recurringEventId="daily",
            attendees=me_accepted,
        ),
        appointment(
            "declined",
            "2026-11-12T14:00:00+01:00",
            "2026-11-12T15:00:00+01:00",
            attendees=me_declined,
        ),
        appointment(
            "away",
            "2026-11-13T00:00:00+01:00",
            "2026-11-14T00:00:00+01:00",
            eventType="outOfOffice",
        ),
        appointment(
            "gone", "2026-11-13T10:00:00+01:00", "2026-11-13T11:00:00+01:00", status="cancelled"
        ),
        {"id": "allday", "start": {"date": "2026-11-13"}, "end": {"date": "2026-11-14"}},
    ]
    listed = (await client.get("/api/calendar/events", params=week)).json()
    # The whole week in local time.
    assert fake.listed == [
        (datetime(2026, 11, 9, tzinfo=BERLIN), datetime(2026, 11, 16, tzinfo=BERLIN))
    ]
    assert [(a["id"], a["work_date"], a["minutes"]) for a in listed["appointments"]] == [
        ("own", "2026-11-10", 90),
        ("daily_20261111T080000Z", "2026-11-11", 15),
    ]
    assert listed["appointments"][1]["series_id"] == "daily"
    assert listed["appointments"][1]["suggested_task"] is None

    # Booking the daily marks it and suggests its task for the next one.
    customer = await client.post("/api/customers", json={"name": "ACME"})
    project = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    task = (
        await client.post(
            "/api/tasks", json={"project_id": project.json()["id"], "title": "Meetings"}
        )
    ).json()
    entry = await client.post(
        "/api/time-entries",
        json={
            "task_id": task["id"],
            "work_date": "2026-11-11",
            "duration_minutes": 15,
            "calendar_event_id": "daily_20261111T080000Z",
            "calendar_series_id": "daily",
        },
    )
    assert entry.status_code == 201, entry.text
    fake.appointments.append(
        appointment(
            "daily_20261112T080000Z",
            "2026-11-12T09:00:00+01:00",
            "2026-11-12T09:15:00+01:00",
            recurringEventId="daily",
        )
    )
    listed = (await client.get("/api/calendar/events", params=week)).json()["appointments"]
    booked, following = listed[1], listed[2]
    assert booked["entry_ids"] == [entry.json()["id"]]
    assert following["entry_ids"] == []
    assert following["suggested_task"] == {"id": task["id"], "key": "WEB-1", "title": "Meetings"}

    # Taken back at Google: the page says so, and the dialog asks to connect again.
    fake.refused = True
    refused = (await client.get("/api/calendar/events", params=week)).json()
    assert (refused["error"], refused["appointments"]) == ("calendar_reconnect", [])

    too_long = await client.get(
        "/api/calendar/events", params={"date_from": "2026-11-01", "date_to": "2026-12-31"}
    )
    assert too_long.status_code == 422
