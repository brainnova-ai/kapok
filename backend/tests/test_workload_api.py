from datetime import date
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]

TODAY = date(2026, 10, 14)  # a Wednesday in KW 42
FULL_DAYS = [480, 480, 480, 480, 480, 0, 0]


@pytest.fixture(autouse=True)
def set_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("kapok.workload.router.local_today", lambda: TODAY)


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def workload(client: httpx2.AsyncClient, **params: str | int) -> Json:
    response = await client.get("/api/workload", params={"date_from": "2026-10-12", **params})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    return anna


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await post(client, "/api/customers", name="ACME")
    return await post(client, "/api/projects", customer_id=customer["id"], name="Website")


async def task(client: httpx2.AsyncClient, project: Json, title: str, **fields: object) -> Json:
    return await post(client, "/api/tasks", project_id=project["id"], title=title, **fields)


async def test_open_tasks_are_spread_over_the_weeks(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User, anna: User
) -> None:
    for person in (user, anna):
        await post(
            client,
            "/api/work-schedules",
            user_id=str(person.id),
            valid_from="2026-01-05",
            weekday_minutes=FULL_DAYS,
        )
    me, her = [str(user.id)], [str(anna.id)]
    concept = await task(
        client, project, "Konzept", estimate_minutes=600, assignee_ids=me, due_date="2026-10-16"
    )
    # Logged time counts against the task's own estimate.
    await post(
        client,
        "/api/time-entries",
        task_id=concept["id"],
        work_date="2026-10-13",
        duration_minutes=120,
    )
    undated = await task(client, project, "Irgendwann", estimate_minutes=300, assignee_ids=her)
    nobody = await task(client, project, "Offen", estimate_minutes=240, due_date="2026-10-16")
    response = await client.patch(
        f"/api/tasks/{nobody['id']}", json={"status": "paused", "add_blocker_ids": [undated["id"]]}
    )
    assert response.status_code == 200, response.text
    unestimated = await task(client, project, "Ohne Schätzung", assignee_ids=me)
    await task(
        client,
        project,
        "Erledigt",
        estimate_minutes=600,
        due_date="2026-10-16",
        status="done",
        assignee_ids=me,
    )
    report = await task(
        client,
        project,
        "Bericht",
        estimate_minutes=60,
        assignee_ids=me,
        due_date="2026-10-18",
        repeat="weekly",
        status="done",
    )
    # Archived projects don't count.
    customer = (await client.get(f"/api/projects/{project['id']}")).json()["customer"]
    old = await post(client, "/api/projects", customer_id=customer["id"], name="Alt")
    await task(client, old, "Vergessen", estimate_minutes=600, due_date="2026-10-16")
    await client.patch(f"/api/projects/{old['id']}", json={"archived": True})

    body = await workload(client, weeks=2)
    assert (body["date_from"], body["date_to"], body["today"]) == (
        "2026-10-12",
        "2026-10-25",
        "2026-10-14",
    )
    assert [
        (p["user"]["name"], p["has_schedule"], p["unestimated_count"]) for p in body["people"]
    ] == [
        ("Anna", True, 0),
        ("Tester", True, 1),
    ]
    assert body["unassigned_unestimated_count"] == 0
    assert body["unestimated_tasks"] == [
        {"id": unestimated["id"], "key": "WEB-4", "title": "Ohne Schätzung"}
    ]
    units = {
        (u["task_id"], u["person_id"], u["week"]): (u["minutes"], u["flags"]) for u in body["units"]
    }
    assert units == {
        (concept["id"], str(user.id), "2026-10-12"): (480, []),
        (undated["id"], str(anna.id), None): (300, []),
        (nobody["id"], None, "2026-10-12"): (240, ["blocked", "paused", "unassigned"]),
        # The repeating task is done this week; next week's is projected.
        (report["id"], str(user.id), "2026-10-19"): (60, ["projected_repeat"]),
    }
    assert {u["source"] for u in body["units"]} == {"task"}
    assert {(t["key"], t["title"]) for t in body["tasks"]} == {
        ("WEB-1", "Konzept"),
        ("WEB-2", "Irgendwann"),
        ("WEB-3", "Offen"),
        ("WEB-6", "Bericht (KW 42)"),
    }
    assert [(p["key"], p["customer"]["name"]) for p in body["projects"]] == [("WEB", "ACME")]
    # From today on: Wednesday to Friday this week.
    capacity = {(c["person_id"], c["week"]): c["minutes"] for c in body["capacity"]}
    assert capacity == {
        (str(anna.id), "2026-10-12"): 3 * 480,
        (str(anna.id), "2026-10-19"): 5 * 480,
        (str(user.id), "2026-10-12"): 3 * 480,
        (str(user.id), "2026-10-19"): 5 * 480,
    }


async def test_work_of_former_teammates_needs_someone(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User, anna: User
) -> None:
    shared = await task(
        client,
        project,
        "Geteilt",
        estimate_minutes=600,
        due_date="2026-10-16",
        assignee_ids=[str(user.id), str(anna.id)],
    )
    # No estimate, and only Anna on it: it needs someone.
    await task(client, project, "Ihre", due_date="2026-10-16", assignee_ids=[str(anna.id)])
    anna.active = False
    await session.commit()

    body = await workload(client)
    assert [p["user"]["name"] for p in body["people"]] == ["Tester"]
    # No weekly hours: everything lands on the due date, flagged.
    assert [(u["task_id"], u["person_id"], u["minutes"], u["flags"]) for u in body["units"]] == [
        (shared["id"], str(user.id), 600, ["no_capacity"])
    ]
    assert (len(body["unestimated_tasks"]), body["unassigned_unestimated_count"]) == (1, 1)


async def test_a_parents_logged_time_counts_when_its_subtask_comes_first(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User
) -> None:
    await schedules(client, user)
    me = [str(user.id)]
    # The parent is the second task; its subtask is the first of its own, so it comes
    # before the parent in the manual order.
    await task(client, project, "Erste")
    parent = await task(
        client, project, "Bau", estimate_minutes=600, due_date="2026-10-30", assignee_ids=me
    )
    await task(client, project, "Teil", parent_id=parent["id"], estimate_minutes=60)
    # Unestimated (and finished): its work was part of the parent's own.
    rest = await task(client, project, "Rest", parent_id=parent["id"], status="done")
    for task_id, minutes in ((parent["id"], 240), (rest["id"], 30)):
        await post(
            client,
            "/api/time-entries",
            task_id=task_id,
            work_date="2026-10-13",
            duration_minutes=minutes,
        )
    # Loaded afresh, as in a real request (the test's session still holds the tasks).
    session.expire_all()

    body = await workload(client, weeks=3)
    # The subtask plans its own hour of the parent's estimate.
    assert (
        sum(u["minutes"] for u in body["units"] if u["task_id"] == parent["id"])
        == 600 - 60 - 240 - 30
    )
    session.expire_all()
    response = await client.get("/api/tasks", params={"status": ["not_started", "in_progress"]})
    assert {t["title"]: t["logged_minutes"] for t in response.json()} == {
        "Erste": 0,
        "Teil": 0,
        "Bau": 240,
    }


async def test_the_week_starts_on_monday_and_the_horizon_has_a_limit(
    client: httpx2.AsyncClient,
) -> None:
    body = await workload(client, date_from="2026-10-15", weeks=26)
    assert (body["date_from"], body["date_to"]) == ("2026-10-12", "2027-04-11")

    response = await client.get("/api/workload", params={"date_from": "2026-10-12", "weeks": 27})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "workload_range_too_long"


async def test_the_weeks_start_within_a_year_of_today(client: httpx2.AsyncClient) -> None:
    for date_from in ("2025-10-14", "2027-10-14"):
        await workload(client, date_from=date_from)
    for date_from in ("2025-10-12", "2027-10-18", "2100-01-04", "9999-12-27"):
        for response in (
            await client.get("/api/workload", params={"date_from": date_from}),
            await client.get("/api/workload/conflicts", params={"date_from": date_from}),
            await client.post(
                "/api/workload/preview", json={"date_from": date_from, "patches": []}
            ),
        ):
            assert response.status_code == 422, response.text
            assert response.json()["detail"]["code"] == "workload_date_out_of_range"


async def reserve(client: httpx2.AsyncClient, project: Json, **fields: object) -> Json:
    """Two days a week (16 h) for someone in KW 42 and 43, unless `fields` say otherwise."""
    body = {"minutes_per_week": 960, "starts_on": "2026-10-12", "ends_on": "2026-10-25"}
    return await post(client, "/api/allocations", project_id=project["id"], **(body | fields))


def reserved(body: Json) -> dict[tuple[str, str | None, str | None], tuple[int, int | None]]:
    """The reservations' units: what the tasks leave uncovered, and all that's reserved."""
    return {
        (u["project_id"], u["person_id"], u["week"]): (u["minutes"], u["reserved_minutes"])
        for u in body["units"]
        if u["source"] == "reservation"
    }


async def test_reservations_count_where_the_tasks_dont_fill_them(
    client: httpx2.AsyncClient, project: Json, anna: User
) -> None:
    await post(
        client,
        "/api/work-schedules",
        user_id=str(anna.id),
        valid_from="2026-01-05",
        weekday_minutes=FULL_DAYS,
    )
    her = str(anna.id)
    # Website: 16 h a week for Anna, partly filled by her task this week.
    await reserve(client, project, user_id=her)
    concept = await task(
        client, project, "Konzept", estimate_minutes=300, assignee_ids=[her], due_date="2026-10-16"
    )
    # Deleted reservations don't count.
    deleted = await reserve(client, project, minutes_per_week=2400)
    response = await client.patch(f"/api/allocations/{deleted['id']}", json={"archived": True})
    assert response.status_code == 200, response.text
    # A project with only a reservation for someone (8 h a week), and one whose
    # reservation starts after the weeks shown.
    beta = await post(client, "/api/customers", name="Beta")
    relaunch = await post(client, "/api/projects", customer_id=beta["id"], name="Relaunch")
    await reserve(client, relaunch, minutes_per_week=480)
    later = await post(client, "/api/projects", customer_id=beta["id"], name="Später")
    await reserve(client, later, starts_on="2026-10-26", ends_on="2026-12-18")

    body = await workload(client, weeks=2)
    # From today on: Wednesday to Friday this week, a fifth of the week each.
    assert reserved(body) == {
        (project["id"], her, "2026-10-12"): (576 - 300, 576),
        (project["id"], her, "2026-10-19"): (960, 960),
        (relaunch["id"], None, "2026-10-12"): (288, 288),
        (relaunch["id"], None, "2026-10-19"): (480, 480),
    }
    assert [
        (u["task_id"], u["person_id"], u["week"], u["minutes"])
        for u in body["units"]
        if u["source"] == "task"
    ] == [(concept["id"], her, "2026-10-12", 300)]
    # Projects with only a reservation are listed too, with their customer.
    assert [(p["name"], p["customer"]["name"]) for p in body["projects"]] == [
        ("Website", "ACME"),
        ("Relaunch", "Beta"),
    ]
    assert [t["title"] for t in body["tasks"]] == ["Konzept"]


async def test_reservations_of_former_teammates_need_someone(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, anna: User
) -> None:
    await reserve(client, project, user_id=str(anna.id))
    anna.active = False
    await session.commit()

    body = await workload(client, weeks=2)
    assert reserved(body) == {
        (project["id"], None, "2026-10-12"): (576, 576),
        (project["id"], None, "2026-10-19"): (960, 960),
    }
    assert [p["name"] for p in body["projects"]] == ["Website"]


async def schedules(client: httpx2.AsyncClient, *people: User) -> None:
    for person in people:
        await post(
            client,
            "/api/work-schedules",
            user_id=str(person.id),
            valid_from="2026-01-05",
            weekday_minutes=FULL_DAYS,
        )


async def conflicts(client: httpx2.AsyncClient, **params: str | int) -> Json:
    response = await client.get(
        "/api/workload/conflicts", params={"date_from": "2026-10-12", "weeks": 4, **params}
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_an_overplanned_week_comes_with_suggestions_to_apply(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User
) -> None:
    await schedules(client, user, anna)
    me = [str(user.id)]
    kw43 = {"start_date": "2026-10-19", "due_date": "2026-10-23", "assignee_ids": me}
    big = await task(client, project, "Groß", estimate_minutes=2400, **kw43)
    small = await task(client, project, "Klein", estimate_minutes=600, **kw43)

    body = await conflicts(client)
    assert (body["date_from"], body["date_to"], body["today"]) == (
        "2026-10-12",
        "2026-11-08",
        "2026-10-14",
    )
    [conflict] = body["conflicts"]
    assert {key: conflict[key] for key in ("person_id", "week", "minutes")} == {
        "person_id": str(user.id),
        "week": "2026-10-19",
        "minutes": 3000,
    }
    assert (conflict["capacity_minutes"], conflict["overflow_minutes"]) == (2400, 600)
    # The smaller share is the more movable.
    assert [(i["task_id"], i["minutes"], i["movable"]) for i in conflict["items"]] == [
        (small["id"], 600, True),
        (big["id"], 2400, True),
    ]
    assert {(t["key"], t["title"]) for t in body["tasks"]} == {
        ("WEB-1", "Groß"),
        ("WEB-2", "Klein"),
    }
    # The plan has the same conflicts, without looking for suggestions.
    plan = await workload(client, weeks=4)
    assert plan["conflicts"] == [{**conflict, "suggestions": []}]
    # No date shift first: Anna takes the small task over, or joins the big one; then the
    # small one a week later. Each patch holds only what it changes.
    assert [(s["move"], s["patch"]) for s in conflict["suggestions"]] == [
        (
            "hand_over",
            {
                "task_ids": [small["id"]],
                "add_assignee_ids": [str(anna.id)],
                "remove_assignee_ids": [str(user.id)],
            },
        ),
        ("hand_over", {"task_ids": [big["id"]], "add_assignee_ids": [str(anna.id)]}),
        (
            "postpone",
            {"task_ids": [small["id"]], "start_date": "2026-10-26", "due_date": "2026-10-30"},
        ),
    ]
    postpone = conflict["suggestions"][2]
    assert {key: postpone[key] for key in ("due_date", "new_due_date", "result")} == {
        "due_date": "2026-10-23",
        "new_due_date": "2026-10-30",
        "result": "resolves",
    }
    assert postpone["cells"] == [
        {
            "person_id": str(user.id),
            "week": "2026-10-19",
            "minutes": 2400,
            "capacity_minutes": 2400,
        },
        {"person_id": str(user.id), "week": "2026-10-26", "minutes": 600, "capacity_minutes": 2400},
    ]

    response = await client.patch("/api/tasks", json=postpone["patch"])
    assert response.status_code == 200, response.text
    assert (await conflicts(client))["conflicts"] == []


async def test_budgets_are_checked_against_the_plan(
    client: httpx2.AsyncClient, project: Json, user: User
) -> None:
    await schedules(client, user)
    me = [str(user.id)]
    await client.patch(f"/api/projects/{project['id']}", json={"budget_minutes": 600})
    work = await task(client, project, "Bau", estimate_minutes=900, assignee_ids=me)
    await post(
        client, "/api/time-entries", task_id=work["id"], work_date="2026-10-13", duration_minutes=60
    )

    # All remaining work (840) against what's left (540), dated or not.
    plan = {
        "project_id": project["id"],
        "period": "total",
        "month": None,
        "planned_minutes": 840,
        "left_minutes": 540,
    }
    assert (await conflicts(client))["budgets"] == [plan]
    assert (await workload(client, weeks=4))["budgets"] == [plan]

    # A monthly budget: this month's plan (from today) against what's left of this month.
    await client.patch(
        f"/api/projects/{project['id']}", json={"budget_minutes": 2000, "budget_period": "monthly"}
    )
    await client.patch(f"/api/tasks/{work['id']}", json={"due_date": "2026-10-30"})
    assert (await conflicts(client))["budgets"] == []


async def test_suggestions_for_later_weeks_count_the_reservations_before_them(
    client: httpx2.AsyncClient, project: Json, user: User
) -> None:
    await schedules(client, user)
    me = [str(user.id)]
    # KW 43 is full with a reservation of another project; KW 44 is shown, over-planned.
    beta = await post(client, "/api/customers", name="Beta")
    relaunch = await post(client, "/api/projects", customer_id=beta["id"], name="Relaunch")
    await reserve(
        client,
        relaunch,
        user_id=me[0],
        minutes_per_week=2400,
        starts_on="2026-10-19",
        ends_on="2026-10-23",
    )
    kw44 = {"start_date": "2026-10-26", "due_date": "2026-10-30", "assignee_ids": me}
    await task(client, project, "Groß", estimate_minutes=2400, **kw44)
    await task(client, project, "Klein", estimate_minutes=1200, **kw44)

    [conflict] = (await conflicts(client, date_from="2026-10-26", weeks=2))["conflicts"]
    assert conflict["week"] == "2026-10-26"
    # Pulled forward into KW 43, either would over-plan it.
    assert [s["move"] for s in conflict["suggestions"]] == ["postpone", "postpone"]


async def test_a_project_with_only_reservations_has_its_budget_checked(
    client: httpx2.AsyncClient, project: Json
) -> None:
    await client.patch(
        f"/api/projects/{project['id']}", json={"budget_minutes": 600, "budget_period": "monthly"}
    )
    await reserve(client, project)
    assert (await conflicts(client))["budgets"] == [
        {
            "project_id": project["id"],
            "period": "monthly",
            "month": "2026-10-01",
            "planned_minutes": 576 + 960,
            "left_minutes": 600,
        }
    ]


async def test_the_preview_shows_the_plan_with_bulk_edits_nothing_saved(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User
) -> None:
    await schedules(client, user, anna)
    work = await task(
        client,
        project,
        "Bau",
        estimate_minutes=600,
        assignee_ids=[str(user.id)],
        start_date="2026-10-19",
        due_date="2026-10-23",
    )
    patch = {
        "task_ids": [work["id"]],
        "start_date": "2026-10-26",
        "due_date": "2026-10-30",
        "add_assignee_ids": [str(anna.id)],
        "remove_assignee_ids": [str(user.id)],
    }
    response = await client.post(
        "/api/workload/preview", json={"date_from": "2026-10-12", "weeks": 3, "patches": [patch]}
    )
    assert response.status_code == 200, response.text
    assert [(u["person_id"], u["week"], u["minutes"]) for u in response.json()["units"]] == [
        (str(anna.id), "2026-10-26", 600)
    ]
    saved = (await client.get(f"/api/tasks/{work['id']}")).json()
    assert (saved["due_date"], [a["name"] for a in saved["assignees"]]) == (
        "2026-10-23",
        ["Tester"],
    )


async def preview(client: httpx2.AsyncClient, *patches: Json) -> Json:
    response = await client.post(
        "/api/workload/preview", json={"date_from": "2026-10-12", "weeks": 3, "patches": patches}
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_the_preview_reopens_and_closes_tasks(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User
) -> None:
    await schedules(client, user)
    me = [str(user.id)]
    kw43 = {"assignee_ids": me, "start_date": "2026-10-19", "due_date": "2026-10-23"}
    done = await task(client, project, "Fertig", estimate_minutes=600, status="done", **kw43)
    await post(
        client,
        "/api/time-entries",
        task_id=done["id"],
        work_date="2026-10-13",
        duration_minutes=240,
    )
    series = await task(
        client, project, "Bericht", estimate_minutes=60, repeat="weekly", status="done", **kw43
    )
    unestimated = await task(client, project, "Ohne Schätzung", **kw43)
    session.expire_all()  # loaded afresh, as in a real request

    reopen = {"task_ids": [done["id"], series["id"]], "status": "in_progress"}
    body = await preview(client, reopen, {"task_ids": [unestimated["id"]], "status": "done"})

    # What's left of them counts again (the series' next task still comes on top).
    assert {(u["task_id"], u["week"], u["minutes"]) for u in body["units"]} == {
        (done["id"], "2026-10-19", 600 - 240),
        (series["id"], "2026-10-19", 60),
        (series["id"], "2026-10-26", 60),
    }
    assert {t["id"] for t in body["tasks"]} == {done["id"], series["id"]}
    # The closed one no longer needs an estimate.
    assert (body["unestimated_tasks"], body["people"][0]["unestimated_count"]) == ([], 0)

    # Reopened without an estimate, it needs one again.
    session.expire_all()
    body = await preview(client)
    assert [t["title"] for t in body["unestimated_tasks"]] == ["Ohne Schätzung"]
    response = await client.patch(f"/api/tasks/{unestimated['id']}", json={"status": "closed"})
    assert response.status_code == 200, response.text
    session.expire_all()
    body = await preview(client, {"task_ids": [unestimated["id"]], "status": "not_started"})
    assert [t["title"] for t in body["unestimated_tasks"]] == ["Ohne Schätzung"]


async def test_the_preview_moves_the_subtasks_of_a_finished_parent(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User
) -> None:
    await schedules(client, user)
    parent = await task(
        client, project, "Bau", status="done", start_date="2026-10-19", due_date="2026-10-23"
    )
    sub = await task(
        client,
        project,
        "Teil",
        parent_id=parent["id"],
        estimate_minutes=600,
        assignee_ids=[str(user.id)],
    )
    session.expire_all()

    body = await preview(
        client, {"task_ids": [parent["id"]], "start_date": "2026-10-26", "due_date": "2026-10-30"}
    )

    assert [(u["task_id"], u["week"], u["minutes"]) for u in body["units"]] == [
        (sub["id"], "2026-10-26", 600)
    ]
