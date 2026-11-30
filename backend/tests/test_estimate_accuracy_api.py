import uuid
from datetime import datetime, timedelta
from typing import Any

import httpx2
import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.activity.models import ActivityEvent, ActivityKind
from kapok.dates import local_today
from kapok.tasks.models import Task
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]

SEPTEMBER = {"date_from": "2026-09-01", "date_to": "2026-09-30"}
IN_SEPTEMBER = "2026-09-15T10:00:00Z"


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    return anna


@pytest.fixture
async def web(client: httpx2.AsyncClient) -> Json:
    acme = await post(client, "/api/customers", name="ACME")
    return await post(client, "/api/projects", customer_id=acme["id"], name="Website")


async def task(
    client: httpx2.AsyncClient,
    project: Json,
    *,
    estimate: int | None = 60,
    logged: int = 0,
    **extra: object,
) -> Json:
    """A task with `logged` minutes of finished time on it."""
    created = await post(
        client,
        "/api/tasks",
        project_id=project["id"],
        title="Task",
        estimate_minutes=estimate,
        **extra,
    )
    if logged:
        await log(client, created, logged)
    return created


async def log(client: httpx2.AsyncClient, task: Json, minutes: int, **extra: object) -> Json:
    return await post(
        client,
        "/api/time-entries",
        task_id=task["id"],
        work_date="2026-09-10",
        duration_minutes=minutes,
        **extra,
    )


async def set_status(
    client: httpx2.AsyncClient, session: AsyncSession, task: Json, status: str, at: str
) -> None:
    """Changes the status through the API, then dates the history's entry for it `at`."""
    response = await client.patch(f"/api/tasks/{task['id']}", json={"status": status})
    assert response.status_code == 200, response.text
    event = await session.scalar(
        select(ActivityEvent)
        .where(
            ActivityEvent.task_id == uuid.UUID(task["id"]),
            ActivityEvent.kind == ActivityKind.STATUS,
        )
        .order_by(ActivityEvent.id.desc())
        .limit(1)
    )
    assert event is not None
    event.created_at = datetime.fromisoformat(at)
    await session.commit()


async def done(
    client: httpx2.AsyncClient, session: AsyncSession, task: Json, at: str = IN_SEPTEMBER
) -> None:
    await set_status(client, session, task, "done", at)


async def report(client: httpx2.AsyncClient, **params: Any) -> Json:
    response = await client.get("/api/reports/estimate-accuracy", params={**SEPTEMBER, **params})
    assert response.status_code == 200, response.text
    return response.json()


async def test_logged_time_against_the_estimate(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json, anna: User
) -> None:
    build = await task(client, web, logged=60)
    await log(client, build, 30, user_id=str(anna.id))  # anyone's time counts
    deleted = await log(client, build, 600)
    await client.patch(f"/api/time-entries/{deleted['id']}", json={"archived": True})
    await post(client, "/api/time-entries/timer", task_id=build["id"])  # running: not counted
    await done(client, session, build)

    body = await report(client)

    assert body["overall"] == {"median_ratio": 1.5, "task_count": 1, "unlogged_count": 0}
    [row] = body["by_project"]
    assert (row["project"]["name"], row["customer"]["name"]) == ("Website", "ACME")
    assert (row["median_ratio"], row["task_count"]) == (1.5, 1)
    assert body["by_user"] == []  # nobody is assigned


async def test_status_change_from_the_api(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json
) -> None:
    build = await task(client, web, logged=90)
    response = await client.patch(f"/api/tasks/{build['id']}", json={"status": "done"})
    assert response.status_code == 200, response.text

    today = local_today()
    body = await report(
        client,
        date_from=(today - timedelta(days=1)).isoformat(),
        date_to=(today + timedelta(days=1)).isoformat(),
    )

    assert body["overall"]["task_count"] == 1


async def test_created_as_done(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json
) -> None:
    # No change to done in the history: it was finished when it was created.
    created = await task(client, web, logged=90, status="done")
    row = await session.get(Task, uuid.UUID(created["id"]))
    assert row is not None
    row.created_at = datetime.fromisoformat(IN_SEPTEMBER)
    await session.commit()

    body = await report(client)

    assert body["overall"] == {"median_ratio": 1.5, "task_count": 1, "unlogged_count": 0}


async def test_finished_before_the_history_was_kept(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json
) -> None:
    # Created in August, done in September, before tasks had a history: its last change.
    created = await task(client, web, logged=90, status="done")
    await session.execute(
        delete(ActivityEvent).where(ActivityEvent.task_id == uuid.UUID(created["id"]))
    )
    row = await session.get(Task, uuid.UUID(created["id"]))
    assert row is not None
    row.created_at = datetime.fromisoformat("2026-08-10T10:00:00Z")
    row.updated_at = datetime.fromisoformat(IN_SEPTEMBER)
    await session.commit()

    assert (await report(client))["overall"]["task_count"] == 1
    august = await report(client, date_from="2026-08-01", date_to="2026-08-31")
    assert august["overall"] is None


async def test_finish_day_in_the_team_time_zone(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json
) -> None:
    late = await task(client, web, logged=60)
    # 22:30 UTC on 30 September is half past midnight on 1 October in Berlin.
    await done(client, session, late, "2026-09-30T22:30:00Z")

    assert (await report(client))["overall"] is None
    october = await report(client, date_from="2026-10-01", date_to="2026-10-31")
    assert october["overall"]["task_count"] == 1


async def test_done_counts_closed_does_not(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json
) -> None:
    await done(client, session, await task(client, web, logged=120))
    obsolete = await task(client, web, logged=30)
    await set_status(client, session, obsolete, "closed", IN_SEPTEMBER)

    body = await report(client)

    assert body["overall"] == {"median_ratio": 2.0, "task_count": 1, "unlogged_count": 0}


async def test_reopened_tasks(client: httpx2.AsyncClient, session: AsyncSession, web: Json) -> None:
    # Done in August, reopened, done again in September: counts in September only.
    again = await task(client, web, logged=60)
    await done(client, session, again, "2026-08-20T10:00:00Z")
    await set_status(client, session, again, "in_progress", "2026-08-25T10:00:00Z")
    await done(client, session, again, "2026-09-10T10:00:00Z")
    # Done in September but reopened: not done any more.
    reopened = await task(client, web, logged=60)
    await done(client, session, reopened, "2026-09-05T10:00:00Z")
    await set_status(client, session, reopened, "in_progress", "2026-09-07T10:00:00Z")

    august = await report(client, date_from="2026-08-01", date_to="2026-08-31")
    september = await report(client)

    assert august["overall"] is None
    assert september["overall"]["task_count"] == 1


async def test_left_out(client: httpx2.AsyncClient, session: AsyncSession, web: Json) -> None:
    await done(client, session, await task(client, web, estimate=None, logged=60))
    await done(client, session, await task(client, web, estimate=0, logged=60))
    await done(client, session, await task(client, web, logged=60), "2026-10-02T10:00:00Z")
    archived = await task(client, web, logged=60)
    await done(client, session, archived)
    await client.patch(f"/api/tasks/{archived['id']}", json={"archived": True})
    await task(client, web, logged=60)  # never done

    assert await report(client) == {"overall": None, "by_user": [], "by_project": []}


async def test_parents_count_with_their_subtasks(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json, user: User, anna: User
) -> None:
    parent = await task(client, web, estimate=60, logged=30, assignee_ids=[str(user.id)])
    subtask = await task(
        client, web, estimate=30, logged=90, parent_id=parent["id"], assignee_ids=[str(anna.id)]
    )
    await done(client, session, subtask)
    await done(client, session, parent)

    body = await report(client)

    # The parent's estimate covers the subtask: 2:00 h of 1:00 h. The subtask on its own.
    assert [(row["user"]["name"], row["median_ratio"]) for row in body["by_user"]] == [
        ("Anna", 3.0),
        ("Tester", 2.0),
    ]
    assert (body["overall"]["median_ratio"], body["overall"]["task_count"]) == (2.5, 2)


async def test_several_assignees(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json, user: User, anna: User
) -> None:
    both = [str(user.id), str(anna.id)]
    await done(client, session, await task(client, web, logged=120, assignee_ids=both))
    await done(client, session, await task(client, web, logged=60, assignee_ids=[str(anna.id)]))
    await done(client, session, await task(client, web, logged=30))  # unassigned

    body = await report(client)

    # Each task once overall; the shared one for both of them.
    assert body["overall"] == {"median_ratio": 1.0, "task_count": 3, "unlogged_count": 0}
    assert [
        (row["user"]["name"], row["median_ratio"], row["task_count"]) for row in body["by_user"]
    ] == [("Anna", 1.5, 2), ("Tester", 2.0, 1)]

    # The person filter keeps their tasks, and only them in the rows.
    by_anna = await report(client, user_id=[str(anna.id)])
    assert (by_anna["overall"]["median_ratio"], by_anna["overall"]["task_count"]) == (1.5, 2)
    assert [row["user"]["name"] for row in by_anna["by_user"]] == ["Anna"]


async def test_median_includes_tasks_without_time(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json
) -> None:
    for minutes in (0, 60, 120, 180):
        await done(client, session, await task(client, web, logged=minutes))

    body = await report(client)

    # 0, 1, 2 and 3: the middle two average to 1.5.
    assert body["overall"] == {"median_ratio": 1.5, "task_count": 4, "unlogged_count": 1}
    assert body["by_project"][0]["unlogged_count"] == 1


async def test_per_project_and_filters(
    client: httpx2.AsyncClient, session: AsyncSession, web: Json
) -> None:
    globex = await post(client, "/api/customers", name="Globex")
    app = await post(client, "/api/projects", customer_id=globex["id"], name="App")
    await done(client, session, await task(client, web, logged=60))
    await done(client, session, await task(client, app, logged=30))
    await done(client, session, await task(client, app, logged=90))
    # Like its time in the time report, an archived project's work still counts.
    await client.patch(f"/api/projects/{app['id']}", json={"archived": True})

    body = await report(client)

    assert [
        (row["project"]["name"], row["median_ratio"], row["task_count"])
        for row in body["by_project"]
    ] == [("Website", 1.0, 1), ("App", 1.0, 2)]
    assert body["overall"]["task_count"] == 3

    by_project = await report(client, project_id=[app["id"]])
    assert [row["project"]["name"] for row in by_project["by_project"]] == ["App"]
    by_customer = await report(client, customer_id=[web["customer"]["id"]])
    assert [row["project"]["name"] for row in by_customer["by_project"]] == ["Website"]
