"""The plan's conflicts: once per person and week, in the days before and at the start of
the week, added when someone's notifications are read (notifications/lazy.py)."""

from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import date
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.notifications import lazy
from kapok.users.models import User, UserRole
from kapok.workload import service as workload
from kapok.workload.conflicts import CellLoad

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
type ActAs = Callable[[User], AbstractContextManager[None]]

FRIDAY = date(2026, 10, 23)  # before KW 44
KW44 = date(2026, 10, 26)
FULL_DAYS = [480, 480, 480, 480, 480, 0, 0]


@pytest.fixture
def set_today(monkeypatch: pytest.MonkeyPatch) -> Callable[[date], None]:
    def setting(day: date) -> None:
        for module in ("notifications", "workload"):
            monkeypatch.setattr(f"kapok.{module}.router.local_today", lambda: day)

    setting(FRIDAY)
    return setting


class Clock:
    """Stands in for the time the plan was last worked out against."""

    def __init__(self) -> None:
        self.seconds = 0.0

    def __call__(self) -> float:
        return self.seconds


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    clock = Clock()
    monkeypatch.setattr(lazy, "monotonic", clock)
    return clock


@pytest.fixture
def engine_runs(monkeypatch: pytest.MonkeyPatch) -> list[date]:
    """The weeks the plan was worked out for, one per run."""
    runs: list[date] = []
    original = workload.get_week_conflicts

    async def counted(session: AsyncSession, *, week: date, today: date) -> list[CellLoad]:
        runs.append(week)
        return await original(session, week=week, today=today)

    monkeypatch.setattr(workload, "get_week_conflicts", counted)
    return runs


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def person(session: AsyncSession, name: str, **fields: Any) -> User:
    someone = User(email=f"{name.lower()}@example.com", name=name, **fields)
    session.add(someone)
    await session.commit()
    return someone


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    return await person(session, "Anna")


@pytest.fixture
async def ben(session: AsyncSession) -> User:
    return await person(session, "Ben")


@pytest.fixture
async def project(
    client: httpx2.AsyncClient,
    user: User,
    anna: User,
    ben: User,
    set_today: object,
    clock: Clock,
) -> Json:
    """Everyone works 40 h a week."""
    for someone in (user, anna, ben):
        await post(
            client,
            "/api/work-schedules",
            user_id=str(someone.id),
            valid_from="2026-01-05",
            weekday_minutes=FULL_DAYS,
        )
    customer = await post(client, "/api/customers", name="ACME")
    return await post(client, "/api/projects", customer_id=customer["id"], name="Website")


async def week_of_work(
    client: httpx2.AsyncClient, project: Json, minutes: int, *people: User
) -> Json:
    """A task in KW 44 for `people` (nobody if none)."""
    return await post(
        client,
        "/api/tasks",
        project_id=project["id"],
        title="Viel",
        estimate_minutes=minutes,
        start_date=str(KW44),
        due_date="2026-10-30",
        assignee_ids=[str(someone.id) for someone in people],
    )


async def plans(client: httpx2.AsyncClient) -> list[Json]:
    response = await client.get("/api/notifications")
    assert response.status_code == 200, response.text
    return [item["plan"] for item in response.json() if item["kind"] == "plan_conflicts"]


def told(planned: int | None, capacity: int | None, count: int | None, week: date = KW44) -> Json:
    return {
        "week": str(week),
        "planned_minutes": planned,
        "capacity_minutes": capacity,
        "conflict_count": count,
    }


async def test_people_hear_about_their_own_week_and_admins_about_all(
    client: httpx2.AsyncClient,
    project: Json,
    anna: User,
    ben: User,
    act_as: ActAs,
    engine_runs: list[date],
) -> None:
    await week_of_work(client, project, 3000, anna)
    with act_as(anna):
        response = await client.get("/api/notifications")
        [item] = [item for item in response.json() if item["kind"] == "plan_conflicts"]
        # About the whole plan: nobody did it, no project or task.
        assert (item["actor"], item["project"], item["task"]) == (None, None, None)
        assert item["plan"] == told(3000, 2400, None)
        assert len(await plans(client)) == 1  # reading again adds nothing
    with act_as(ben):
        assert await plans(client) == []  # no conflict of his own
    # The admin (`user`) hears how many there are.
    assert await plans(client) == [told(None, None, 1)]
    # Worked out once for everyone.
    assert engine_runs == [KW44]


async def test_an_admins_own_week_and_the_count_come_together(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User
) -> None:
    await week_of_work(client, project, 3000, anna)
    await week_of_work(client, project, 2700, user)
    # Ben's 40 h are all that's free: more than that nobody has is a conflict too.
    await week_of_work(client, project, 3000)
    assert await plans(client) == [told(2700, 2400, 3)]


async def test_nothing_without_conflicts(
    client: httpx2.AsyncClient, project: Json, anna: User, act_as: ActAs
) -> None:
    await week_of_work(client, project, 2400, anna)  # full, not over
    assert await plans(client) == []
    with act_as(anna):
        assert await plans(client) == []


async def test_from_the_friday_before_until_the_wednesday(
    client: httpx2.AsyncClient,
    session: AsyncSession,
    project: Json,
    anna: User,
    act_as: ActAs,
    set_today: Callable[[date], None],
    engine_runs: list[date],
) -> None:
    await week_of_work(client, project, 3000, anna)

    async def told_on(day: date, someone: User) -> list[Json]:
        set_today(day)
        with act_as(someone):
            return await plans(client)

    # Thursday before, and Thursday in the week: no plan is worked out.
    assert await told_on(date(2026, 10, 22), anna) == []
    assert await told_on(date(2026, 10, 29), anna) == []
    assert engine_runs == []
    # Wednesday: the rest of the week, with the days left of it.
    assert await told_on(date(2026, 10, 28), anna) == [told(3000, 1440, None)]

    # The weekend before, and Monday, for others.
    carl = await person(session, "Carl", role=UserRole.ADMIN)
    assert await told_on(date(2026, 10, 25), carl) == [told(None, None, 1)]
    dora = await person(session, "Dora", role=UserRole.ADMIN)
    assert await told_on(date(2026, 10, 26), dora) == [told(None, None, 1)]
    # Friday in the week: the next week has no conflicts.
    assert await told_on(date(2026, 10, 30), anna) == [told(3000, 1440, None)]
    assert engine_runs == [KW44, KW44, KW44, date(2026, 11, 2)]


async def test_the_plan_is_worked_out_at_most_hourly(
    client: httpx2.AsyncClient,
    project: Json,
    anna: User,
    act_as: ActAs,
    clock: Clock,
    engine_runs: list[date],
) -> None:
    with act_as(anna):
        assert await plans(client) == []
        await client.get("/api/notifications/unread-count")
        assert engine_runs == [KW44]

        await week_of_work(client, project, 3000, anna)
        clock.seconds += 59 * 60
        assert await plans(client) == []  # not looked at again yet
        clock.seconds += 60
        assert await plans(client) == [told(3000, 2400, None)]
        assert engine_runs == [KW44, KW44]

        # Once it's there, the plan isn't worked out for that week again.
        clock.seconds += 2 * 60 * 60
        assert len(await plans(client)) == 1
        assert engine_runs == [KW44, KW44]


async def test_a_failed_plan_leaves_the_other_notifications(
    client: httpx2.AsyncClient,
    project: Json,
    anna: User,
    act_as: ActAs,
    monkeypatch: pytest.MonkeyPatch,
    engine_runs: list[date],
) -> None:
    await week_of_work(client, project, 3000, anna)
    await post(
        client,
        "/api/tasks",
        project_id=project["id"],
        title="Bald fällig",
        due_date=str(FRIDAY),
        assignee_ids=[str(anna.id)],
    )
    counted = workload.get_week_conflicts

    async def failing(session: AsyncSession, *, week: date, today: date) -> list[CellLoad]:
        await counted(session, week=week, today=today)
        raise RuntimeError("the database is gone")

    monkeypatch.setattr(workload, "get_week_conflicts", failing)
    with act_as(anna):
        response = await client.get("/api/notifications/unread-count")
        assert response.status_code == 200, response.text
        response = await client.get("/api/notifications")
        assert response.status_code == 200, response.text
        kinds = {item["kind"] for item in response.json()}
        assert "due_soon" in kinds
        assert "plan_conflicts" not in kinds
        # Tried again on the next read, not an hour later.
        monkeypatch.setattr(workload, "get_week_conflicts", counted)
        assert await plans(client) == [told(3000, 2400, None)]
    assert engine_runs == [KW44, KW44, KW44]


async def test_switched_off_or_inactive_hear_nothing(
    client: httpx2.AsyncClient,
    session: AsyncSession,
    project: Json,
    anna: User,
    act_as: ActAs,
    engine_runs: list[date],
) -> None:
    await week_of_work(client, project, 3000, anna)
    with act_as(anna):
        await client.patch("/api/users/me", json={"notifications_off": ["plan_conflicts"]})
        assert await plans(client) == []
    gone = await person(session, "Gone", role=UserRole.ADMIN, active=False)
    with act_as(gone):
        assert await plans(client) == []
    assert engine_runs == []


async def test_the_same_numbers_as_the_conflicts_panel(
    client: httpx2.AsyncClient, project: Json, anna: User, act_as: ActAs
) -> None:
    await week_of_work(client, project, 3000, anna)
    await week_of_work(client, project, 500, anna)
    response = await client.get(
        "/api/workload/conflicts", params={"date_from": "2026-10-19", "weeks": 8}
    )
    [conflict] = response.json()["conflicts"]
    assert (conflict["person_id"], conflict["week"]) == (str(anna.id), str(KW44))
    with act_as(anna):
        assert await plans(client) == [
            told(conflict["minutes"], conflict["capacity_minutes"], None)
        ]
