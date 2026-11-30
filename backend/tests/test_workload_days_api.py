from collections.abc import Generator
from datetime import UTC, date, datetime
from typing import Any

import httpx2
import pytest
from cryptography.fernet import Fernet
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.google_calendar import events, service
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]

TODAY = date(2026, 10, 14)  # a Wednesday in KW 42
# 10:00 in Berlin.
NOW = datetime(2026, 10, 14, 8, 0, tzinfo=UTC)
KEY = Fernet.generate_key().decode()


class FakeGoogle:
    """Just enough of Google's calendar to read appointments."""

    def __init__(self) -> None:
        self.appointments: list[Json] = []
        self.listed = 0

    async def access_token(self, refresh_token: str) -> str:
        return "access"

    async def list_events(
        self, access_token: str, time_min: datetime, time_max: datetime
    ) -> list[Json]:
        self.listed += 1
        return self.appointments


@pytest.fixture(autouse=True)
def set_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("kapok.workload.router.local_today", lambda: TODAY)
    monkeypatch.setattr("kapok.workload.router.now", lambda: NOW)


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> Generator[FakeGoogle]:
    fake = FakeGoogle()
    service.use_api(fake)  # pyright: ignore[reportArgumentType]
    monkeypatch.setattr(service, "token_key", lambda: KEY)
    events.forget_busy()
    yield fake
    service.use_api(None)
    events.forget_busy()


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def appointment(start: str, end: str) -> Json:
    return {"id": start, "start": {"dateTime": start}, "end": {"dateTime": end}}


async def test_the_day_plan_fills_my_days_without_appointments(
    client: httpx2.AsyncClient, session: AsyncSession, user: User, fake: FakeGoogle
) -> None:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    for person in (user, anna):
        await post(
            client,
            "/api/work-schedules",
            user_id=str(person.id),
            valid_from="2026-01-05",
            weekday_minutes=[480, 480, 480, 480, 480, 0, 0],
        )
    await service.connect(session, user, google_email=user.email, refresh_token="refresh")
    fake.appointments = [
        # Over by now: in the logged time, or not work.
        appointment("2026-10-14T08:00:00+02:00", "2026-10-14T09:00:00+02:00"),
        appointment("2026-10-14T14:00:00+02:00", "2026-10-14T15:00:00+02:00"),
        appointment("2026-10-15T09:00:00+02:00", "2026-10-15T11:00:00+02:00"),
    ]
    customer = await post(client, "/api/customers", name="ACME")
    web = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    me = [str(user.id)]

    konzept = await post(
        client,
        "/api/tasks",
        project_id=web["id"],
        title="Konzept",
        estimate_minutes=600,
        assignee_ids=me,
        due_date="2026-10-15",
    )
    # 90 minutes logged on it today: an hour and a half less of it, and of today.
    entry = await post(
        client,
        "/api/time-entries",
        task_id=konzept["id"],
        work_date="2026-10-14",
        duration_minutes=90,
    )
    assert entry["duration_minutes"] == 90
    await post(
        client,
        "/api/tasks",
        project_id=web["id"],
        title="Umsetzung",
        estimate_minutes=600,
        assignee_ids=me,
        due_date="2026-10-20",
    )
    # Nicht planbar: no estimate, or no due date.
    await post(client, "/api/tasks", project_id=web["id"], title="Ohne Schätzung", assignee_ids=me)
    await post(
        client,
        "/api/tasks",
        project_id=web["id"],
        title="Ohne Fälligkeit",
        estimate_minutes=60,
        assignee_ids=me,
    )

    params = {"date_from": "2026-10-13", "date_to": "2026-10-16", "user_id": str(user.id)}
    response = await client.get("/api/workload/days", params=params)
    assert response.status_code == 200, response.text
    body = response.json()
    [person] = body["people"]
    assert person["user"]["id"] == str(user.id)
    assert person["calendar"] is True
    keys = {task["id"]: task["key"] for task in body["tasks"]}
    plan = {
        day["date"]: (
            day["appointment_minutes"],
            day["logged_minutes"],
            [
                (keys[w["task_id"]], w["minutes"], w["continued"], w["continues"])
                for w in day["work"]
            ],
        )
        for day in person["days"]
    }
    assert plan == {
        # Yesterday: nothing planned.
        "2026-10-13": (0, 0, []),
        # 480 - 60 (the meeting still ahead) - 90 (logged): 330 of Konzept's 510 left.
        "2026-10-14": (60, 90, [("WEB-1", 330, False, True)]),
        # 480 - 120 of appointments: the rest of Konzept, then Umsetzung.
        "2026-10-15": (120, 0, [("WEB-1", 180, True, False), ("WEB-2", 180, False, True)]),
        "2026-10-16": (0, 0, [("WEB-2", 420, True, False)]),
    }
    assert [task["title"] for task in person["unplannable"]] == [
        "Ohne Schätzung",
        "Ohne Fälligkeit",
    ]
    assert [project["id"] for project in body["projects"]] == [web["id"]]

    # Everyone: Anna has no calendar and nothing to do.
    everyone = (await client.get("/api/workload/days", params={**params, "user_id": []})).json()
    by_id = {p["user"]["id"]: p for p in everyone["people"]}
    assert by_id[str(anna.id)]["calendar"] is False
    assert all(day["work"] == [] for day in by_id[str(anna.id)]["days"])
    # The appointments were read once and kept.
    assert fake.listed == 1

    too_long = await client.get(
        "/api/workload/days", params={"date_from": "2026-10-01", "date_to": "2026-12-31"}
    )
    assert too_long.status_code == 422
    assert too_long.json()["detail"]["code"] == "workload_range_too_long"
