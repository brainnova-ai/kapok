import uuid
from datetime import date, timedelta
from typing import Any

import httpx2
import pytest
from sqlalchemy import func
from sqlalchemy import update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.dates import local_today
from kapok.tasks.models import Task, task_assignees
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    response = await client.post(
        "/api/projects",
        json={"customer_id": customer.json()["id"], "name": "Website"},
    )
    return response.json()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    return anna


async def create(client: httpx2.AsyncClient, project: Json, title: str, **extra: object) -> Json:
    response = await client.post(
        "/api/tasks", json={"project_id": project["id"], "title": title, **extra}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def update(client: httpx2.AsyncClient, task: Json, **changes: object) -> httpx2.Response:
    return await client.patch(f"/api/tasks/{task['id']}", json=changes)


async def list_tasks(client: httpx2.AsyncClient, **params: Any) -> list[str]:
    response = await client.get("/api/tasks", params=params)
    assert response.status_code == 200, response.text
    return [task["key"] for task in response.json()]


async def test_create_and_get(client: httpx2.AsyncClient, project: Json, user: User) -> None:
    created = await create(client, project, "  Launch page  ")

    assert created["key"] == "WEB-1"
    assert created["title"] == "Launch page"
    assert created["status"] == "not_started"
    assert created["project"] == {
        "id": project["id"],
        "key": "WEB",
        "name": "Website",
        "color": "teal",
        "is_template": False,
    }
    assert created["parent"] is None
    assert created["created_by_id"] == str(user.id)
    # A single task also lists the tasks waiting on it.
    detail: Json = {**created, "blocks": []}
    assert (await client.get(f"/api/tasks/{created['id']}")).json() == detail
    assert (await client.get("/api/tasks/by-key/web-1")).json() == detail


async def test_numbers_count_up_per_project(client: httpx2.AsyncClient, project: Json) -> None:
    first = await create(client, project, "First")
    second = await create(client, project, "Second")
    subtask = await create(client, project, "Sub", parent_id=first["id"])

    assert [first["key"], second["key"], subtask["key"]] == ["WEB-1", "WEB-2", "WEB-3"]


async def test_new_tasks_go_last_on_their_level(client: httpx2.AsyncClient, project: Json) -> None:
    first = await create(client, project, "First")
    second = await create(client, project, "Second")
    sub_a = await create(client, project, "Sub A", parent_id=first["id"])
    sub_b = await create(client, project, "Sub B", parent_id=first["id"])

    assert first["position"] < second["position"]
    assert sub_a["position"] < sub_b["position"]


async def test_subtasks(client: httpx2.AsyncClient, project: Json) -> None:
    parent = await create(client, project, "Parent")
    done = await create(client, project, "Done", parent_id=parent["id"], status="done")
    await create(client, project, "Open", parent_id=parent["id"])

    reloaded = (await client.get(f"/api/tasks/{parent['id']}")).json()

    assert done["parent"] == {"id": parent["id"], "key": "WEB-1", "title": "Parent"}
    assert (reloaded["subtask_count"], reloaded["subtask_done_count"]) == (2, 1)
    assert await list_tasks(client, parent_id=parent["id"]) == ["WEB-2", "WEB-3"]
    assert await list_tasks(client, project_id=project["id"], top_level_only=True) == ["WEB-1"]


async def test_subtasks_are_only_one_level_deep(client: httpx2.AsyncClient, project: Json) -> None:
    parent = await create(client, project, "Parent")
    subtask = await create(client, project, "Sub", parent_id=parent["id"])

    response = await client.post(
        "/api/tasks",
        json={"project_id": project["id"], "title": "Too deep", "parent_id": subtask["id"]},
    )

    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "task_parent_invalid"}}


async def test_parent_must_be_in_the_same_project(
    client: httpx2.AsyncClient, project: Json
) -> None:
    other = await client.post(
        "/api/projects",
        json={"customer_id": project["customer"]["id"], "name": "App"},
    )
    parent = await create(client, other.json(), "Parent elsewhere")

    response = await client.post(
        "/api/tasks",
        json={"project_id": project["id"], "title": "Sub", "parent_id": parent["id"]},
    )

    assert response.json()["detail"]["code"] == "task_parent_invalid"


async def test_billable_inherits_from_the_project(
    client: httpx2.AsyncClient, project: Json
) -> None:
    inherited = await create(client, project, "Inherited")
    own = await create(client, project, "Own", billable=False)

    assert (inherited["billable"], inherited["billable_effective"]) == (None, True)
    assert (own["billable"], own["billable_effective"]) == (False, False)

    await client.patch(f"/api/projects/{project['id']}", json={"billable_default": False})
    reloaded = (await client.get(f"/api/tasks/{inherited['id']}")).json()
    assert reloaded["billable_effective"] is False

    back = await update(client, own, billable=None)
    assert back.json()["billable"] is None


async def test_assignees_are_replaced_as_a_set(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User
) -> None:
    task = await create(client, project, "Task", assignee_ids=[str(user.id), str(anna.id)])
    assert [a["name"] for a in task["assignees"]] == ["Anna", "Tester"]

    response = await update(client, task, assignee_ids=[str(anna.id)])
    assert [a["name"] for a in response.json()["assignees"]] == ["Anna"]

    response = await update(client, task, assignee_ids=[])
    assert response.json()["assignees"] == []


async def test_unknown_or_inactive_assignee_is_rejected(
    client: httpx2.AsyncClient, project: Json, session: AsyncSession
) -> None:
    gone = User(email="gone@example.com", name="Gone", active=False)
    session.add(gone)
    await session.commit()

    for assignee in [uuid.uuid7(), gone.id]:
        response = await client.post(
            "/api/tasks",
            json={"project_id": project["id"], "title": "T", "assignee_ids": [str(assignee)]},
        )
        assert response.status_code == 422
        assert response.json() == {"detail": {"code": "task_assignee_invalid"}}


async def test_start_must_not_be_after_due(client: httpx2.AsyncClient, project: Json) -> None:
    rejected = await client.post(
        "/api/tasks",
        json={
            "project_id": project["id"],
            "title": "T",
            "start_date": "2026-10-02",
            "due_date": "2026-10-01",
        },
    )
    task = await create(client, project, "T", due_date="2026-10-01")
    rejected_update = await update(client, task, start_date="2026-10-05")

    for response in [rejected, rejected_update]:
        assert response.status_code == 422
        assert response.json() == {"detail": {"code": "task_dates_invalid"}}


async def test_dates_must_lie_in_this_century(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    out_of_range = {"detail": {"code": "task_date_out_of_range"}}
    response = await client.post(
        "/api/tasks",
        json={"project_id": project["id"], "title": "T", "due_date": "2206-10-01"},
    )
    assert (response.status_code, response.json()) == (422, out_of_range)
    task = await create(client, project, "T", due_date="2026-10-01")
    response = await update(client, task, start_date="1999-12-31")
    assert (response.status_code, response.json()) == (422, out_of_range)
    response = await client.patch(
        "/api/tasks", json={"task_ids": [task["id"]], "due_date": "2100-01-01"}
    )
    assert (response.status_code, response.json()) == (422, out_of_range)
    edges = await update(client, task, start_date="2000-01-01", due_date="2099-12-31")
    assert edges.status_code == 200, edges.text

    # One already saved outside (imported) doesn't block other changes.
    await session.execute(
        sql_update(Task).where(Task.id == uuid.UUID(task["id"])).values(due_date=date(2206, 1, 1))
    )
    await session.commit()
    assert (await update(client, task, title="Renamed")).status_code == 200


async def test_update_changes_only_sent_fields(client: httpx2.AsyncClient, project: Json) -> None:
    task = await create(client, project, "Task", description_md="# Hi", due_date="2026-10-01")

    response = await update(client, task, status="in_progress", position=0.5)

    assert response.status_code == 200
    body = response.json()
    assert (body["status"], body["position"]) == ("in_progress", 0.5)
    assert (body["title"], body["description_md"], body["due_date"]) == (
        "Task",
        "# Hi",
        "2026-10-01",
    )


async def test_list_filters(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User
) -> None:
    await create(client, project, "Mine", assignee_ids=[str(user.id)], due_date="2026-10-01")
    await create(client, project, "Annas", assignee_ids=[str(anna.id)], status="in_progress")
    await create(client, project, "Done", status="done", due_date="2026-10-10")

    assert await list_tasks(client, assignee_id=str(user.id)) == ["WEB-1"]
    assert await list_tasks(client, assignee_id=[str(user.id), str(anna.id)]) == [
        "WEB-1",
        "WEB-2",
    ]
    assert await list_tasks(client, status=["not_started", "in_progress"]) == ["WEB-1", "WEB-2"]
    assert await list_tasks(client, due_from="2026-10-05") == ["WEB-3"]
    assert await list_tasks(client, due_to="2026-10-05") == ["WEB-1"]


async def test_by_customer_and_newly_assigned(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json, user: User, anna: User
) -> None:
    other = await client.post("/api/customers", json={"name": "Other"})
    elsewhere = await client.post(
        "/api/projects", json={"customer_id": other.json()["id"], "name": "Elsewhere"}
    )
    old = await create(client, project, "Old", assignee_ids=[str(user.id)])
    await create(client, elsewhere.json(), "Theirs", assignee_ids=[str(user.id)])
    # Assigned two weeks ago.
    await session.execute(
        sql_update(task_assignees)
        .where(task_assignees.c.task_id == uuid.UUID(old["id"]))
        .values(assigned_at=func.now() - timedelta(days=14))
    )
    # Anna's task handed to me today counts as new for me.
    handed = await create(client, project, "Handed", assignee_ids=[str(anna.id)])
    await update(client, handed, assignee_ids=[str(anna.id), str(user.id)])

    assert await list_tasks(client, customer_id=project["customer"]["id"]) == ["WEB-1", "WEB-2"]
    since = (local_today() - timedelta(days=7)).isoformat()
    assert await list_tasks(client, assignee_id=str(user.id), assigned_since=since) == [
        "ELS-1",
        "WEB-2",
    ]
    # Anna had hers before that.
    assert await list_tasks(client, assignee_id=str(anna.id), assigned_since=since) == ["WEB-2"]


async def test_list_is_in_manual_order(client: httpx2.AsyncClient, project: Json) -> None:
    await create(client, project, "First")
    second = await create(client, project, "Second")

    await update(client, second, position=0.5)

    assert await list_tasks(client, project_id=project["id"]) == ["WEB-2", "WEB-1"]


async def test_archiving_a_task_archives_its_subtasks(
    client: httpx2.AsyncClient, project: Json
) -> None:
    parent = await create(client, project, "Parent")
    await create(client, project, "Sub", parent_id=parent["id"])
    archived_before = await create(client, project, "Old sub", parent_id=parent["id"])
    await update(client, archived_before, archived=True)

    await update(client, parent, archived=True)
    assert await list_tasks(client, project_id=project["id"]) == []

    restored = await update(client, parent, archived=False)
    assert restored.json()["archived_at"] is None
    # The subtask archived on its own before stays archived.
    assert await list_tasks(client, project_id=project["id"]) == ["WEB-1", "WEB-2"]
    assert restored.json()["subtask_count"] == 1


async def test_unknown_task_returns_404(client: httpx2.AsyncClient, project: Json) -> None:
    missing = uuid.uuid7()

    for response in [
        await client.get(f"/api/tasks/{missing}"),
        await client.get("/api/tasks/by-key/WEB-99"),
        await client.get("/api/tasks/by-key/not-a-key"),
        await client.patch(f"/api/tasks/{missing}", json={"title": "x"}),
    ]:
        assert response.status_code == 404
        assert response.json() == {"detail": {"code": "task_not_found"}}


async def test_unknown_project_returns_404(client: httpx2.AsyncClient) -> None:
    response = await client.post("/api/tasks", json={"project_id": str(uuid.uuid7()), "title": "T"})

    assert response.json() == {"detail": {"code": "project_not_found"}}


async def test_estimate_can_be_set_and_cleared(client: httpx2.AsyncClient, project: Json) -> None:
    task = await create(client, project, "Task", estimate_minutes=90)
    assert (task["estimate_minutes"], task["estimate_total_minutes"]) == (90, 90)

    cleared = (await update(client, task, estimate_minutes=None)).json()
    assert (cleared["estimate_minutes"], cleared["estimate_total_minutes"]) == (None, None)


@pytest.mark.parametrize("minutes", [-1, 10_000 * 60 + 1, 1.5])
async def test_invalid_estimate_is_rejected(
    client: httpx2.AsyncClient, project: Json, minutes: float
) -> None:
    response = await client.post(
        "/api/tasks", json={"project_id": project["id"], "title": "T", "estimate_minutes": minutes}
    )
    assert response.status_code == 422
    task = await create(client, project, "Task")
    assert (await update(client, task, estimate_minutes=minutes)).status_code == 422


def estimates(task: Json) -> tuple[int | None, int | None, int]:
    return (
        task["estimate_minutes"],
        task["estimate_total_minutes"],
        task["subtask_estimate_minutes"],
    )


async def test_parent_estimate_covers_its_subtasks(
    client: httpx2.AsyncClient, project: Json
) -> None:
    parent = await create(client, project, "Parent", estimate_minutes=120)
    await create(client, project, "Unestimated", parent_id=parent["id"])
    reloaded = (await client.get(f"/api/tasks/{parent['id']}")).json()
    assert estimates(reloaded) == (120, 120, 0)

    first = await create(client, project, "First", parent_id=parent["id"], estimate_minutes=60)
    await create(client, project, "Second", parent_id=parent["id"], estimate_minutes=30)
    reloaded = (await client.get(f"/api/tasks/{parent['id']}")).json()
    assert estimates(reloaded) == (120, 120, 90)
    project_read = (await client.get(f"/api/projects/{project['id']}")).json()
    assert project_read["estimate_minutes"] == 120

    # Without the parent's own, the subtasks' add up.
    await update(client, first, archived=True)
    cleared = (await update(client, parent, estimate_minutes=None)).json()
    assert estimates(cleared) == (None, 30, 30)
    project_read = (await client.get(f"/api/projects/{project['id']}")).json()
    assert project_read["estimate_minutes"] == 30


async def test_subtasks_cannot_exceed_the_parent_estimate(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    parent = await create(client, project, "Parent", estimate_minutes=120)
    first = await create(client, project, "First", parent_id=parent["id"], estimate_minutes=90)

    over = {"detail": {"code": "task_estimate_over_parent"}}
    response = await client.post(
        "/api/tasks",
        json={
            "project_id": project["id"],
            "parent_id": parent["id"],
            "title": "Second",
            "estimate_minutes": 31,
        },
    )
    assert (response.status_code, response.json()) == (422, over)
    second = await create(client, project, "Second", parent_id=parent["id"], estimate_minutes=30)
    response = await update(client, first, estimate_minutes=91)
    assert (response.status_code, response.json()) == (422, over)
    response = await update(client, parent, estimate_minutes=119)
    assert (response.status_code, response.json()) == (422, over)
    assert (await update(client, first, estimate_minutes=60)).status_code == 200

    # Archived subtasks don't count, but can't come back over the parent's.
    assert (await update(client, second, archived=True)).status_code == 200
    assert (await update(client, parent, estimate_minutes=60)).status_code == 200
    response = await update(client, second, archived=False)
    assert (response.status_code, response.json()) == (422, over)
    reloaded = (await client.get(f"/api/tasks/{second['id']}")).json()
    assert reloaded["archived_at"] is not None

    # A family that is already over (imported, or migrated and capped at the limit) can be
    # fixed step by step: only a change that takes it further over is refused.
    await session.execute(
        sql_update(Task).where(Task.id == uuid.UUID(parent["id"])).values(estimate_minutes=30)
    )
    await session.commit()
    assert (await update(client, parent, estimate_minutes=30, title="P")).status_code == 200
    assert (await update(client, first, estimate_minutes=60)).status_code == 200
    response = await update(client, first, estimate_minutes=61)
    assert (response.status_code, response.json()) == (422, over)
    response = await update(client, parent, estimate_minutes=29)
    assert (response.status_code, response.json()) == (422, over)
    response = await client.post(
        "/api/tasks",
        json={
            "project_id": project["id"],
            "parent_id": parent["id"],
            "title": "Third",
            "estimate_minutes": 1,
        },
    )
    assert (response.status_code, response.json()) == (422, over)
    assert (await update(client, first, estimate_minutes=50)).status_code == 200
    assert (await update(client, parent, estimate_minutes=40)).status_code == 200
    assert (await update(client, parent, estimate_minutes=60)).status_code == 200

    # Without a parent estimate there's no limit.
    assert (await update(client, parent, estimate_minutes=None)).status_code == 200
    assert (await update(client, second, archived=False)).status_code == 200
    assert (await update(client, first, estimate_minutes=600)).status_code == 200


async def test_logged_minutes_include_subtasks(client: httpx2.AsyncClient, project: Json) -> None:
    parent = await create(client, project, "Parent")
    subtask = await create(client, project, "Subtask", parent_id=parent["id"])
    archived = await create(client, project, "Archived", parent_id=parent["id"])

    async def log(task: Json, minutes: int) -> Json:
        response = await client.post(
            "/api/time-entries",
            json={"task_id": task["id"], "work_date": "2026-09-21", "duration_minutes": minutes},
        )
        assert response.status_code == 201, response.text
        return response.json()

    await log(parent, 30)
    await log(subtask, 45)
    await log(archived, 100)
    await update(client, archived, archived=True)
    deleted = await log(parent, 500)
    await client.patch(f"/api/time-entries/{deleted['id']}", json={"archived": True})
    await client.post("/api/time-entries/timer", json={"task_id": parent["id"]})  # running

    reloaded = (await client.get(f"/api/tasks/{parent['id']}")).json()
    assert (reloaded["logged_minutes"], reloaded["logged_total_minutes"]) == (30, 75)
    [listed] = (await client.get("/api/tasks", params={"parent_id": parent["id"]})).json()
    assert (listed["logged_minutes"], listed["logged_total_minutes"]) == (45, 45)


async def test_project_totals(client: httpx2.AsyncClient, project: Json) -> None:
    assert (project["estimate_minutes"], project["logged_minutes"]) == (None, 0)

    await create(client, project, "Plain", estimate_minutes=120)
    parent = await create(client, project, "Parent", estimate_minutes=600)
    await create(client, project, "Subtask", parent_id=parent["id"], estimate_minutes=60)
    # Without a parent estimate, the subtasks' count.
    loose = await create(client, project, "Loose")
    await create(client, project, "Part", parent_id=loose["id"], estimate_minutes=30)
    gone = await create(client, project, "Gone", estimate_minutes=1000)
    for task, minutes in ((parent, 50), (gone, 20)):
        response = await client.post(
            "/api/time-entries",
            json={"task_id": task["id"], "work_date": "2026-09-21", "duration_minutes": minutes},
        )
        assert response.status_code == 201, response.text
    await update(client, gone, archived=True)

    # Estimates skip archived tasks; time logged on them still counts, like for the budget.
    # The parent's estimate covers its subtask's.
    reloaded = (await client.get(f"/api/projects/{project['id']}")).json()
    assert (reloaded["estimate_minutes"], reloaded["logged_minutes"]) == (120 + 600 + 30, 70)


async def test_paused_is_an_open_status(client: httpx2.AsyncClient, project: Json) -> None:
    paused = await create(client, project, "Paused", status="paused")
    await create(client, project, "Working")

    assert await list_tasks(client, status=["paused"]) == [paused["key"]]
    # "Open" lists include it.
    assert paused["key"] in await list_tasks(
        client, status=["not_started", "in_progress", "paused"]
    )


async def blocked_by(client: httpx2.AsyncClient, task: Json) -> list[str]:
    response = await client.get(f"/api/tasks/{task['id']}")
    return [blocker["key"] for blocker in response.json()["blocked_by"]]


async def test_blockers_show_on_both_tasks(client: httpx2.AsyncClient, project: Json) -> None:
    launch = await create(client, project, "Launch")
    design = await create(client, project, "Design")
    server = await create(client, project, "Server", parent_id=design["id"])

    response = await update(client, launch, add_blocker_ids=[server["id"], design["id"]])
    assert response.status_code == 200, response.text
    assert response.json()["blocked_by"] == [
        {"id": design["id"], "key": "WEB-2", "title": "Design", "status": "not_started"},
        {"id": server["id"], "key": "WEB-3", "title": "Server", "status": "not_started"},
    ]
    # The tasks waiting on one come with that task alone, not with lists.
    blocks = (await client.get(f"/api/tasks/{design['id']}")).json()["blocks"]
    assert [task["key"] for task in blocks] == ["WEB-1"]
    by_key = (await client.get("/api/tasks/by-key/WEB-2")).json()["blocks"]
    assert [task["key"] for task in by_key] == ["WEB-1"]
    listed = (await client.get("/api/tasks", params={"project_id": project["id"]})).json()
    assert all("blocks" not in task for task in listed)

    await update(client, launch, remove_blocker_ids=[server["id"]])
    assert await blocked_by(client, launch) == ["WEB-2"]
    # Removing what isn't linked, or adding what is, changes nothing.
    await update(client, launch, remove_blocker_ids=[server["id"]], add_blocker_ids=[design["id"]])
    assert await blocked_by(client, launch) == ["WEB-2"]


async def test_archived_blockers(client: httpx2.AsyncClient, project: Json) -> None:
    """Archived blockers drop out of the lists and come back with a restore; they don't
    get in the way of other changes, and can be removed."""
    launch = await create(client, project, "Launch")
    design = await create(client, project, "Design")
    copy = await create(client, project, "Copy")
    await update(client, launch, add_blocker_ids=[design["id"], copy["id"]])

    await update(client, design, archived=True)
    assert await blocked_by(client, launch) == ["WEB-3"]
    # Removing another blocker works while one is archived (was a 422).
    response = await update(client, launch, remove_blocker_ids=[copy["id"]])
    assert response.status_code == 200, response.text
    await update(client, design, archived=False)
    assert await blocked_by(client, launch) == ["WEB-2"]

    await update(client, design, archived=True)
    await update(client, launch, remove_blocker_ids=[design["id"]])
    await update(client, design, archived=False)
    assert await blocked_by(client, launch) == []


async def test_blockers_are_checked(client: httpx2.AsyncClient, project: Json) -> None:
    a = await create(client, project, "A")
    b = await create(client, project, "B")
    c = await create(client, project, "C")
    archived = await create(client, project, "Old")
    await update(client, archived, archived=True)
    customer = await client.post("/api/customers", json={"name": "Other"})
    other_project = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "App"}
    )
    elsewhere = await create(client, other_project.json(), "Elsewhere")

    assert (await update(client, b, add_blocker_ids=[c["id"]])).status_code == 200
    assert (await update(client, a, add_blocker_ids=[b["id"]])).status_code == 200
    # A waits on B, B on C: C may not wait on A (or B), nor anything on itself.
    for task, blockers in (
        (b, [a["id"]]),
        (c, [a["id"]]),
        (c, [b["id"]]),
        (a, [a["id"]]),
        (a, [elsewhere["id"]]),
        (a, [archived["id"]]),
        (a, [str(uuid.uuid4())]),
    ):
        response = await update(client, task, add_blocker_ids=blockers)
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "task_blocker_invalid"
    # Removing never runs into the check.
    assert (await update(client, a, remove_blocker_ids=[b["id"]])).status_code == 200


async def test_archived_tasks_dont_close_circles(client: httpx2.AsyncClient, project: Json) -> None:
    """The review's case: archived Z waits on T, N waits on Z. N may block T now; when Z
    comes back, its own link that would close the circle is dropped and noted."""
    t = await create(client, project, "T")
    z = await create(client, project, "Z")
    n = await create(client, project, "N")
    await update(client, z, add_blocker_ids=[t["id"]])
    await update(client, n, add_blocker_ids=[z["id"]])
    await update(client, z, archived=True)

    response = await update(client, t, add_blocker_ids=[n["id"]])
    assert response.status_code == 200, response.text

    await update(client, z, archived=False)
    assert await blocked_by(client, z) == []  # Z on T would close T → N → Z → T
    assert await blocked_by(client, n) == ["WEB-2"]
    assert await blocked_by(client, t) == ["WEB-3"]
    events = (await client.get(f"/api/tasks/{z['id']}/activity")).json()
    restore = {event["kind"]: event["new_value"] for event in events[-2:]}
    assert restore == {"restored": None, "blockers": []}


async def test_blocked_filter(client: httpx2.AsyncClient, project: Json) -> None:
    launch = await create(client, project, "Launch")
    design = await create(client, project, "Design")
    copy = await create(client, project, "Copy")
    await update(client, launch, add_blocker_ids=[design["id"], copy["id"]])
    await update(client, design, status="done")

    assert await list_tasks(client, blocked=True) == ["WEB-1"]  # Copy is still open
    await update(client, copy, status="closed")
    assert await list_tasks(client, blocked=True) == []
    assert await list_tasks(client, blocked=False) == ["WEB-1", "WEB-2", "WEB-3"]


async def test_finished_tasks_arent_blocked(client: httpx2.AsyncClient, project: Json) -> None:
    """A task closed as obsolete waits on nobody, even with an open blocker."""
    launch = await create(client, project, "Launch")
    design = await create(client, project, "Design")
    await update(client, launch, add_blocker_ids=[design["id"]])
    await update(client, launch, status="closed")

    assert await list_tasks(client, blocked=True) == []
    assert "WEB-1" in await list_tasks(client, blocked=False)


async def bulk(client: httpx2.AsyncClient, tasks: list[Json], **changes: object) -> httpx2.Response:
    return await client.patch(
        "/api/tasks", json={"task_ids": [task["id"] for task in tasks], **changes}
    )


async def test_bulk_status_and_due_date(client: httpx2.AsyncClient, project: Json) -> None:
    tasks = [await create(client, project, f"Task {n}") for n in range(3)]

    response = await bulk(client, tasks, status="done", due_date="2026-11-30")
    assert response.status_code == 200, response.text
    assert [(t["status"], t["due_date"]) for t in response.json()] == [("done", "2026-11-30")] * 3

    # Only what is sent changes; an explicit null clears the due date.
    response = await bulk(client, tasks[:2], due_date=None)
    assert [(t["status"], t["due_date"]) for t in response.json()] == [("done", None)] * 2
    assert (await client.get(f"/api/tasks/{tasks[2]['id']}")).json()["due_date"] == "2026-11-30"


async def test_bulk_start_date_moves_with_the_due_date(
    client: httpx2.AsyncClient, project: Json
) -> None:
    task = await create(client, project, "Task", start_date="2026-11-02", due_date="2026-11-06")

    # Both later at once: the new start is after the old due date, but before the new one.
    response = await bulk(client, [task], start_date="2026-11-09", due_date="2026-11-13")
    assert response.status_code == 200, response.text
    [moved] = response.json()
    assert (moved["start_date"], moved["due_date"]) == ("2026-11-09", "2026-11-13")

    # A start after the due date that stays is refused.
    response = await bulk(client, [task], start_date="2026-11-20")
    assert response.json() == {"detail": {"code": "task_dates_invalid"}}


async def test_bulk_adds_and_removes_one_person(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User
) -> None:
    both = await create(client, project, "Both", assignee_ids=[str(user.id), str(anna.id)])
    mine = await create(client, project, "Mine", assignee_ids=[str(user.id)])
    nobody = await create(client, project, "Nobody")

    response = await bulk(client, [both, mine, nobody], add_assignee_ids=[str(anna.id)])
    names = [[a["name"] for a in t["assignees"]] for t in response.json()]
    assert names == [["Anna", "Tester"], ["Anna", "Tester"], ["Anna"]]

    response = await bulk(client, [both, mine, nobody], remove_assignee_ids=[str(user.id)])
    assert [[a["name"] for a in t["assignees"]] for t in response.json()] == [["Anna"]] * 3


async def test_bulk_billable_null_inherits(client: httpx2.AsyncClient, project: Json) -> None:
    tasks = [await create(client, project, f"Task {n}") for n in range(2)]

    response = await bulk(client, tasks, billable=False)
    assert [(t["billable"], t["billable_effective"]) for t in response.json()] == [
        (False, False)
    ] * 2
    response = await bulk(client, tasks, billable=None)
    assert [(t["billable"], t["billable_effective"]) for t in response.json()] == [(None, True)] * 2


async def test_bulk_is_all_or_nothing(client: httpx2.AsyncClient, project: Json) -> None:
    early = await create(client, project, "Early")
    late = await create(client, project, "Late", start_date="2026-12-01")

    # The due date is before one task's start: neither task changes.
    response = await bulk(client, [early, late], status="done", due_date="2026-11-30")
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "task_dates_invalid"}}
    # An unknown task: nothing changes either.
    response = await client.patch(
        "/api/tasks", json={"task_ids": [early["id"], str(uuid.uuid7())], "status": "done"}
    )
    assert response.status_code == 404
    assert response.json() == {"detail": {"code": "task_not_found"}}

    for task in [early, late]:
        current = (await client.get(f"/api/tasks/{task['id']}")).json()
        assert (current["status"], current["due_date"]) == ("not_started", None)


async def test_bulk_cannot_clear_the_due_date_of_a_repeating_task(
    client: httpx2.AsyncClient, project: Json
) -> None:
    plain = await create(client, project, "Plain", due_date="2026-11-30")
    weekly = await create(client, project, "Weekly", repeat="weekly", due_date="2026-11-30")

    response = await bulk(client, [plain, weekly], status="done", due_date=None)
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "task_repeat_invalid"}}

    for task in [plain, weekly]:
        current = (await client.get(f"/api/tasks/{task['id']}")).json()
        assert (current["status"], current["due_date"]) == ("not_started", "2026-11-30")

    # Moving the due date is fine; the repeating task keeps its rule.
    response = await bulk(client, [plain, weekly], due_date="2026-12-15")
    assert response.status_code == 200, response.text
    assert [(t["due_date"], t["repeat"]) for t in response.json()] == [
        ("2026-12-15", None),
        ("2026-12-15", "weekly"),
    ]


async def test_bulk_records_the_history_per_task(client: httpx2.AsyncClient, project: Json) -> None:
    tasks = [await create(client, project, f"Task {n}") for n in range(2)]

    await bulk(client, tasks, status="in_progress")
    for task in tasks:
        events = (await client.get(f"/api/tasks/{task['id']}/activity")).json()
        assert [(e["kind"], e["new_value"]) for e in events[1:]] == [("status", "in_progress")]
