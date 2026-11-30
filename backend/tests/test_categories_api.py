"""Task categories: the list admins keep, a task's category, and the report filter."""

from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.users.models import User, UserRole

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
type ActAs = Callable[[User], AbstractContextManager[None]]


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def error(response: httpx2.Response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]["code"]


async def test_admins_keep_the_list(
    client: httpx2.AsyncClient, session: AsyncSession, user: User, act_as: ActAs
) -> None:
    sales = await post(client, "/api/categories", name="  Sales ")
    await post(client, "/api/categories", name="R&D Automation")
    assert sales["name"] == "Sales"
    assert error(await client.post("/api/categories", json={"name": "sales"})) == (
        409,
        "category_name_taken",
    )
    # The refused name rolled back the session the test shares with the app.
    await session.refresh(user)

    response = await client.patch(
        f"/api/categories/{sales['id']}", json={"name": "Vertrieb", "archived": True}
    )
    assert response.status_code == 200, response.text
    names = [c["name"] for c in (await client.get("/api/categories")).json()]
    assert names == ["R&D Automation"]
    everything = (await client.get("/api/categories?include_archived=true")).json()
    assert [c["name"] for c in everything] == ["R&D Automation", "Vertrieb"]

    member = User(email="anna@example.com", name="Anna", role=UserRole.MEMBER)
    session.add(member)
    await session.commit()
    with act_as(member):
        assert len((await client.get("/api/categories")).json()) == 1
        assert error(await client.post("/api/categories", json={"name": "Intern"})) == (
            403,
            "admin_required",
        )


async def test_a_tasks_category_and_the_report_filter(client: httpx2.AsyncClient) -> None:
    sales = await post(client, "/api/categories", name="Sales")
    research = await post(client, "/api/categories", name="R&D")
    customer = await post(client, "/api/customers", name="Acme")
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    pitch = await post(
        client, "/api/tasks", project_id=project["id"], title="Pitch", category_id=sales["id"]
    )
    build = await post(client, "/api/tasks", project_id=project["id"], title="Build")
    assert (pitch["category_id"], build["category_id"]) == (sales["id"], None)

    # Independent of billable.
    response = await client.patch(
        f"/api/tasks/{build['id']}", json={"category_id": research["id"], "billable": True}
    )
    assert response.json()["category_id"] == research["id"]
    assert response.json()["billable_effective"] is True

    for task, minutes in ((pitch, 60), (build, 120)):
        await post(
            client,
            "/api/time-entries",
            task_id=task["id"],
            work_date="2026-10-15",
            duration_minutes=minutes,
        )
    report = (
        await client.get(
            "/api/reports/time",
            params={
                "date_from": "2026-10-01",
                "date_to": "2026-10-31",
                "category_id": [sales["id"]],
            },
        )
    ).json()
    assert report["totals"]["total_minutes"] == 60
    tasks = (
        await client.get(
            "/api/reports/tasks",
            params={
                "date_from": "2026-10-01",
                "date_to": "2026-10-31",
                "category_id": [research["id"]],
            },
        )
    ).json()
    assert [t["task"]["title"] for t in tasks] == ["Build"]

    # An archived one stays where it is, but can't be chosen anew.
    await client.patch(f"/api/categories/{research['id']}", json={"archived": True})
    response = await client.patch(f"/api/tasks/{build['id']}", json={"title": "Build it"})
    assert response.json()["category_id"] == research["id"]
    assert error(
        await client.patch(f"/api/tasks/{pitch['id']}", json={"category_id": research["id"]})
    ) == (422, "category_invalid")
    response = await client.patch(f"/api/tasks/{build['id']}", json={"category_id": None})
    assert response.json()["category_id"] is None

    response = await client.patch(
        "/api/tasks", json={"task_ids": [pitch["id"], build["id"]], "category_id": sales["id"]}
    )
    assert response.status_code == 200, response.text
    assert {t["category_id"] for t in response.json()} == {sales["id"]}


async def test_a_category_change_is_in_the_history(client: httpx2.AsyncClient) -> None:
    sales = await post(client, "/api/categories", name="Sales")
    customer = await post(client, "/api/customers", name="Acme")
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    pitch = await post(client, "/api/tasks", project_id=project["id"], title="Pitch")
    await client.patch(f"/api/tasks/{pitch['id']}", json={"category_id": sales["id"]})
    # The history keeps the name it had then.
    await client.patch(f"/api/categories/{sales['id']}", json={"name": "Vertrieb"})
    await client.patch(f"/api/tasks/{pitch['id']}", json={"category_id": None})

    events = (await client.get(f"/api/tasks/{pitch['id']}/activity")).json()
    changes = [(e["old_value"], e["new_value"]) for e in events if e["kind"] == "category"]
    assert changes == [(None, "Sales"), ("Vertrieb", None)]
