from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import date
from typing import Any

import httpx2
import pytest
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.capacity.models import Absence, AbsenceKind
from kapok.config import Settings
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
# The `act_as` fixture (conftest.py).
type ActAs = Callable[[User], AbstractContextManager[None]]

FULL_WEEK = [480, 480, 480, 480, 240, 0, 0]  # Mon-Thu 8 h, Fri 4 h


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")  # a member
    session.add(anna)
    await session.commit()
    return anna


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def capacity(client: httpx2.AsyncClient, date_from: str, date_to: str, **params: Any) -> Json:
    response = await client.get(
        "/api/capacity", params={"date_from": date_from, "date_to": date_to, **params}
    )
    assert response.status_code == 200, response.text
    return response.json()


def by_day(body: Json) -> dict[str, Json]:
    return {day["date"]: day for day in body["days"]}


async def log(client: httpx2.AsyncClient, day: str, minutes: int) -> None:
    customer = await post(client, "/api/customers", name=f"C {day} {minutes}")
    project = await post(client, "/api/projects", customer_id=customer["id"], name="P")
    task = await post(client, "/api/tasks", project_id=project["id"], title="T")
    await post(
        client, "/api/time-entries", task_id=task["id"], work_date=day, duration_minutes=minutes
    )


async def test_schedule_versions_and_holidays(client: httpx2.AsyncClient) -> None:
    await post(client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK)
    later = [420, 420, 420, 420, 420, 0, 0]
    await post(client, "/api/work-schedules", valid_from="2026-01-12", weekday_minutes=later)

    days = by_day(await capacity(client, "2026-01-04", "2026-01-12"))
    assert days["2026-01-04"]["scheduled_minutes"] == 0  # before the first version
    assert days["2026-01-05"]["capacity_minutes"] == 480
    # Epiphany is a public holiday in Baden-Württemberg.
    assert days["2026-01-06"]["holiday"] == "Heilige Drei Könige"
    assert (days["2026-01-06"]["scheduled_minutes"], days["2026-01-06"]["capacity_minutes"]) == (
        480,
        0,
    )
    assert days["2026-01-09"]["capacity_minutes"] == 240
    assert days["2026-01-12"]["capacity_minutes"] == 420  # the later version

    versions = (await client.get("/api/work-schedules")).json()
    assert [v["valid_from"] for v in versions] == ["2026-01-12", "2026-01-05"]


async def test_a_taken_date_conflicts_until_archived(client: httpx2.AsyncClient) -> None:
    first = await post(
        client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK
    )
    response = await client.post(
        "/api/work-schedules", json={"valid_from": "2026-01-05", "weekday_minutes": FULL_WEEK}
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "work_schedule_date_taken"

    await client.patch(f"/api/work-schedules/{first['id']}", json={"archived": True})
    days = by_day(await capacity(client, "2026-01-05", "2026-01-05"))
    assert days["2026-01-05"]["scheduled_minutes"] == 0  # the archived version is gone
    await post(client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK)

    response = await client.post(
        "/api/work-schedules", json={"valid_from": "2026-01-05", "weekday_minutes": [480] * 6}
    )
    assert response.status_code == 422  # seven days


async def test_absences_reduce_capacity(client: httpx2.AsyncClient) -> None:
    await post(client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK)
    await post(
        client, "/api/absences", kind="vacation", start_date="2026-01-07", end_date="2026-01-08"
    )
    # Friday the 9th off for only 1:30 h of its 4 h.
    await post(
        client,
        "/api/absences",
        kind="other",
        start_date="2026-01-09",
        end_date="2026-01-09",
        partial_days=[{"date": "2026-01-09", "start": "08:00", "end": "09:30"}],
        note=" Arzt ",
    )
    # Vacation where Tuesday is off for only 6 of its 8 hours...
    vacation = await post(
        client,
        "/api/absences",
        kind="vacation",
        start_date="2026-01-12",
        end_date="2026-01-13",
        partial_days=[{"date": "2026-01-13", "start": "08:00", "end": "14:00"}],
    )
    assert vacation["partial_days"] == [
        {"date": "2026-01-13", "start": "08:00:00", "end": "14:00:00", "minutes": 360}
    ]
    # ...and sick for one more hour that afternoon.
    await post(
        client,
        "/api/absences",
        kind="sick",
        start_date="2026-01-13",
        end_date="2026-01-13",
        partial_days=[{"date": "2026-01-13", "start": "14:00", "end": "15:00"}],
    )

    days = by_day(await capacity(client, "2026-01-05", "2026-01-13"))
    assert days["2026-01-07"]["absences"] == [
        {"kind": "vacation", "start": None, "end": None, "minutes": None}
    ]
    assert days["2026-01-07"]["capacity_minutes"] == 0
    assert days["2026-01-08"]["capacity_minutes"] == 0
    assert days["2026-01-09"]["capacity_minutes"] == 150
    assert days["2026-01-12"]["capacity_minutes"] == 0
    assert [a["kind"] for a in days["2026-01-13"]["absences"]] == ["vacation", "sick"]
    assert days["2026-01-13"]["capacity_minutes"] == 60

    listed = (
        await client.get(
            "/api/absences", params={"date_from": "2026-01-09", "date_to": "2026-01-09"}
        )
    ).json()
    assert [(a["kind"], a["note"]) for a in listed] == [("other", "Arzt")]


@pytest.mark.parametrize(
    "dates",
    [
        {"start_date": "2026-01-09", "end_date": "2026-01-08"},
        # A partial day outside the range, or the same day twice.
        {
            "start_date": "2026-01-08",
            "end_date": "2026-01-09",
            "partial_days": [{"date": "2026-01-10", "start": "08:00", "end": "09:00"}],
        },
        {
            "start_date": "2026-01-08",
            "end_date": "2026-01-09",
            "partial_days": [
                {"date": "2026-01-08", "start": "08:00", "end": "09:00"},
                {"date": "2026-01-08", "start": "10:00", "end": "11:00"},
            ],
        },
        # The end before the start.
        {
            "start_date": "2026-01-08",
            "end_date": "2026-01-08",
            "partial_days": [{"date": "2026-01-08", "start": "12:00", "end": "08:00"}],
        },
    ],
)
async def test_absence_dates_are_checked(client: httpx2.AsyncClient, dates: Json) -> None:
    response = await client.post("/api/absences", json={"kind": "sick", **dates})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "absence_dates_invalid"


async def test_overlapping_absences_count_each_minute_once(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    """Overlaps can't be entered any more, but older ones (or imported) still count once."""
    await post(client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK)

    def absence(day: str, start: str | None = None, end: str | None = None) -> Absence:
        parts = [{"date": day, "start": start, "end": end, "minutes": 0}] if start and end else []
        return Absence(
            user_id=user.id,
            kind=AbsenceKind.OTHER,
            start_date=date.fromisoformat(day),
            end_date=date.fromisoformat(day),
            partial_days=parts,
        )

    # 08:00-12:00 and 10:00-13:00 overlap: 5 hours off, not 7.
    session.add_all(
        [
            absence("2026-01-12", "08:00", "12:00"),
            absence("2026-01-12", "10:00", "13:00"),
            absence("2026-01-12", "15:00", "16:00"),
        ]
    )
    await session.commit()
    days = by_day(await capacity(client, "2026-01-12", "2026-01-13"))
    assert len(days["2026-01-12"]["absences"]) == 3
    assert days["2026-01-12"]["capacity_minutes"] == 480 - 360

    # A whole day on top of it, twice, makes the day 0.
    session.add_all([absence("2026-01-12"), absence("2026-01-12")])
    await session.commit()
    days = by_day(await capacity(client, "2026-01-12", "2026-01-13"))
    assert days["2026-01-12"]["capacity_minutes"] == 0


async def test_one_person_cant_be_away_twice_at_once(
    client: httpx2.AsyncClient, anna: User
) -> None:
    vacation = await post(
        client, "/api/absences", kind="vacation", start_date="2026-01-12", end_date="2026-01-16"
    )
    refused = [
        # A day inside, and a range that reaches into it.
        {"kind": "sick", "start_date": "2026-01-14", "end_date": "2026-01-14"},
        {"kind": "vacation", "start_date": "2026-01-08", "end_date": "2026-01-12"},
        # Hours on a day that is off all day.
        {
            "kind": "other",
            "start_date": "2026-01-16",
            "end_date": "2026-01-16",
            "partial_days": [{"date": "2026-01-16", "start": "08:00", "end": "09:00"}],
        },
    ]
    for body in refused:
        response = await client.post("/api/absences", json=body)
        assert response.status_code == 409, body
        assert response.json() == {"detail": {"code": "absence_overlaps"}}

    # Right after it, another person at the same time, and hours that don't meet: fine.
    await post(client, "/api/absences", kind="sick", start_date="2026-01-19", end_date="2026-01-19")
    await post(
        client,
        "/api/absences",
        kind="vacation",
        start_date="2026-01-12",
        end_date="2026-01-16",
        user_id=str(anna.id),
    )

    def hours(start: str, end: str) -> Json:
        return {
            "kind": "other",
            "start_date": "2026-01-20",
            "end_date": "2026-01-20",
            "partial_days": [{"date": "2026-01-20", "start": start, "end": end}],
        }

    await post(client, "/api/absences", **hours("08:00", "10:00"))
    await post(client, "/api/absences", **hours("10:00", "11:00"))
    assert (await client.post("/api/absences", json=hours("09:00", "12:00"))).status_code == 409

    # Moving the vacation onto the sick day is refused; its own days don't count.
    moved = await client.patch(f"/api/absences/{vacation['id']}", json={"end_date": "2026-01-19"})
    assert moved.status_code == 409
    shortened = await client.patch(
        f"/api/absences/{vacation['id']}", json={"start_date": "2026-01-13"}
    )
    assert shortened.status_code == 200, shortened.text

    # Archived, the days are free; bringing it back while they're taken is refused.
    await client.patch(f"/api/absences/{vacation['id']}", json={"archived": True})
    await post(client, "/api/absences", kind="sick", start_date="2026-01-14", end_date="2026-01-14")
    restored = await client.patch(f"/api/absences/{vacation['id']}", json={"archived": False})
    assert restored.status_code == 409


async def test_overtime_balance_starts_with_the_first_schedule(client: httpx2.AsyncClient) -> None:
    weekdays = [480, 480, 480, 480, 480, 0, 0]
    await post(client, "/api/work-schedules", valid_from="2026-02-02", weekday_minutes=weekdays)
    await log(client, "2026-02-01", 600)  # a Sunday before the first version: doesn't count
    await log(client, "2026-02-02", 540)  # +60
    await log(client, "2026-02-03", 420)  # -60
    await log(client, "2026-02-09", 500)  # +20

    # Feb 2-8: +60 - 60, then Wed-Fri with nothing logged: 3 x -480.
    body = await capacity(client, "2026-02-09", "2026-02-09")
    assert body["has_schedule"] is True
    assert body["balance_before"] == -1440
    assert body["balance_minutes"] == 20
    assert body["balance_after"] == -1420
    assert (body["logged_minutes"], body["capacity_minutes"]) == (500, 480)

    first_week = await capacity(client, "2026-02-01", "2026-02-08")
    assert first_week["balance_before"] == 0
    assert first_week["logged_minutes"] == 1560  # logged time is still shown
    assert first_week["balance_minutes"] == -1440


async def test_without_a_schedule_there_is_no_balance(client: httpx2.AsyncClient) -> None:
    await log(client, "2026-02-02", 300)
    body = await capacity(client, "2026-02-02", "2026-02-08")
    assert (body["has_schedule"], body["balance_after"], body["logged_minutes"]) == (
        False,
        0,
        300,
    )


async def test_only_admins_change_other_peoples_entries(
    client: httpx2.AsyncClient, user: User, anna: User, act_as: ActAs
) -> None:
    # The `user` fixture is an admin: it may enter Anna's absence and hours.
    absence = await post(
        client,
        "/api/absences",
        user_id=str(anna.id),
        kind="sick",
        start_date="2026-01-07",
        end_date="2026-01-07",
    )
    assert absence["user"]["id"] == str(anna.id)
    await post(
        client,
        "/api/work-schedules",
        user_id=str(anna.id),
        valid_from="2026-01-05",
        weekday_minutes=FULL_WEEK,
    )
    mine = await post(
        client, "/api/absences", kind="vacation", start_date="2026-01-12", end_date="2026-01-12"
    )

    with act_as(anna):
        own = await client.patch(f"/api/absences/{absence['id']}", json={"note": "Erkältet"})
        assert own.status_code == 200
        for response in (
            await client.patch(f"/api/absences/{mine['id']}", json={"note": "x"}),
            await client.post(
                "/api/absences",
                json={
                    "user_id": str(user.id),
                    "kind": "sick",
                    "start_date": "2026-01-07",
                    "end_date": "2026-01-07",
                },
            ),
        ):
            assert response.status_code == 403
            assert response.json()["detail"]["code"] == "capacity_forbidden"
        # Everyone sees everyone's capacity and hours.
        others = await capacity(client, "2026-01-05", "2026-01-05", user_id=str(user.id))
        assert others["has_schedule"] is False
        hours = await client.get("/api/work-schedules", params={"user_id": str(anna.id)})
        assert len(hours.json()) == 1


async def test_holidays(client: httpx2.AsyncClient) -> None:
    response = await client.get(
        "/api/holidays", params={"date_from": "2026-06-01", "date_to": "2026-06-30"}
    )
    assert response.json() == [{"date": "2026-06-04", "name": "Fronleichnam"}]


async def test_the_balance_stops_at_today(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Wednesday 11 Feb 2026: Mon and Tue are past, the rest of the week is to come.
    monkeypatch.setattr("kapok.capacity.router.local_today", lambda: date(2026, 2, 11))
    weekdays = [480, 480, 480, 480, 480, 0, 0]
    await post(client, "/api/work-schedules", valid_from="2026-02-09", weekday_minutes=weekdays)
    await log(client, "2026-02-09", 480)
    await log(client, "2026-02-10", 300)

    week = await capacity(client, "2026-02-09", "2026-02-15")
    # Mon 0, Tue -3 h; Wed is today: nothing missing until it's over; Thu and Fri don't
    # count yet.
    assert week["balance_minutes"] == -180
    assert week["capacity_minutes"] == 5 * 480  # the week's Soll is still shown in full
    following = await capacity(client, "2026-02-16", "2026-02-22")
    assert (following["balance_before"], following["balance_minutes"]) == (-180, 0)

    # Time beyond today's capacity counts at once, in the week and before the next one.
    await log(client, "2026-02-11", 600)
    week = await capacity(client, "2026-02-09", "2026-02-15")
    assert week["balance_minutes"] == -180 + 120
    following = await capacity(client, "2026-02-16", "2026-02-22")
    assert following["balance_before"] == -180 + 120
    team = (
        await client.get(
            "/api/capacity/team", params={"date_from": "2026-02-16", "date_to": "2026-02-22"}
        )
    ).json()
    assert [member["balance_before"] for member in team if member["has_schedule"]] == [-60]


async def test_times_with_a_utc_offset_are_rejected(client: httpx2.AsyncClient) -> None:
    response = await client.post(
        "/api/absences",
        json={
            "kind": "other",
            "start_date": "2026-01-09",
            "end_date": "2026-01-09",
            "partial_days": [{"date": "2026-01-09", "start": "08:00:00+02:00", "end": "10:00"}],
        },
    )
    assert response.status_code == 422


@pytest.mark.parametrize("url", ["/api/capacity", "/api/holidays", "/api/capacity/team"])
async def test_ranges_are_limited(client: httpx2.AsyncClient, url: str) -> None:
    for date_from, date_to in (("0001-01-01", "9999-12-31"), ("2026-02-02", "2026-02-01")):
        response = await client.get(url, params={"date_from": date_from, "date_to": date_to})
        assert response.status_code == 422, url
        assert response.json()["detail"]["code"] == "capacity_range_too_long"
    response = await client.get(url, params={"date_from": "2026-01-01", "date_to": "2026-12-31"})
    assert response.status_code == 200


async def test_weekly_hours_start_this_century(client: httpx2.AsyncClient) -> None:
    # Else the balance would add up every day since the year 1 on each request.
    response = await client.post(
        "/api/work-schedules", json={"valid_from": "0001-01-01", "weekday_minutes": FULL_WEEK}
    )
    assert response.status_code == 422
    await post(client, "/api/work-schedules", valid_from="2000-01-01", weekday_minutes=FULL_WEEK)


async def test_admins_still_fix_former_teammates_records(
    client: httpx2.AsyncClient, session: AsyncSession, anna: User
) -> None:
    schedule = await post(
        client,
        "/api/work-schedules",
        user_id=str(anna.id),
        valid_from="2026-01-05",
        weekday_minutes=FULL_WEEK,
    )
    absence = await post(
        client,
        "/api/absences",
        user_id=str(anna.id),
        kind="sick",
        start_date="2026-01-07",
        end_date="2026-01-07",
    )
    anna.active = False
    await session.commit()

    response = await client.patch(f"/api/absences/{absence['id']}", json={"archived": True})
    assert response.status_code == 200, response.text
    response = await client.patch(
        f"/api/work-schedules/{schedule['id']}", json={"weekday_minutes": [0] * 7}
    )
    assert response.status_code == 200, response.text
    # New records for someone who left aren't possible.
    response = await client.post(
        "/api/absences",
        json={
            "user_id": str(anna.id),
            "kind": "sick",
            "start_date": "2026-01-08",
            "end_date": "2026-01-08",
        },
    )
    assert response.json()["detail"]["code"] == "capacity_user_invalid"


async def test_the_team_in_one_request(client: httpx2.AsyncClient, user: User, anna: User) -> None:
    await post(client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK)
    await post(
        client,
        "/api/absences",
        user_id=str(anna.id),
        kind="vacation",
        start_date="2026-01-07",
        end_date="2026-01-07",
    )
    team = (
        await client.get(
            "/api/capacity/team", params={"date_from": "2026-01-05", "date_to": "2026-01-11"}
        )
    ).json()
    by_name = {member["user"]["name"]: member for member in team}
    assert by_name[user.name]["has_schedule"] is True
    assert by_name[user.name]["days"][0]["capacity_minutes"] == 480
    assert by_name["Anna"]["has_schedule"] is False
    assert by_name["Anna"]["days"][2]["absences"][0]["kind"] == "vacation"
    assert by_name["Anna"]["balance_after"] == 0

    schedules = (await client.get("/api/work-schedules/team")).json()
    assert [s["user"]["id"] for s in schedules] == [str(user.id)]


async def test_the_team_week_has_everyones_balance(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    monkeypatch.setattr("kapok.capacity.router.local_today", lambda: date(2026, 1, 14))
    await post(client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK)
    await log(client, "2026-01-12", 540)
    team = (
        await client.get(
            "/api/capacity/team", params={"date_from": "2026-01-12", "date_to": "2026-01-18"}
        )
    ).json()
    mine = next(member for member in team if member["user"]["id"] == str(user.id))
    # The week before missed all 28 h (36 h without the 6th, a holiday); this week
    # counts Monday and Tuesday (today, Wednesday, isn't over yet).
    assert mine["balance_before"] == -1680
    assert mine["balance_minutes"] == 540 - 2 * 480
    assert mine["balance_after"] == -1680 + 540 - 2 * 480
    assert mine["logged_minutes"] == 540


async def test_the_team_balances_match_each_persons_own(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User, anna: User
) -> None:
    monkeypatch.setattr("kapok.capacity.router.local_today", lambda: date(2026, 2, 4))
    await post(client, "/api/work-schedules", valid_from="2026-01-05", weekday_minutes=FULL_WEEK)
    await post(
        client,
        "/api/work-schedules",
        user_id=str(anna.id),
        valid_from="2026-01-19",
        weekday_minutes=[360] * 5 + [0, 0],
    )
    await post(
        client,
        "/api/absences",
        user_id=str(anna.id),
        kind="sick",
        start_date="2026-01-21",
        end_date="2026-01-22",
        partial_days=[{"date": "2026-01-22", "start": "08:00", "end": "10:00"}],
    )
    await log(client, "2026-01-02", 300)  # before the first weekly hours: doesn't count
    await log(client, "2026-01-07", 600)
    await log(client, "2026-02-03", 120)

    params = {"date_from": "2026-02-02", "date_to": "2026-02-08"}
    team = (await client.get("/api/capacity/team", params=params)).json()
    for member in team:
        own = await capacity(client, **params, user_id=member["user"]["id"])
        assert {key: member[key] for key in own} == own
    by_name = {member["user"]["name"]: member for member in team}
    # Two weeks of 6 h days, less a sick day and a sick morning (2 h).
    assert by_name["Anna"]["balance_before"] == -(10 * 360 - 360 - 120)


def test_a_wrong_holiday_state_stops_the_app() -> None:
    with pytest.raises(ValidationError):
        Settings(database_url="postgresql://x", holiday_state="Baden-Württemberg")  # pyright: ignore[reportArgumentType]
