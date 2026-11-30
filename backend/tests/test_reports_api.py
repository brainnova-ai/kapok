from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
# The `act_as` fixture (conftest.py).
type ActAs = Callable[[User], AbstractContextManager[None]]

SEPTEMBER = {"date_from": "2026-09-01", "date_to": "2026-09-30"}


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
async def setup(client: httpx2.AsyncClient, anna: User) -> Json:
    """ACME/Website at 100 €/h with a 10 h budget, Globex/App without a rate."""
    acme = await post(client, "/api/customers", name="ACME", default_hourly_rate_cents=10000)
    globex = await post(client, "/api/customers", name="Globex")
    web = await post(
        client,
        "/api/projects",
        customer_id=acme["id"],
        name="Website",
        budget_minutes=600,
    )
    app = await post(client, "/api/projects", customer_id=globex["id"], name="App")
    billable = await post(
        client, "/api/tasks", project_id=web["id"], title="Build", estimate_minutes=240
    )
    internal = await post(client, "/api/tasks", project_id=web["id"], title="Sync", billable=False)
    unrated = await post(client, "/api/tasks", project_id=app["id"], title="Spec")

    async def log(task: Json, day: str, minutes: int, **extra: object) -> Json:
        return await post(
            client,
            "/api/time-entries",
            task_id=task["id"],
            work_date=day,
            duration_minutes=minutes,
            **extra,
        )

    await log(billable, "2026-09-21", 90)  # Monday
    await log(billable, "2026-09-28", 45, user_id=str(anna.id))  # next Monday
    await log(internal, "2026-09-22", 30)
    await log(unrated, "2026-09-23", 60)
    await log(billable, "2026-08-31", 120)  # August: outside the range, inside the budget
    deleted = await log(billable, "2026-09-24", 600)
    await client.patch(f"/api/time-entries/{deleted['id']}", json={"archived": True})
    await post(client, "/api/time-entries/timer", task_id=billable["id"])  # running: not counted
    return {"web": web, "app": app, "acme": acme}


async def report(client: httpx2.AsyncClient, **params: Any) -> Json:
    response = await client.get("/api/reports/time", params={**SEPTEMBER, **params})
    assert response.status_code == 200, response.text
    return response.json()


async def test_totals(client: httpx2.AsyncClient, setup: Json) -> None:
    body = await report(client)

    assert body["totals"] == {
        "total_minutes": 90 + 45 + 30 + 60,
        "billable_minutes": 90 + 45 + 60,
        "billable_value_cents": 22500,  # 135 min at 100 €/h
        "unrated_billable_minutes": 60,
        # Admins also get the internal costs; nobody has a cost rate here.
        "cost_cents": 0,
        "uncosted_minutes": 90 + 45 + 30 + 60,
    }


async def test_value_bills_hours_rounded_per_entry(client: httpx2.AsyncClient) -> None:
    customer = await post(client, "/api/customers", name="Initech", default_hourly_rate_cents=9550)
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Portal")
    task = await post(client, "/api/tasks", project_id=project["id"], title="Login")
    for _ in range(2):
        await post(
            client,
            "/api/time-entries",
            task_id=task["id"],
            work_date="2026-09-21",
            duration_minutes=50,
        )

    body = await report(client, customer_id=customer["id"])

    # 50 min bill as 0.83 h: 0.83 h at 95.50 €/h = 79.265 € → 79.27 € each, like the
    # hours report's lines (exact minutes would give 79.58 € each).
    assert body["totals"]["billable_value_cents"] == 2 * 7927


async def test_by_customer_project_and_user(
    client: httpx2.AsyncClient, setup: Json, user: User, anna: User
) -> None:
    body = await report(client)

    assert [(c["customer"]["name"], c["total_minutes"]) for c in body["by_customer"]] == [
        ("ACME", 165),
        ("Globex", 60),
    ]
    web, app = body["by_project"]
    assert (web["project"]["key"], web["customer"]["name"]) == ("WEB", "ACME")
    assert (web["total_minutes"], web["billable_minutes"]) == (165, 135)
    # The budget counts all time on the project, August included.
    assert (web["budget_minutes"], web["budget_used_minutes"]) == (600, 285)
    assert web["estimate_minutes"] == 240
    assert (app["budget_minutes"], app["unrated_billable_minutes"]) == (None, 60)
    assert app["estimate_minutes"] is None
    assert [(u["user"]["name"], u["total_minutes"]) for u in body["by_user"]] == [
        ("Anna", 45),
        ("Tester", 180),
    ]


async def test_costs_per_person(
    client: httpx2.AsyncClient, setup: Json, user: User, anna: User, act_as: ActAs
) -> None:
    async def cost_rate(person: User, valid_from: str, hourly_cost_cents: int) -> None:
        await post(
            client,
            "/api/cost-rates",
            user_id=str(person.id),
            valid_from=valid_from,
            hourly_cost_cents=hourly_cost_cents,
        )

    await cost_rate(user, "2026-01-01", 4999)
    await cost_rate(anna, "2026-09-29", 4000)  # starts the day after her only entry

    body = await report(client)

    # Rounded per entry, like the billable value: 1.5 h, 0.5 h and 1 h at 49.99 €/h
    # cost 74.99 + 25.00 + 49.99 € (all 3 h at once would be 149.97 €).
    assert [
        (row["user"]["name"], row["cost_cents"], row["uncosted_minutes"]) for row in body["by_user"]
    ] == [("Anna", 0, 45), ("Tester", 14998, 0)]
    assert (body["totals"]["cost_cents"], body["totals"]["uncosted_minutes"]) == (14998, 45)

    # Members get no cost figures per person either.
    with act_as(anna):
        body = await report(client)
    assert [(row["cost_cents"], row["uncosted_minutes"]) for row in body["by_user"]] == [
        (None, None),
        (None, None),
    ]


async def test_by_user_week(
    client: httpx2.AsyncClient, setup: Json, user: User, anna: User
) -> None:
    body = await report(client)

    weeks = {(w["user_id"], w["week_start"]): w["total_minutes"] for w in body["by_user_week"]}
    assert weeks == {
        (str(user.id), "2026-09-21"): 180,
        (str(anna.id), "2026-09-28"): 45,
    }


async def test_filters(client: httpx2.AsyncClient, setup: Json, anna: User) -> None:
    by_anna = await report(client, user_id=str(anna.id))
    by_project = await report(client, project_id=setup["app"]["id"])
    by_customer = await report(client, customer_id=setup["acme"]["id"])
    one_day = await report(client, date_from="2026-09-22", date_to="2026-09-22")

    assert by_anna["totals"]["total_minutes"] == 45
    assert by_project["totals"]["total_minutes"] == 60
    assert by_customer["totals"]["total_minutes"] == 165
    assert one_day["totals"]["total_minutes"] == 30


async def test_empty_range(client: httpx2.AsyncClient) -> None:
    body = await report(client)

    assert body["totals"]["total_minutes"] == 0
    assert body["by_project"] == []


async def test_estimates_include_projects_without_time_in_the_range(
    client: httpx2.AsyncClient, setup: Json, anna: User
) -> None:
    idle = await post(client, "/api/projects", customer_id=setup["acme"]["id"], name="Idle")
    await post(client, "/api/tasks", project_id=idle["id"], title="Plan", estimate_minutes=60)
    gone = await post(client, "/api/projects", customer_id=setup["acme"]["id"], name="Gone")
    await post(client, "/api/tasks", project_id=gone["id"], title="Old", estimate_minutes=99)
    await client.patch(f"/api/projects/{gone['id']}", json={"archived": True})

    body = await report(client)
    assert [
        (row["project"]["name"], row["estimate_minutes"], row["logged_minutes"])
        for row in body["estimates"]
    ] == [("Idle", 60, 0), ("Website", 240, 285)]  # the App project has no estimate

    # An estimate covers the whole project, so the person filter doesn't apply.
    by_anna = await report(client, user_id=[str(anna.id)])
    assert by_anna["totals"]["total_minutes"] == 45  # the filter does apply to the hours
    assert len(by_anna["estimates"]) == 2
    other_customer = await report(client, customer_id=[setup["app"]["customer"]["id"]])
    assert other_customer["estimates"] == []


async def test_estimates_split_off_the_non_billable_part(
    client: httpx2.AsyncClient, setup: Json
) -> None:
    web = setup["web"]["id"]
    # Website bills by default: its "Sync" task doesn't (no estimate yet, then 2 h).
    tasks = (await client.get("/api/tasks", params={"project_id": web})).json()
    sync = next(task for task in tasks if task["title"] == "Sync")
    await client.patch(f"/api/tasks/{sync['id']}", json={"estimate_minutes": 120})
    # A subtask counts by its own flag when its parent has no estimate.
    parent = await post(client, "/api/tasks", project_id=web, title="Docs")
    await post(
        client,
        "/api/tasks",
        project_id=web,
        parent_id=parent["id"],
        title="Draft",
        billable=False,
        estimate_minutes=30,
    )
    # A project that doesn't bill: all its estimates count, by the project's flag.
    internal = await post(
        client,
        "/api/projects",
        customer_id=setup["acme"]["id"],
        name="Intern",
        billable_default=False,
    )
    await post(client, "/api/tasks", project_id=internal["id"], title="Ops", estimate_minutes=60)

    body = await report(client)
    assert [
        (row["project"]["name"], row["estimate_minutes"], row["non_billable_estimate_minutes"])
        for row in body["estimates"]
    ] == [("Intern", 60, 60), ("Website", 390, 150)]


async def task_report(client: httpx2.AsyncClient, **params: Any) -> list[Json]:
    response = await client.get("/api/reports/tasks", params={**SEPTEMBER, **params})
    assert response.status_code == 200, response.text
    return response.json()


async def test_task_report(client: httpx2.AsyncClient, setup: Json, user: User, anna: User) -> None:
    body = await task_report(client)

    # Most time first; archived entries and running timers don't count.
    assert [(row["task"]["key"], row["total_minutes"]) for row in body] == [
        ("WEB-1", 135),
        ("APP-1", 60),
        ("WEB-2", 30),
    ]
    build = body[0]
    assert (build["task"]["title"], build["task"]["parent"]) == ("Build", None)
    assert (build["project"]["name"], build["customer"]["name"]) == ("Website", "ACME")
    assert (build["billable_minutes"], build["billable_value_cents"]) == (135, 22500)
    assert build["status"] == "in_progress"  # time on it started it
    # The estimate and all time on the task, August included.
    assert (build["estimate_total_minutes"], build["logged_total_minutes"]) == (240, 255)
    assert build["last_work_date"] == "2026-09-28"
    assert [(p["user"]["name"], p["total_minutes"]) for p in build["people"]] == [
        ("Tester", 90),
        ("Anna", 45),
    ]
    assert (body[1]["unrated_billable_minutes"], body[2]["billable_minutes"]) == (60, 0)


async def test_task_report_lists_subtasks_on_their_own(
    client: httpx2.AsyncClient, setup: Json
) -> None:
    build = (await task_report(client))[0]["task"]
    subtask = await post(
        client,
        "/api/tasks",
        project_id=setup["web"]["id"],
        parent_id=build["id"],
        title="Header",
        estimate_minutes=60,
        status="done",
    )
    await post(
        client,
        "/api/time-entries",
        task_id=subtask["id"],
        work_date="2026-09-25",
        duration_minutes=20,
    )

    body = await task_report(client, project_id=setup["web"]["id"])

    # The subtask's time in the range doesn't count for its parent; like on the task page,
    # the parent's estimate covers the subtask's and all its time includes the subtask's.
    assert [
        (
            row["task"]["key"],
            row["total_minutes"],
            row["estimate_total_minutes"],
            row["logged_total_minutes"],
        )
        for row in body
    ] == [
        ("WEB-1", 135, 240, 255 + 20),
        ("WEB-2", 30, None, 30),
        (subtask["key"], 20, 60, 20),
    ]
    row = body[2]
    assert row["task"]["parent"] == {"id": build["id"], "key": "WEB-1", "title": "Build"}
    assert row["status"] == "done"


async def test_task_report_estimates_from_subtasks_only(
    client: httpx2.AsyncClient, setup: Json
) -> None:
    sync = (await task_report(client))[2]["task"]
    await post(
        client,
        "/api/tasks",
        project_id=setup["web"]["id"],
        parent_id=sync["id"],
        title="Agenda",
        estimate_minutes=15,
    )
    archived = await post(
        client,
        "/api/tasks",
        project_id=setup["web"]["id"],
        parent_id=sync["id"],
        title="Old",
        estimate_minutes=99,
    )
    await client.patch(f"/api/tasks/{archived['id']}", json={"archived": True})

    row = (await task_report(client))[2]

    # A parent without an estimate of its own has its active subtasks'.
    assert (row["task"]["key"], row["estimate_total_minutes"]) == ("WEB-2", 15)


async def test_task_report_people_add_up(
    client: httpx2.AsyncClient, setup: Json, user: User, anna: User
) -> None:
    await post(
        client,
        "/api/cost-rates",
        user_id=str(anna.id),
        valid_from="2026-01-01",
        hourly_cost_cents=3000,
    )

    build = (await task_report(client))[0]

    # One row per task, whoever logged the time; the totals cover everyone.
    assert build["total_minutes"] == sum(p["total_minutes"] for p in build["people"])
    assert (build["cost_cents"], build["uncosted_minutes"]) == (2250, 90)  # Anna's 45 min


async def test_task_report_filters(client: httpx2.AsyncClient, setup: Json, anna: User) -> None:
    by_anna = await task_report(client, user_id=str(anna.id))
    by_customer = await task_report(client, customer_id=setup["acme"]["id"])
    one_day = await task_report(client, date_from="2026-09-22", date_to="2026-09-22")
    empty = await task_report(client, date_from="2026-10-01", date_to="2026-10-31")

    # The person filter also narrows who's listed and the last day.
    [build] = by_anna
    assert (build["total_minutes"], build["last_work_date"]) == (45, "2026-09-28")
    assert [p["user"]["name"] for p in build["people"]] == ["Anna"]
    assert [row["task"]["key"] for row in by_customer] == ["WEB-1", "WEB-2"]
    assert [row["task"]["key"] for row in one_day] == ["WEB-2"]
    assert empty == []


async def test_task_report_costs_for_admins_only(
    client: httpx2.AsyncClient, setup: Json, user: User, anna: User, act_as: ActAs
) -> None:
    await post(
        client,
        "/api/cost-rates",
        user_id=str(user.id),
        valid_from="2026-01-01",
        hourly_cost_cents=6000,
    )

    build = (await task_report(client))[0]
    # 90 min at 60 €/h; Anna has no cost rate.
    assert (build["cost_cents"], build["uncosted_minutes"]) == (9000, 45)

    with act_as(anna):
        build = (await task_report(client))[0]
    assert (build["cost_cents"], build["uncosted_minutes"]) == (None, None)


async def paused_report(client: httpx2.AsyncClient, **params: Any) -> list[Json]:
    response = await client.get("/api/reports/paused", params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def test_paused_report(client: httpx2.AsyncClient, setup: Json, anna: User) -> None:
    web, app = setup["web"], setup["app"]

    async def paused_task(project: Json, title: str, **extra: object) -> Json:
        task = await post(client, "/api/tasks", project_id=project["id"], title=title)
        response = await client.patch(
            f"/api/tasks/{task['id']}", json={"status": "paused", **extra}
        )
        assert response.status_code == 200, response.text
        return task

    first = await paused_task(web, "Credentials", assignee_ids=[str(anna.id)])
    await paused_task(web, "Feedback")
    await paused_task(app, "Approval")
    gone = await paused_task(web, "Gone")
    await client.patch(f"/api/tasks/{gone['id']}", json={"archived": True})
    await post(client, "/api/tasks", project_id=web["id"], title="Not paused")

    body = await paused_report(client)
    assert [
        (group["customer"]["name"], [row["task"]["title"] for row in group["tasks"]])
        for group in body
    ] == [("ACME", ["Credentials", "Feedback"]), ("Globex", ["Approval"])]
    row = body[0]["tasks"][0]
    assert row["task"]["key"] == first["key"]
    assert row["project"]["name"] == "Website"
    assert row["paused_since"] <= body[0]["tasks"][1]["paused_since"]  # longest first
    assert [user["name"] for user in row["assignees"]] == ["Anna"]

    by_customer = await paused_report(client, customer_id=[app["customer"]["id"]])
    assert [group["customer"]["name"] for group in by_customer] == ["Globex"]
    by_project = await paused_report(client, project_id=[web["id"]])
    assert [group["customer"]["name"] for group in by_project] == ["ACME"]

    await client.patch(f"/api/projects/{app['id']}", json={"archived": True})
    assert [group["customer"]["name"] for group in await paused_report(client)] == ["ACME"]
