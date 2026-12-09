from collections.abc import Callable
from datetime import date
from typing import Any

import httpx2
import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.tasks import models, service
from kapok.tasks.models import TITLE_MAX
from kapok.tasks.repeat import (
    TaskRepeat,
    next_period,
    period_end,
    period_label,
    period_start,
    with_period,
)
from kapok.tasks.service import spawn_repeats
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
WEEKLY, MONTHLY = TaskRepeat.WEEKLY, TaskRepeat.MONTHLY
TODAY = date(2026, 10, 14)  # a Wednesday in KW 42


@pytest.fixture(autouse=True)
def set_today(monkeypatch: pytest.MonkeyPatch) -> Callable[[date], None]:
    """Fixes the day the tasks code takes as today: TODAY, unless a test changes it."""

    def set_today(day: date) -> None:
        for module in (service, models):
            monkeypatch.setattr(module, "local_today", lambda: day)

    set_today(TODAY)
    return set_today


def test_periods_run_monday_to_sunday_and_through_the_month() -> None:
    thursday = date(2026, 10, 15)
    assert period_start(thursday, WEEKLY) == date(2026, 10, 12)
    assert period_end(thursday, WEEKLY) == date(2026, 10, 18)
    assert period_start(thursday, MONTHLY) == date(2026, 10, 1)
    assert period_end(thursday, MONTHLY) == date(2026, 10, 31)
    assert period_end(date(2028, 2, 3), MONTHLY) == date(2028, 2, 29)  # leap year


def test_next_period_starts_after_the_days_period() -> None:
    assert next_period(date(2026, 10, 12), WEEKLY) == date(2026, 10, 19)
    assert next_period(date(2026, 10, 18), WEEKLY) == date(2026, 10, 19)
    assert next_period(date(2026, 12, 28), WEEKLY) == date(2027, 1, 4)
    assert next_period(date(2027, 1, 1), MONTHLY) == date(2027, 2, 1)
    assert next_period(date(2027, 2, 28), MONTHLY) == date(2027, 3, 1)
    assert next_period(date(2026, 12, 5), MONTHLY) == date(2027, 1, 1)


def test_period_label_and_name() -> None:
    assert period_label(date(2026, 10, 12), WEEKLY) == "KW 42"
    assert period_label(date(2026, 10, 18), WEEKLY) == "KW 42"
    assert period_label(date(2027, 1, 3), WEEKLY) == "KW 53"
    assert period_label(date(2027, 1, 10), WEEKLY) == "KW 01"
    assert period_label(date(2026, 3, 1), MONTHLY) == "Mär. 26"
    assert period_label(date(2027, 10, 31), MONTHLY) == "Okt. 27"
    week, month = date(2026, 10, 12), date(2026, 10, 1)
    assert with_period("Report", week, WEEKLY, TITLE_MAX) == "Report (KW 42)"
    assert with_period("Report (KW 41)", week, WEEKLY, TITLE_MAX) == "Report (KW 42)"
    assert with_period("Report (KW 42)", month, MONTHLY, TITLE_MAX) == "Report (Okt. 26)"
    assert with_period("Report (Phase 2)", month, MONTHLY, TITLE_MAX) == (
        "Report (Phase 2) (Okt. 26)"
    )
    long = with_period("x" * TITLE_MAX, week, WEEKLY, TITLE_MAX)
    assert (len(long), long[-8:]) == (TITLE_MAX, " (KW 42)")


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    response = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    return response.json()


async def create(client: httpx2.AsyncClient, project: Json, **fields: object) -> Json:
    response = await client.post("/api/tasks", json={"project_id": project["id"], **fields})
    assert response.status_code == 201, response.text
    return response.json()


async def update(client: httpx2.AsyncClient, task: Json, **changes: object) -> Json:
    response = await client.patch(f"/api/tasks/{task['id']}", json=changes)
    assert response.status_code == 200, response.text
    return response.json()


async def get(client: httpx2.AsyncClient, task: Json) -> Json:
    return (await client.get(f"/api/tasks/{task['id']}")).json()


async def listed(client: httpx2.AsyncClient, project: Json, *fields: str) -> list[Any]:
    response = await client.get("/api/tasks", params={"project_id": project["id"]})
    return [tuple(task[field] for field in fields) for task in response.json()]


def next_task(task: Json) -> tuple[Any, ...]:
    """When the series' next task appears, and its due date."""
    return (task["repeat_next_on"], task["repeat_next_due"])


async def test_a_weekly_task_appears_on_the_monday_of_its_week(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User
) -> None:
    report = await create(
        client,
        project,
        title="Musterkunde 1",
        start_date="2026-10-14",  # Wednesday of KW 42: due that Sunday
        estimate_minutes=60,
        billable=False,
        description_md="Steps",
        assignee_ids=[str(user.id)],
        repeat="weekly",
    )
    assert (report["title"], report["due_date"]) == ("Musterkunde 1 (KW 42)", "2026-10-18")
    assert next_task(report) == ("2026-10-19", "2026-10-25")
    await create(client, project, title="Step", parent_id=report["id"], estimate_minutes=20)

    assert await spawn_repeats(session, date(2026, 10, 18)) == 0  # Sunday before
    assert await spawn_repeats(session, date(2026, 10, 19)) == 1
    assert await spawn_repeats(session, date(2026, 10, 19)) == 0  # only once

    report = await get(client, report)
    assert report["repeat_next"]["title"] == "Musterkunde 1 (KW 43)"
    # The rule moved on to the new task.
    assert (report["repeat"], *next_task(report)) == (None, None, None)
    following = await get(client, report["repeat_next"])
    assert following["status"] == "not_started"
    assert (following["start_date"], following["due_date"]) == ("2026-10-19", "2026-10-25")
    assert following["repeat"] == "weekly"
    assert next_task(following) == ("2026-10-26", "2026-11-01")
    # Without the subtask, only the parent's own share of the estimate.
    assert following["estimate_minutes"] == 40
    assert following["billable"] is False
    assert following["description_md"] == "Steps"
    assert [a["id"] for a in following["assignees"]] == [str(user.id)]
    assert following["subtask_count"] == 0  # subtasks aren't copied
    events = (await client.get(f"/api/tasks/{following['id']}/activity")).json()
    assert [(e["kind"], e["new_value"]) for e in events] == [("created", "repeat")]


async def test_a_new_rule_never_starts_in_a_period_that_is_over(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    started = await create(
        client, project, title="Report", start_date="2026-10-01", due_date="2026-10-14"
    )
    started = await update(client, started, repeat="weekly")
    assert (started["title"], started["due_date"]) == ("Report (KW 42)", "2026-10-18")
    created = await create(
        client, project, title="Invoice", start_date="2026-09-03", repeat="monthly"
    )
    assert (created["title"], created["due_date"]) == ("Invoice (Okt. 26)", "2026-10-31")

    assert await spawn_repeats(session, TODAY) == 0


async def test_a_due_date_sent_along_sets_the_period(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    task = await create(client, project, title="Rechnung", due_date="2026-07-10")
    task = await update(client, task, repeat="monthly", due_date="2026-07-10")
    assert (task["title"], task["due_date"]) == ("Rechnung (Jul. 26)", "2026-07-10")
    # The months in between are skipped: the series goes on with the current one.
    assert next_task(task) == ("2026-10-01", "2026-10-31")
    created = await create(client, project, title="Report", due_date="2026-10-16", repeat="weekly")
    assert (created["title"], created["due_date"]) == ("Report (KW 42)", "2026-10-16")

    assert await spawn_repeats(session, TODAY) == 1
    assert await spawn_repeats(session, TODAY) == 0
    assert await listed(client, project, "title", "due_date") == [
        ("Rechnung (Jul. 26)", "2026-07-10"),
        ("Report (KW 42)", "2026-10-16"),
        ("Rechnung (Okt. 26)", "2026-10-31"),
    ]


async def test_a_restored_series_continues_with_the_current_period(
    client: httpx2.AsyncClient,
    session: AsyncSession,
    project: Json,
    set_today: Callable[[date], None],
) -> None:
    set_today(date(2025, 10, 15))
    task = await create(client, project, title="Weekly", repeat="weekly")
    await update(client, task, archived=True)
    set_today(TODAY)
    restored = await update(client, task, archived=False)
    assert next_task(restored) == ("2026-10-12", "2026-10-18")  # this week's, not last year's

    assert await spawn_repeats(session, TODAY) == 1
    assert await listed(client, project, "title", "due_date") == [
        ("Weekly (KW 42)", "2025-10-19"),
        ("Weekly (KW 42)", "2026-10-18"),
    ]


async def test_turning_on_repeat_sets_the_due_date(
    client: httpx2.AsyncClient, project: Json
) -> None:
    task = await create(client, project, title="Report", start_date="2026-11-03")
    body = await update(client, task, repeat="monthly")
    assert (body["title"], body["due_date"]) == ("Report (Nov. 26)", "2026-11-30")
    assert next_task(body) == ("2026-12-01", "2026-12-31")

    body = await update(client, task, repeat="weekly")
    assert (body["title"], body["due_date"]) == ("Report (KW 45)", "2026-11-08")
    # A moved due date changes neither the name nor the schedule.
    body = await update(client, task, due_date="2026-11-12")
    assert (body["title"], *next_task(body)) == ("Report (KW 45)", "2026-11-09", "2026-11-15")

    events = (await client.get(f"/api/tasks/{task['id']}/activity")).json()
    repeat = [(e["old_value"], e["new_value"]) for e in events if e["kind"] == "repeat"]
    assert repeat == [(None, "monthly"), ("monthly", "weekly")]


async def test_a_postponed_task_keeps_its_place_in_the_series(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    report = await create(client, project, title="Report", repeat="weekly")
    report = await update(client, report, due_date="2026-10-21")  # into KW 43
    assert report["title"] == "Report (KW 42)"

    assert await spawn_repeats(session, date(2026, 10, 19)) == 1
    assert await spawn_repeats(session, date(2026, 10, 26)) == 1
    assert await listed(client, project, "title", "due_date") == [
        ("Report (KW 42)", "2026-10-21"),
        ("Report (KW 43)", "2026-10-25"),
        ("Report (KW 44)", "2026-11-01"),
    ]


async def test_a_series_stops_when_its_newest_task_does(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    stopped = await create(client, project, title="A", repeat="weekly")
    archived = await create(client, project, title="B", repeat="weekly")
    stopped = await update(client, stopped, repeat=None)
    assert stopped["title"] == "A (KW 42)"  # the name keeps its period
    assert next_task(stopped) == (None, None)
    archived = await update(client, archived, archived=True)
    assert (archived["repeat"], *next_task(archived)) == ("weekly", None, None)

    assert await spawn_repeats(session, date(2026, 10, 20)) == 0


async def test_archived_projects_and_customers_pause_their_series(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    customer = (await client.post("/api/customers", json={"name": "Globex"})).json()
    other = await client.post("/api/projects", json={"customer_id": customer["id"], "name": "App"})
    in_project = await create(client, project, title="A", repeat="weekly")
    in_customer = await create(client, other.json(), title="B", repeat="weekly")
    await client.patch(f"/api/projects/{project['id']}", json={"archived": True})
    await client.patch(f"/api/customers/{customer['id']}", json={"archived": True})

    for task in (in_project, in_customer):
        assert next_task(await get(client, task)) == (None, None)
    assert await spawn_repeats(session, date(2026, 10, 19)) == 0

    await client.patch(f"/api/projects/{project['id']}", json={"archived": False})
    assert next_task(await get(client, in_project)) == ("2026-10-19", "2026-10-25")
    assert await spawn_repeats(session, date(2026, 10, 19)) == 1


async def test_only_active_assignees_carry_over(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User
) -> None:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    report = await create(
        client, project, title="Report", repeat="weekly", assignee_ids=[str(user.id), str(anna.id)]
    )
    anna.active = False
    await session.commit()

    assert await spawn_repeats(session, date(2026, 10, 19)) == 1
    following = await get(client, (await get(client, report))["repeat_next"])
    assert [a["id"] for a in following["assignees"]] == [str(user.id)]


async def test_a_listed_series_shows_each_tasks_own_time(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    report = await create(client, project, title="Report", repeat="weekly")
    await spawn_repeats(session, date(2026, 10, 19))
    following = (await get(client, report))["repeat_next"]
    for task, minutes in ((report, 30), (following, 90)):
        response = await client.post(
            "/api/time-entries",
            json={"task_id": task["id"], "work_date": "2026-10-19", "duration_minutes": minutes},
        )
        assert response.status_code == 201, response.text

    # Nothing loaded yet, as in a request's own session (this one is shared). The newer
    # task comes after the one linking to it, and still gets its own time.
    session.expunge_all()
    assert await listed(client, project, "title", "logged_minutes") == [
        ("Report (KW 42)", 30),
        ("Report (KW 43)", 90),
    ]


async def test_repeating_needs_a_top_level_task_and_the_newest_of_its_series(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    parent = await create(client, project, title="Parent")
    subtask = await create(client, project, title="Sub", parent_id=parent["id"])
    series = await create(client, project, title="Series", repeat="weekly")
    await spawn_repeats(session, date(2026, 10, 19))

    for task, changes in (
        (subtask, {"repeat": "weekly"}),
        (series, {"repeat": "monthly"}),  # already continued in the next task
        # Stopping it from a view that hadn't seen that yet: the task holds no rule any
        # more, but the next one does, so the stop mustn't be silently dropped.
        (series, {"repeat": None}),
    ):
        response = await client.patch(f"/api/tasks/{task['id']}", json=changes)
        assert response.status_code == 422, response.text
        assert response.json()["detail"]["code"] == "task_repeat_invalid"

    latest = (await get(client, series))["repeat_next"]
    response = await client.patch(f"/api/tasks/{latest['id']}", json={"due_date": None})
    assert response.status_code == 422
    # Earlier tasks are ordinary tasks again.
    assert (await update(client, series, due_date=None))["due_date"] is None


async def test_the_spawner_only_selects_and_locks_series_that_are_due(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    await create(client, project, title="Weekly", repeat="weekly")
    await create(client, project, title="Monthly", repeat="monthly")
    select_due = service._select_due_series  # pyright: ignore[reportPrivateUsage]

    async def due(today: date) -> list[str]:
        return sorted(task.title for task in await session.scalars(select_due(today)))

    assert await due(date(2026, 10, 18)) == []
    assert await due(date(2026, 10, 19)) == ["Weekly (KW 42)"]
    assert await due(date(2026, 11, 1)) == ["Monthly (Okt. 26)", "Weekly (KW 42)"]
    # Unlike FOR UPDATE, this doesn't block the key share locks of foreign key checks
    # (e.g. a new subtask), so those can't deadlock with a run.
    sql = str(select_due(TODAY).compile(dialect=postgresql.dialect()))
    assert sql.endswith("FOR NO KEY UPDATE OF tasks SKIP LOCKED")


async def test_a_repeating_retainer_brings_a_new_jour_fixe(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    retainer = await create(client, project, title="Retainer", repeat="monthly")
    assert await spawn_repeats(session, date(2026, 11, 2)) == 1

    following = await get(client, (await get(client, retainer))["repeat_next"])
    assert following["title"] == "Retainer (Nov. 26)"
    subtasks = (await client.get("/api/tasks", params={"parent_id": following["id"]})).json()
    assert [(task["title"], task["jour_fixe"]) for task in subtasks] == [("Jour fixe", True)]
