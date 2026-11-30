"""Budget notifications: a project's budget at 80 % or used up, added when someone's
notifications are read (notifications/lazy.py)."""

import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx2
import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.notifications.kinds import NotificationKind
from kapok.notifications.lazy import budget_threshold
from kapok.projects.models import Project
from kapok.users.models import User, UserRole

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
type ActAs = Callable[[User], AbstractContextManager[None]]

TODAY = date(2026, 10, 15)  # a Thursday


@pytest.fixture
def set_today(monkeypatch: pytest.MonkeyPatch) -> Callable[[date], None]:
    def setting(day: date) -> None:
        monkeypatch.setattr("kapok.notifications.router.local_today", lambda: day)

    setting(TODAY)
    return setting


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
async def project(client: httpx2.AsyncClient, session: AsyncSession, set_today: object) -> Json:
    """ACME Relaunch with 100 h in all, created long ago."""
    customer = await post(client, "/api/customers", name="ACME")
    project = await post(
        client, "/api/projects", customer_id=customer["id"], name="Relaunch", budget_minutes=6000
    )
    await session.execute(
        update(Project)
        .where(Project.id == uuid.UUID(project["id"]))
        .values(created_at=datetime(2026, 1, 1, tzinfo=UTC))
    )
    return project


@pytest.fixture
async def task(client: httpx2.AsyncClient, project: Json) -> Json:
    return await post(client, "/api/tasks", project_id=project["id"], title="Build")


async def log(client: httpx2.AsyncClient, task: Json, day: date, minutes: int) -> None:
    """`minutes` on `day`, in entries of at most a day each."""
    while minutes > 0:
        await post(
            client,
            "/api/time-entries",
            task_id=task["id"],
            work_date=str(day),
            duration_minutes=min(minutes, 1440),
        )
        minutes -= 1440


async def budgets(client: httpx2.AsyncClient) -> list[Json]:
    response = await client.get("/api/notifications")
    assert response.status_code == 200, response.text
    return [item for item in response.json() if item["kind"] == "budget"]


def thresholds(items: list[Json]) -> list[int]:
    return [item["budget"]["threshold"] for item in items]


def test_thresholds() -> None:
    assert budget_threshold(4799, 6000) is None
    assert budget_threshold(4800, 6000) == 80  # 80 %, as the bar turns orange
    assert budget_threshold(5999, 6000) == 80
    assert budget_threshold(6000, 6000) == 100  # used up
    assert budget_threshold(9000, 6000) == 100


async def test_80_and_100_percent_come_once_each(
    client: httpx2.AsyncClient, project: Json, task: Json
) -> None:
    await log(client, task, date(2026, 9, 1), 4700)
    assert await budgets(client) == []

    await log(client, task, date(2026, 10, 14), 100)  # 80 %
    [near] = await budgets(client)
    assert near["actor"] is None
    assert near["project"]["id"] == project["id"]
    assert near["task"] is None
    # The forecast is worked out as the list is read: 100 min in the last 28 days, the
    # 1200 min left last 336 days (none for a monthly budget).
    assert near["budget"] == {
        "threshold": 80,
        "budget_minutes": 6000,
        "month": None,
        "runs_out_on": str(TODAY + timedelta(days=336)),
        "forecast_minutes": None,
    }
    assert len(await budgets(client)) == 1  # reading again adds nothing
    assert (await client.get("/api/notifications/unread-count")).json()["count"] == 1

    await log(client, task, date(2026, 10, 14), 1200)  # used up
    used_up, near = await budgets(client)
    assert (used_up["budget"]["threshold"], near["budget"]["threshold"]) == (100, 80)
    # Used up: no run-out day any more.
    assert used_up["budget"]["runs_out_on"] is None
    assert near["budget"]["runs_out_on"] is None
    assert len(await budgets(client)) == 2


async def test_only_the_highest_threshold_reached(
    client: httpx2.AsyncClient, project: Json, task: Json
) -> None:
    await log(client, task, date(2026, 10, 1), 6500)
    assert thresholds(await budgets(client)) == [100]


async def test_a_raised_budget_can_notify_again(
    client: httpx2.AsyncClient, project: Json, task: Json
) -> None:
    await log(client, task, date(2026, 10, 1), 5000)
    assert thresholds(await budgets(client)) == [80]

    # 200 h: the old notification no longer applies, and 50 h aren't 80 % of it.
    await client.patch(f"/api/projects/{project['id']}", json={"budget_minutes": 12000})
    assert await budgets(client) == []
    await log(client, task, date(2026, 10, 2), 5000)
    [again] = await budgets(client)
    assert (again["budget"]["threshold"], again["budget"]["budget_minutes"]) == (80, 12000)

    # Back to 100 h: that budget was already told (80 %), now it's used up.
    await client.patch(f"/api/projects/{project['id']}", json={"budget_minutes": 6000})
    assert [
        (item["budget"]["threshold"], item["budget"]["budget_minutes"])
        for item in await budgets(client)
    ] == [(100, 6000), (80, 6000)]


async def test_monthly_budgets_come_once_a_month(
    client: httpx2.AsyncClient,
    project: Json,
    task: Json,
    set_today: Callable[[date], None],
) -> None:
    await client.patch(
        f"/api/projects/{project['id']}",
        json={"budget_period": "monthly", "budget_minutes": 2400},
    )
    await log(client, task, date(2026, 9, 10), 2400)  # September's doesn't count in October
    await log(client, task, date(2026, 10, 14), 1920)  # 80 % of October's
    [october] = await budgets(client)
    # 1920 min in the last 28 days, 1920 / 28 a day: the 480 min left last 7 days, and
    # the 16 days left of October add 1097 min.
    assert october["budget"] == {
        "threshold": 80,
        "budget_minutes": 2400,
        "month": "2026-10-01",
        "runs_out_on": "2026-10-22",
        "forecast_minutes": 3017,
    }
    assert len(await budgets(client)) == 1

    # November: October's no longer applies, and nothing is used yet.
    set_today(date(2026, 11, 3))
    assert await budgets(client) == []
    await log(client, task, date(2026, 11, 2), 2000)
    [november] = await budgets(client)
    assert (november["budget"]["threshold"], november["budget"]["month"]) == (80, "2026-11-01")


async def test_who_hears_about_a_budget(
    client: httpx2.AsyncClient,
    session: AsyncSession,
    project: Json,
    task: Json,
    act_as: ActAs,
) -> None:
    anna = await person(session, "Anna")  # assigned to an open task
    ben = await person(session, "Ben")  # logged time on it 10 days ago
    carla = await person(session, "Carla")  # logged time on it 40 days ago
    dora = await person(session, "Dora")  # assigned to a finished task only
    eva = await person(session, "Eva")  # nothing to do with it
    admin = await person(session, "Admin", role=UserRole.ADMIN)
    gone = await person(session, "Gone", role=UserRole.ADMIN, active=False)
    quiet = await person(
        session, "Quiet", role=UserRole.ADMIN, notifications_off=[NotificationKind.BUDGET]
    )

    await client.patch(f"/api/tasks/{task['id']}", json={"assignee_ids": [str(anna.id)]})
    done = await post(
        client,
        "/api/tasks",
        project_id=project["id"],
        title="Done",
        status="done",
        assignee_ids=[str(dora.id)],
    )
    with act_as(ben):
        await log(client, done, TODAY - timedelta(days=10), 60)
    with act_as(carla):
        await log(client, done, TODAY - timedelta(days=40), 60)
    await log(client, task, date(2026, 9, 1), 5880)  # 100 h in all

    told = {}
    for someone in (anna, ben, carla, dora, eva, admin, gone, quiet):
        with act_as(someone):
            told[someone.name] = thresholds(await budgets(client))
    assert told == {
        "Anna": [100],
        "Ben": [100],
        "Carla": [],
        "Dora": [],
        "Eva": [],
        "Admin": [100],
        "Gone": [],
        "Quiet": [],
    }


async def test_never_for_templates_or_archived_projects(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, task: Json
) -> None:
    await log(client, task, date(2026, 10, 1), 6000)
    project_id = uuid.UUID(project["id"])
    # A template has no budget and no time; this one is made one behind the API's back.
    await session.execute(
        update(Project).where(Project.id == project_id).values(is_template=True, customer_id=None)
    )
    assert await budgets(client) == []
    await session.execute(
        update(Project)
        .where(Project.id == project_id)
        .values(is_template=False, customer_id=uuid.UUID(project["customer"]["id"]))
    )
    await client.patch(f"/api/projects/{project['id']}", json={"archived": True})
    assert await budgets(client) == []

    await client.patch(f"/api/projects/{project['id']}", json={"archived": False})
    assert thresholds(await budgets(client)) == [100]
    # What was told disappears with the project.
    await client.patch(f"/api/projects/{project['id']}", json={"archived": True})
    assert await budgets(client) == []


async def test_reading_the_project_chat_leaves_the_budget_unread(
    client: httpx2.AsyncClient, project: Json, task: Json
) -> None:
    await log(client, task, date(2026, 10, 1), 6000)
    await client.post("/api/notifications/read", params={"project_id": project["id"]})
    [used_up] = await budgets(client)
    assert used_up["read_at"] is None
    response = await client.patch(f"/api/notifications/{used_up['id']}", json={"read": True})
    assert response.json()["budget"]["threshold"] == 100
