from typing import Any

import httpx2
import pytest

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


async def post(client: httpx2.AsyncClient, path: str, **body: object) -> Json:
    response = await client.post(path, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def new_project(client: httpx2.AsyncClient, name: str, customer: str = "ACME") -> Json:
    customers = (await client.get("/api/customers")).json()
    found = [c for c in customers if c["name"] == customer]
    owner = found[0] if found else await post(client, "/api/customers", name=customer)
    return await post(client, "/api/projects", customer_id=owner["id"], name=name)


@pytest.fixture
async def website(client: httpx2.AsyncClient) -> Json:
    return await new_project(client, "Website")


@pytest.fixture
async def app_project(client: httpx2.AsyncClient) -> Json:
    return await new_project(client, "App")


async def create(client: httpx2.AsyncClient, project: Json, title: str, **extra: object) -> Json:
    return await post(client, "/api/tasks", project_id=project["id"], title=title, **extra)


async def move(
    client: httpx2.AsyncClient, task: Json, project: Json, parent: Json | None = None
) -> httpx2.Response:
    body = {"project_id": project["id"], "parent_id": None if parent is None else parent["id"]}
    return await client.post(f"/api/tasks/{task['id']}/move", json=body)


async def moved(
    client: httpx2.AsyncClient, task: Json, project: Json, parent: Json | None = None
) -> Json:
    response = await move(client, task, project, parent)
    assert response.status_code == 200, response.text
    return response.json()


def code(response: httpx2.Response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]["code"]


async def get(client: httpx2.AsyncClient, task: Json) -> Json:
    return (await client.get(f"/api/tasks/{task['id']}")).json()


async def history(client: httpx2.AsyncClient, task: Json, kind: str) -> list[Json]:
    events = (await client.get(f"/api/tasks/{task['id']}/activity")).json()
    return [event for event in events if event["kind"] == kind]


async def test_a_subtask_moves_to_another_parent(client: httpx2.AsyncClient, website: Json) -> None:
    design = await create(client, website, "Design")
    build = await create(client, website, "Build")
    await create(client, website, "Pages", parent_id=build["id"])
    logo = await create(client, website, "Logo", parent_id=design["id"])

    result = await moved(client, logo, website, build)

    assert result["key"] == logo["key"]  # same project, same key
    assert result["parent"]["id"] == build["id"]
    assert (await get(client, design))["subtask_count"] == 0
    assert (await get(client, build))["subtask_count"] == 2
    [event] = await history(client, logo, "moved")
    assert event["old_value"] == [
        {"key": "WEB-4", "project": "Website", "parent_key": "WEB-1", "parent_title": "Design"}
    ]
    assert event["new_value"] == [
        {"key": "WEB-4", "project": "Website", "parent_key": "WEB-2", "parent_title": "Build"}
    ]


async def test_a_subtask_becomes_a_top_level_task_and_back(
    client: httpx2.AsyncClient, website: Json
) -> None:
    design = await create(client, website, "Design")
    later = await create(client, website, "Later")
    logo = await create(client, website, "Logo", parent_id=design["id"])

    top = await moved(client, logo, website)
    assert top["parent"] is None
    assert top["position"] > later["position"]  # at the end

    back = await moved(client, logo, website, later)
    assert back["parent"]["id"] == later["id"]


async def test_moving_to_where_it_is_changes_nothing(
    client: httpx2.AsyncClient, website: Json
) -> None:
    task = await create(client, website, "Design")

    assert (await moved(client, task, website))["position"] == task["position"]
    assert await history(client, task, "moved") == []


async def test_only_a_task_without_subtasks_or_repeat_becomes_a_subtask(
    client: httpx2.AsyncClient, website: Json
) -> None:
    design = await create(client, website, "Design")
    build = await create(client, website, "Build")
    sub = await create(client, website, "Sub", parent_id=build["id"])
    weekly = await create(client, website, "Report", repeat="weekly")

    assert code(await move(client, build, website, design)) == (422, "task_move_has_subtasks")
    # Archived subtasks count too: restored, they'd be two levels deep.
    await client.patch(f"/api/tasks/{sub['id']}", json={"archived": True})
    assert code(await move(client, build, website, design)) == (422, "task_move_has_subtasks")
    assert code(await move(client, weekly, website, design)) == (422, "task_move_repeats")


async def test_the_new_parent_must_be_an_active_top_level_task_of_the_project(
    client: httpx2.AsyncClient, website: Json, app_project: Json
) -> None:
    design = await create(client, website, "Design")
    logo = await create(client, website, "Logo", parent_id=design["id"])
    other = await create(client, app_project, "Other")
    archived = await create(client, website, "Old")
    await client.patch(f"/api/tasks/{archived['id']}", json={"archived": True})
    task = await create(client, website, "Task")

    for parent in (logo, other, archived, task):
        assert code(await move(client, task, website, parent)) == (422, "task_parent_invalid")


async def test_the_new_parents_estimate_must_cover_its_subtasks(
    client: httpx2.AsyncClient, website: Json
) -> None:
    sold = await create(client, website, "Sold", estimate_minutes=120)
    await create(client, website, "Part", parent_id=sold["id"], estimate_minutes=90)
    big = await create(client, website, "Big", estimate_minutes=60)
    small = await create(client, website, "Small", estimate_minutes=30)

    assert code(await move(client, big, website, sold)) == (422, "task_estimate_over_parent")
    assert (await moved(client, small, website, sold))["parent"]["id"] == sold["id"]
    # Logged time may go over the estimate; only estimates count.


async def test_a_task_moves_to_another_project_with_its_subtasks(
    client: httpx2.AsyncClient, website: Json, app_project: Json
) -> None:
    await create(client, app_project, "Existing")  # APP-1
    design = await create(client, website, "Design")
    logo = await create(client, website, "Logo", parent_id=design["id"])
    gone = await create(client, website, "Gone", parent_id=design["id"])
    await client.patch(f"/api/tasks/{gone['id']}", json={"archived": True})
    comment = await post(client, "/api/comments", task_id=logo["id"], body_md="Hi")

    result = await moved(client, design, app_project)

    assert result["key"] == "APP-2"
    assert result["project"]["id"] == app_project["id"]
    assert (await get(client, logo))["key"] == "APP-3"
    assert (await get(client, gone))["key"] == "APP-4"  # archived ones go along
    assert (await get(client, logo))["parent"]["key"] == "APP-2"
    [listed] = (await client.get("/api/comments", params={"task_id": logo["id"]})).json()
    assert (listed["id"], listed["project"]["id"]) == (comment["id"], app_project["id"])
    # The old keys are gone and never handed out again.
    assert (await client.get("/api/tasks/by-key/WEB-1")).status_code == 404
    assert (await create(client, website, "Next"))["key"] == "WEB-4"
    [event] = await history(client, logo, "moved")
    assert event["old_value"][0]["key"] == "WEB-2"
    assert event["new_value"] == [
        {"key": "APP-3", "project": "App", "parent_key": "APP-2", "parent_title": "Design"}
    ]


async def test_a_subtask_moves_to_another_project(
    client: httpx2.AsyncClient, website: Json, app_project: Json
) -> None:
    design = await create(client, website, "Design")
    logo = await create(client, website, "Logo", parent_id=design["id"])
    target = await create(client, app_project, "Brand")

    result = await moved(client, logo, app_project, target)

    assert result["key"] == "APP-2"
    assert result["parent"]["id"] == target["id"]
    assert (await get(client, design))["subtask_count"] == 0


async def test_links_to_tasks_left_behind_go(
    client: httpx2.AsyncClient, website: Json, app_project: Json
) -> None:
    server = await create(client, website, "Server")
    launch = await create(client, website, "Launch")
    design = await create(client, website, "Design")
    logo = await create(client, website, "Logo", parent_id=design["id"])
    await client.patch(f"/api/tasks/{design['id']}", json={"add_blocker_ids": [server["id"]]})
    await client.patch(f"/api/tasks/{launch['id']}", json={"add_blocker_ids": [design["id"]]})
    # A link inside what moves stays.
    await client.patch(f"/api/tasks/{logo['id']}", json={"add_blocker_ids": [design["id"]]})

    await moved(client, design, app_project)

    assert (await get(client, design))["blocked_by"] == []
    assert (await get(client, launch))["blocked_by"] == []
    assert [link["key"] for link in (await get(client, logo))["blocked_by"]] == ["APP-1"]
    assert len(await history(client, design, "blockers")) == 2  # added, then removed
    # The link that stayed only changed its key: no history for it.
    assert len(await history(client, logo, "blockers")) == 1


async def test_the_jour_fixe_flag_stays_with_the_old_project(
    client: httpx2.AsyncClient, website: Json, app_project: Json
) -> None:
    meeting = await create(client, website, "Meeting", jour_fixe=True)

    assert (await moved(client, meeting, app_project))["jour_fixe"] is False


async def test_templates_and_archived_ones_dont_move(
    client: httpx2.AsyncClient, website: Json, app_project: Json
) -> None:
    template = await post(client, "/api/projects", name="Template", is_template=True)
    task = await create(client, website, "Task")
    in_template = await create(client, template, "Step")
    await client.patch(f"/api/projects/{app_project['id']}", json={"archived": True})

    assert code(await move(client, task, template)) == (422, "task_move_invalid")
    assert code(await move(client, in_template, website)) == (422, "task_move_invalid")
    assert code(await move(client, task, app_project)) == (422, "task_move_invalid")
    parent = await create(client, website, "Parent")
    await client.patch(f"/api/tasks/{task['id']}", json={"archived": True})
    assert code(await move(client, task, website, parent)) == (422, "task_move_invalid")


async def test_time_in_an_invoiced_month_keeps_the_task_in_its_project(
    client: httpx2.AsyncClient, website: Json
) -> None:
    other = await new_project(client, "Shop", customer="Globex")
    same_customer = await new_project(client, "App")
    task = await create(client, website, "Work")
    await post(
        client,
        "/api/time-entries",
        task_id=task["id"],
        work_date="2026-09-21",
        duration_minutes=90,
    )
    customer_id = (await client.get(f"/api/projects/{website['id']}")).json()["customer"]["id"]
    await post(
        client,
        "/api/billed-periods",
        customer_id=customer_id,
        month="2026-09-30",
        invoiced_on="2026-10-03",
    )

    assert code(await move(client, task, other)) == (409, "time_entry_locked")
    # Also within the customer: the invoice was made up per project.
    assert code(await move(client, task, same_customer)) == (409, "time_entry_locked")
    # Under another parent in its project, nothing billed changes.
    parent = await create(client, website, "Parent")
    assert (await moved(client, task, website, parent))["parent"]["id"] == parent["id"]


async def test_moving_needs_an_existing_task_and_project(
    client: httpx2.AsyncClient, website: Json
) -> None:
    task = await create(client, website, "Task")
    missing = {"id": "00000000-0000-7000-8000-000000000000"}

    assert (await move(client, missing, website)).status_code == 404
    assert (await move(client, task, missing)).status_code == 404
