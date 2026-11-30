from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
type ActAs = Callable[[User], AbstractContextManager[None]]


async def new_project(client: httpx2.AsyncClient, name: str) -> Json:
    customer = await client.post("/api/customers", json={"name": f"Kunde {name}"})
    response = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": name}
    )
    return response.json()


async def save(client: httpx2.AsyncClient, status: int = 201, **body: Any) -> Json:
    response = await client.post("/api/views", json=body)
    assert response.status_code == status, response.text
    return response.json()


async def test_views_per_list(client: httpx2.AsyncClient, user: User) -> None:
    web = await new_project(client, "Website")
    shop = await new_project(client, "Shop")
    open_lea = await save(
        client,
        page="project",
        project_id=web["id"],
        name="  Lea offen  ",
        filters={"assignee": str(user.id), "status": "open", "view": "board", "due": None},
    )
    assert open_lea["name"] == "Lea offen"
    # Empty filters are left out, so the URL gets only what's set.
    assert open_lea["filters"] == {
        "assignee": str(user.id),
        "status": "open",
        "due": None,
        "blocked": None,
        "customer": None,
        "project": None,
        "recent": None,
        "view": "board",
    }
    assert open_lea["project"]["key"] == web["key"]
    await save(
        client, page="project", project_id=shop["id"], name="Blockiert", filters={"blocked": True}
    )
    await save(client, page="my_work", name="Überfällig", filters={"due": "overdue"})

    everything = (await client.get("/api/views")).json()
    assert [v["name"] for v in everything] == ["Überfällig", "Blockiert", "Lea offen"]
    on_web = await client.get("/api/views", params={"page": "project", "project_id": web["id"]})
    assert [v["name"] for v in on_web.json()] == ["Lea offen"]
    my_work = await client.get("/api/views", params={"page": "my_work"})
    assert [v["name"] for v in my_work.json()] == ["Überfällig"]

    # A project's archived: its views leave the list.
    await client.patch(f"/api/projects/{shop['id']}", json={"archived": True})
    assert [v["name"] for v in (await client.get("/api/views")).json()] == [
        "Überfällig",
        "Lea offen",
    ]


async def test_gantt_view(client: httpx2.AsyncClient) -> None:
    web = await new_project(client, "Website")
    gantt = await save(
        client,
        page="project",
        project_id=web["id"],
        name="Zeitplan",
        filters={"assignee": "me", "view": "gantt"},
    )
    assert (gantt["filters"]["assignee"], gantt["filters"]["view"]) == ("me", "gantt")
    on_web = await client.get("/api/views", params={"page": "project", "project_id": web["id"]})
    assert [v["filters"]["view"] for v in on_web.json()] == ["gantt"]
    # The chat tab isn't a list, so it can't be saved.
    await save(
        client,
        status=422,
        page="project",
        project_id=web["id"],
        name="Chat",
        filters={"view": "chat"},
    )


async def test_names_are_unique_per_list(client: httpx2.AsyncClient) -> None:
    web = await new_project(client, "Website")
    shop = await new_project(client, "Shop")
    first = await save(client, page="my_work", name="Offen", filters={})
    taken = await save(client, status=409, page="my_work", name="offen", filters={})
    assert taken["detail"]["code"] == "view_name_taken"
    # Another list may use it, and so may a new view once the old one is deleted.
    await save(client, page="project", project_id=web["id"], name="Offen", filters={})
    await save(client, page="project", project_id=shop["id"], name="Offen", filters={})
    deleted = await client.patch(f"/api/views/{first['id']}", json={"archived": True})
    assert deleted.status_code == 200
    await save(client, page="my_work", name="Offen", filters={})


async def test_rename_and_overwrite(client: httpx2.AsyncClient) -> None:
    view = await save(client, page="my_work", name="Woche", filters={"due": "week"})
    other = await save(client, page="my_work", name="Heute", filters={"due": "today"})
    response = await client.patch(
        f"/api/views/{view['id']}",
        json={"name": "Diese Woche", "filters": {"due": "week", "status": "all"}},
    )
    assert response.status_code == 200, response.text
    assert (response.json()["name"], response.json()["filters"]["status"]) == (
        "Diese Woche",
        "all",
    )
    clash = await client.patch(f"/api/views/{other['id']}", json={"name": "diese woche"})
    assert clash.json()["detail"]["code"] == "view_name_taken"


async def test_invalid_views_are_refused(client: httpx2.AsyncClient) -> None:
    web = await new_project(client, "Website")
    template = (
        await client.post("/api/projects", json={"name": "Vorlage", "is_template": True})
    ).json()
    bodies: list[Json] = [
        {"page": "project", "name": "X", "filters": {}},
        {"page": "my_work", "project_id": web["id"], "name": "X", "filters": {}},
        {"page": "project", "project_id": template["id"], "name": "X", "filters": {}},
    ]
    for body in bodies:
        refused = await save(client, status=422, **body)
        assert refused["detail"]["code"] == "view_project_invalid"
    # Filters the lists don't know.
    for filters in ({"color": "red"}, {"status": "soon"}, {"assignee": "everyone"}):
        await save(client, status=422, page="my_work", name="X", filters=filters)


async def test_views_are_private(
    client: httpx2.AsyncClient, session: AsyncSession, act_as: ActAs
) -> None:
    view = await save(client, page="my_work", name="Meins", filters={})
    mia = User(email="mia@example.com", name="Mia")
    session.add(mia)
    await session.commit()
    with act_as(mia):
        assert (await client.get("/api/views")).json() == []
        response = await client.patch(f"/api/views/{view['id']}", json={"name": "Ihrs"})
        assert response.json()["detail"]["code"] == "view_not_found"
        # Mia may use the same name for her own.
        await save(client, page="my_work", name="Meins", filters={})


async def test_starred_tasks(
    client: httpx2.AsyncClient, session: AsyncSession, act_as: ActAs
) -> None:
    web = await new_project(client, "Website")

    async def task(title: str, **extra: Any) -> Json:
        response = await client.post(
            "/api/tasks", json={"project_id": web["id"], "title": title, **extra}
        )
        return response.json()

    launch = await task("Launch")
    copy = await task("Texte", parent_id=launch["id"])
    old = await task("Alt")
    for starred in (launch, copy, old, launch):  # starring twice changes nothing
        assert (await client.put(f"/api/favorite-tasks/{starred['id']}")).status_code == 204
    await client.patch(f"/api/tasks/{old['id']}", json={"archived": True})

    listed = (await client.get("/api/favorite-tasks")).json()
    assert [(t["key"], t["parent_title"]) for t in listed] == [
        (launch["key"], None),
        (copy["key"], "Launch"),
    ]
    assert listed[0]["project"]["name"] == "Website"

    assert (await client.delete(f"/api/favorite-tasks/{launch['id']}")).status_code == 204
    assert [t["key"] for t in (await client.get("/api/favorite-tasks")).json()] == [copy["key"]]
    # An unstarred task can be starred again.
    assert (await client.put(f"/api/favorite-tasks/{launch['id']}")).status_code == 204
    assert len((await client.get("/api/favorite-tasks")).json()) == 2
    assert (await client.delete(f"/api/favorite-tasks/{launch['id']}")).status_code == 204

    template = (
        await client.post("/api/projects", json={"name": "Vorlage", "is_template": True})
    ).json()
    in_template = (
        await client.post("/api/tasks", json={"project_id": template["id"], "title": "X"})
    ).json()
    refused = await client.put(f"/api/favorite-tasks/{in_template['id']}")
    assert refused.json()["detail"]["code"] == "view_task_invalid"

    mia = User(email="mia@example.com", name="Mia")
    session.add(mia)
    await session.commit()
    with act_as(mia):
        assert (await client.get("/api/favorite-tasks")).json() == []
