"""A jour fixe split across projects: the projects' "Jour fixe" tasks and the booking."""

from typing import Any

import httpx2
import pytest

pytestmark = [pytest.mark.anyio, pytest.mark.jour_fixe_tasks]

Json = dict[str, Any]


async def new_project(client: httpx2.AsyncClient, name: str, customer: Json) -> Json:
    response = await client.post(
        "/api/projects", json={"customer_id": customer["id"], "name": name}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def jour_fixe_tasks(client: httpx2.AsyncClient) -> dict[str, Json]:
    response = await client.get("/api/tasks", params={"jour_fixe": True})
    return {task["project"]["name"]: task for task in response.json()}


async def test_every_new_project_gets_its_jour_fixe_task(client: httpx2.AsyncClient) -> None:
    customer = (await client.post("/api/customers", json={"name": "ACME"})).json()
    await new_project(client, "Website", customer)

    [task] = (await jour_fixe_tasks(client)).values()
    assert (task["title"], task["jour_fixe"], task["billable"]) == ("Jour fixe", True, None)

    # Any other task can be switched on by hand, and off again.
    retainer = await client.post(
        "/api/tasks", json={"project_id": task["project"]["id"], "title": "Support November"}
    )
    assert retainer.json()["jour_fixe"] is False
    switched = await client.patch(f"/api/tasks/{retainer.json()['id']}", json={"jour_fixe": True})
    assert switched.json()["jour_fixe"] is True
    assert len(await jour_fixe_tasks(client)) == 1  # by project name: both in "Website"
    response = await client.get("/api/tasks", params={"jour_fixe": True})
    assert len(response.json()) == 2


async def test_booking_a_jour_fixe(client: httpx2.AsyncClient) -> None:
    customer = (await client.post("/api/customers", json={"name": "ACME"})).json()
    await new_project(client, "Website", customer)
    await new_project(client, "Shop", customer)
    await new_project(client, "Intern", customer)
    tasks = await jour_fixe_tasks(client)
    website, shop, intern = tasks["Website"], tasks["Shop"], tasks["Intern"]
    booking = {"work_date": "2026-11-13", "total_minutes": 30}

    over = await client.post(
        "/api/time-entries/jour-fixe",
        json={
            **booking,
            "parts": [
                {"task_id": website["id"], "duration_minutes": 20},
                {"task_id": shop["id"], "duration_minutes": 15},
            ],
        },
    )
    assert over.status_code == 422
    assert over.json() == {"detail": {"code": "time_entry_jour_fixe_over"}}

    rest_missing = await client.post(
        "/api/time-entries/jour-fixe",
        json={**booking, "parts": [{"task_id": website["id"], "duration_minutes": 20}]},
    )
    assert rest_missing.json() == {"detail": {"code": "time_entry_jour_fixe_rest_missing"}}

    ordinary = await client.post(
        "/api/tasks", json={"project_id": website["project"]["id"], "title": "Design"}
    )
    not_jour_fixe = await client.post(
        "/api/time-entries/jour-fixe",
        json={**booking, "parts": [{"task_id": ordinary.json()["id"], "duration_minutes": 30}]},
    )
    assert not_jour_fixe.json() == {"detail": {"code": "time_entry_jour_fixe_task_invalid"}}
    # Nothing was booked by the refused ones.
    assert (await client.get("/api/time-entries")).json() == []

    booked = await client.post(
        "/api/time-entries/jour-fixe",
        json={
            **booking,
            "parts": [
                {"task_id": website["id"], "duration_minutes": 10},
                {"task_id": shop["id"], "duration_minutes": 10},
            ],
            "rest_task_id": intern["id"],
        },
    )
    assert booked.status_code == 201, booked.text
    assert sorted((e["task"]["key"], e["duration_minutes"], e["note"]) for e in booked.json()) == [
        (intern["key"], 10, ""),
        (shop["key"], 10, ""),
        (website["key"], 10, ""),
    ]


async def test_a_retainers_own_jour_fixe(client: httpx2.AsyncClient) -> None:
    customer = (await client.post("/api/customers", json={"name": "Globex"})).json()
    project = await new_project(client, "Globex", customer)
    [project_jour_fixe] = (await jour_fixe_tasks(client)).values()

    async def retainer(title: str) -> tuple[Json, Json]:
        # A new retainer brings its "Jour fixe" subtask along.
        task = await client.post("/api/tasks", json={"project_id": project["id"], "title": title})
        subtasks = await client.get("/api/tasks", params={"parent_id": task.json()["id"]})
        [jour_fixe] = subtasks.json()
        assert (jour_fixe["title"], jour_fixe["jour_fixe"]) == ("Jour fixe", True)
        return task.json(), jour_fixe

    october, october_jour_fixe = await retainer("Retainer Oktober")
    _, november_jour_fixe = await retainer("Retainer November")

    async def bookable() -> set[str]:
        response = await client.get("/api/tasks", params={"jour_fixe": True})
        return {task["key"] for task in response.json()}

    assert await bookable() == {
        project_jour_fixe["key"],
        october_jour_fixe["key"],
        november_jour_fixe["key"],
    }
    # Once October's retainer is done, its jour fixe is no longer offered.
    await client.patch(f"/api/tasks/{october['id']}", json={"status": "done"})
    assert await bookable() == {project_jour_fixe["key"], november_jour_fixe["key"]}

    # A retainer copied through a template brings its jour fixe along, switched on.
    template = await client.post(
        f"/api/tasks/{october['id']}/save-as-template", json={"template_name": "Retainer"}
    )
    assert template.status_code == 201, template.text
    copied = await client.post(
        "/api/tasks/from-template",
        json={"template_task_id": template.json()["id"], "project_id": project["id"]},
    )
    assert copied.status_code == 201, copied.text
    [december] = copied.json()
    subtasks = (await client.get("/api/tasks", params={"parent_id": december["id"]})).json()
    assert [(task["title"], task["jour_fixe"]) for task in subtasks] == [("Jour fixe", True)]


async def test_only_new_top_level_retainers_get_a_jour_fixe(client: httpx2.AsyncClient) -> None:
    customer = (await client.post("/api/customers", json={"name": "Initech"})).json()
    project = await new_project(client, "Initech", customer)

    async def subtasks_of(title: str, **fields: object) -> list[str]:
        task = await client.post(
            "/api/tasks", json={"project_id": project["id"], "title": title, **fields}
        )
        assert task.status_code == 201, task.text
        response = await client.get("/api/tasks", params={"parent_id": task.json()["id"]})
        return [subtask["title"] for subtask in response.json()]

    assert await subtasks_of("RETAINER Q1") == ["Jour fixe"]
    assert await subtasks_of("Website") == []
    # Switched on itself, it takes the jour fixe without a subtask.
    assert await subtasks_of("Retainer 2027", jour_fixe=True) == []
    parent = await client.post("/api/tasks", json={"project_id": project["id"], "title": "Work"})
    assert await subtasks_of("Retainer call", parent_id=parent.json()["id"]) == []


@pytest.mark.jour_fixe_off
async def test_without_jour_fixe_nothing_of_it_shows(client: httpx2.AsyncClient) -> None:
    customer = (await client.post("/api/customers", json={"name": "ACME"})).json()
    project = await new_project(client, "Website", customer)

    # No task for it in new projects, no booking, and the pages don't offer it.
    assert await jour_fixe_tasks(client) == {}
    task = await client.post("/api/tasks", json={"project_id": project["id"], "title": "Work"})
    booking: Json = {
        "work_date": "2026-11-20",
        "total_minutes": 30,
        "parts": [],
        "rest_task_id": task.json()["id"],
    }
    response = await client.post("/api/time-entries/jour-fixe", json=booking)
    assert response.status_code == 404
    assert response.json() == {"detail": {"code": "time_entry_jour_fixe_off"}}
    assert (await client.get("/api/instance")).json()["jour_fixe"] is False
    retainer = await client.post(
        "/api/tasks", json={"project_id": project["id"], "title": "Retainer Q1"}
    )
    subtasks = await client.get("/api/tasks", params={"parent_id": retainer.json()["id"]})
    assert subtasks.json() == []
