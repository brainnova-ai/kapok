from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


@pytest.fixture
async def task(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    project = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    response = await client.post(
        "/api/tasks", json={"project_id": project.json()["id"], "title": "Draft"}
    )
    return response.json()


async def activity(client: httpx2.AsyncClient, task: Json) -> list[Json]:
    response = await client.get(f"/api/tasks/{task['id']}/activity")
    assert response.status_code == 200, response.text
    return response.json()


async def test_creating_a_task_is_recorded(
    client: httpx2.AsyncClient, task: Json, user: User
) -> None:
    [event] = await activity(client, task)
    assert event["kind"] == "created"
    assert event["actor"]["id"] == str(user.id)
    assert event["old_value"] is None
    assert event["new_value"] is None


async def test_changes_are_recorded_per_field(
    client: httpx2.AsyncClient, task: Json, session: AsyncSession
) -> None:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()

    await client.patch(
        f"/api/tasks/{task['id']}",
        json={
            "title": "Final",
            "status": "in_progress",
            "due_date": "2026-10-01",
            "billable": False,
            "estimate_minutes": 90,
            "assignee_ids": [str(anna.id)],
            "description_md": "Long text",
            "position": 5,
        },
    )
    events = {event["kind"]: event for event in (await activity(client, task))[1:]}

    assert set(events) == {
        "title",
        "status",
        "due_date",
        "billable",
        "estimate",
        "assignees",
        "description",
    }
    assert (events["title"]["old_value"], events["title"]["new_value"]) == ("Draft", "Final")
    assert events["status"]["new_value"] == "in_progress"
    assert (events["due_date"]["old_value"], events["due_date"]["new_value"]) == (
        None,
        "2026-10-01",
    )
    assert events["billable"]["new_value"] is False
    assert (events["estimate"]["old_value"], events["estimate"]["new_value"]) == (None, 90)
    assert events["assignees"]["old_value"] == []
    assert events["assignees"]["new_value"] == [{"id": str(anna.id), "name": "Anna"}]
    assert events["description"]["new_value"] is None


async def test_unchanged_values_record_nothing(client: httpx2.AsyncClient, task: Json) -> None:
    await client.patch(f"/api/tasks/{task['id']}", json={"title": "Draft", "position": 3})
    assert len(await activity(client, task)) == 1


async def test_archive_and_restore(client: httpx2.AsyncClient, task: Json) -> None:
    await client.patch(f"/api/tasks/{task['id']}", json={"archived": True})
    await client.patch(f"/api/tasks/{task['id']}", json={"archived": False})

    kinds = [event["kind"] for event in await activity(client, task)]
    assert kinds == ["created", "archived", "restored"]


async def test_blockers_are_recorded(client: httpx2.AsyncClient, task: Json) -> None:
    blocker = await client.post(
        "/api/tasks", json={"project_id": task["project"]["id"], "title": "Design"}
    )
    link = {"id": blocker.json()["id"], "key": "WEB-2", "title": "Design"}
    url = f"/api/tasks/{task['id']}"
    await client.patch(url, json={"add_blocker_ids": [link["id"]]})
    await client.patch(url, json={"remove_blocker_ids": [link["id"]]})

    events = [
        (event["kind"], event["old_value"], event["new_value"])
        for event in (await activity(client, task))[1:]
    ]
    assert events == [("blockers", [], [link]), ("blockers", [link], [])]
