import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import timedelta
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.dates import local_today
from kapok.notifications.service import excerpt
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
# The `act_as` fixture (conftest.py).
type ActAs = Callable[[User], AbstractContextManager[None]]


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    response = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    return response.json()


@pytest.fixture
async def task(client: httpx2.AsyncClient, project: Json) -> Json:
    response = await client.post("/api/tasks", json={"project_id": project["id"], "title": "T"})
    return response.json()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    return anna


@pytest.fixture
async def ben(session: AsyncSession) -> User:
    ben = User(email="ben@example.com", name="Ben")
    session.add(ben)
    await session.commit()
    return ben


def mention(user: User) -> str:
    return f'[@ id="{user.id}" label="{user.name}"]'


async def comment(client: httpx2.AsyncClient, **body: object) -> Json:
    response = await client.post("/api/comments", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def notifications(client: httpx2.AsyncClient, **params: Any) -> list[Json]:
    response = await client.get("/api/notifications", params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def unread_count(client: httpx2.AsyncClient) -> int:
    return (await client.get("/api/notifications/unread-count")).json()["count"]


def kinds(items: list[Json]) -> list[str]:
    return [item["kind"] for item in items]


async def test_assigning_notifies_the_new_assignees(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User, ben: User, act_as: ActAs
) -> None:
    created = await client.post(
        "/api/tasks",
        json={
            "project_id": project["id"],
            "title": "Build",
            "assignee_ids": [str(anna.id), str(user.id)],
        },
    )
    task = created.json()
    # Assigning yourself tells nobody.
    assert await notifications(client) == []

    await client.patch(
        f"/api/tasks/{task['id']}", json={"assignee_ids": [str(anna.id), str(ben.id)]}
    )
    with act_as(anna):
        [assigned] = await notifications(client)
        assert assigned["kind"] == "assigned"
        assert assigned["actor"]["id"] == str(user.id)
        assert assigned["task"]["key"] == task["key"]
    with act_as(ben):
        assert kinds(await notifications(client)) == ["assigned"]


async def test_status_changes_notify_the_assignees(
    client: httpx2.AsyncClient, task: Json, anna: User, ben: User, act_as: ActAs
) -> None:
    url = f"/api/tasks/{task['id']}"
    await client.patch(url, json={"assignee_ids": [str(anna.id)]})
    # Ben is assigned and the status changes at once: he only hears he was assigned.
    await client.patch(url, json={"status": "done", "assignee_ids": [str(anna.id), str(ben.id)]})
    with act_as(anna):
        items = await notifications(client)
        assert kinds(items) == ["status", "assigned"]
        assert items[0]["status"] == "done"
    with act_as(ben):
        assert kinds(await notifications(client)) == ["assigned"]

    await client.patch(url, json={"title": "Renamed"})  # no status change: nothing new
    with act_as(anna):
        assert len(await notifications(client)) == 2


async def test_comments_notify_assignees_and_mentions_once(
    client: httpx2.AsyncClient, task: Json, user: User, anna: User, ben: User, act_as: ActAs
) -> None:
    ids = [str(anna.id), str(ben.id), str(user.id)]
    await client.patch(f"/api/tasks/{task['id']}", json={"assignee_ids": ids})
    with act_as(anna):
        await client.post("/api/notifications/read")
    with act_as(ben):
        await client.post("/api/notifications/read")

    posted = await comment(client, task_id=task["id"], body_md=f"Look, {mention(anna)}")

    with act_as(anna):
        [item] = await notifications(client, unread_only=True)
        assert item["kind"] == "mention"  # not also "comment"
        assert item["comment"] == {"id": posted["id"], "excerpt": "Look, @Anna"}
    with act_as(ben):
        assert kinds(await notifications(client, unread_only=True)) == ["comment"]
    # The author hears nothing about their own comment.
    assert await notifications(client) == []


async def test_due_soon_comes_once_per_due_date(
    client: httpx2.AsyncClient, project: Json, anna: User, act_as: ActAs
) -> None:
    today = local_today()

    async def task(title: str, due: object, **extra: object) -> Json:
        response = await client.post(
            "/api/tasks",
            json={
                "project_id": project["id"],
                "title": title,
                "due_date": str(due),
                "assignee_ids": [str(anna.id)],
                **extra,
            },
        )
        return response.json()

    soon = await task("Soon", today + timedelta(days=1))
    await task("Later", today + timedelta(days=3))
    await task("Finished", today, status="done")

    with act_as(anna):
        await client.post("/api/notifications/read")  # the "assigned" ones
        assert await unread_count(client) == 1
        assert await unread_count(client) == 1  # asking again adds nothing
        [due] = await notifications(client, unread_only=True)
        assert (due["kind"], due["task"]["id"], due["actor"]) == ("due_soon", soon["id"], None)
        assert due["due_date"] == str(today + timedelta(days=1))

    # A new due date is worth a new notification; the old one no longer applies.
    await client.patch(f"/api/tasks/{soon['id']}", json={"due_date": str(today)})
    with act_as(anna):
        [due] = await notifications(client, unread_only=True)
        assert (due["kind"], due["due_date"]) == ("due_soon", str(today))


async def test_switched_off_kinds_create_nothing(
    client: httpx2.AsyncClient, task: Json, anna: User, act_as: ActAs
) -> None:
    with act_as(anna):
        response = await client.patch(
            "/api/users/me", json={"notifications_off": ["assigned", "assigned", "comment"]}
        )
        assert response.json()["notifications_off"] == ["assigned", "comment"]
        assert (await client.get("/api/users/me")).json()["notifications_off"] == [
            "assigned",
            "comment",
        ]
    # Other people's settings aren't shared.
    assert "notifications_off" not in (await client.get("/api/users")).json()[0]

    await client.patch(f"/api/tasks/{task['id']}", json={"assignee_ids": [str(anna.id)]})
    await comment(client, task_id=task["id"], body_md="Plain comment")
    await comment(client, task_id=task["id"], body_md=mention(anna))
    with act_as(anna):
        assert kinds(await notifications(client)) == ["mention"]


async def test_reading_one_or_all(
    client: httpx2.AsyncClient, task: Json, user: User, anna: User, act_as: ActAs
) -> None:
    await comment(client, task_id=task["id"], body_md=f"Hi {mention(anna)} and me {mention(user)}")
    # Mentioning yourself creates nothing.
    assert await notifications(client) == []

    with act_as(anna):
        assert await unread_count(client) == 1
        [item] = await notifications(client)
        assert item["read_at"] is None
        assert item["task"]["key"] == "WEB-1"

        response = await client.patch(f"/api/notifications/{item['id']}", json={"read": True})
        assert response.status_code == 200
        assert response.json()["read_at"] is not None
        assert await unread_count(client) == 0
        assert await notifications(client, unread_only=True) == []

        await client.patch(f"/api/notifications/{item['id']}", json={"read": False})
        assert (await client.post("/api/notifications/read")).status_code == 204
        assert await unread_count(client) == 0

    # Someone else's notification is not found.
    response = await client.patch(f"/api/notifications/{item['id']}", json={"read": True})
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "notification_not_found"


async def test_editing_syncs_mentions(
    client: httpx2.AsyncClient,
    task: Json,
    anna: User,
    ben: User,
    session: AsyncSession,
    act_as: ActAs,
) -> None:
    inactive = User(email="gone@example.com", name="Gone", active=False)
    session.add(inactive)
    await session.commit()
    unknown = f'[@ id="{uuid.uuid7()}" label="?"]'
    posted = await comment(
        client, task_id=task["id"], body_md=f"{mention(anna)} {mention(inactive)} {unknown}"
    )
    await client.patch(f"/api/comments/{posted['id']}", json={"body_md": mention(ben)})

    for someone, expected in ((anna, 0), (ben, 1), (inactive, 0)):
        with act_as(someone):
            assert await unread_count(client) == expected, someone.name


async def test_archived_comments_and_tasks_drop_out(
    client: httpx2.AsyncClient, task: Json, anna: User, act_as: ActAs
) -> None:
    posted = await comment(client, task_id=task["id"], body_md=mention(anna))
    await client.patch(f"/api/comments/{posted['id']}", json={"archived": True})
    with act_as(anna):
        assert await notifications(client) == []
        assert await unread_count(client) == 0

    await client.patch(f"/api/comments/{posted['id']}", json={"archived": False})
    await client.patch(f"/api/tasks/{task['id']}", json={"archived": True})
    with act_as(anna):
        assert await notifications(client) == []


async def test_reading_one_task_or_project_chat(
    client: httpx2.AsyncClient, task: Json, project: Json, anna: User, act_as: ActAs
) -> None:
    other = await client.post("/api/tasks", json={"project_id": project["id"], "title": "O"})
    await comment(client, task_id=task["id"], body_md=mention(anna))
    await comment(client, task_id=other.json()["id"], body_md=mention(anna))
    await comment(client, project_id=project["id"], body_md=mention(anna))

    async def unread_places() -> list[str]:
        items = await notifications(client, unread_only=True)
        return sorted(item["task"]["title"] if item["task"] else "chat" for item in items)

    with act_as(anna):
        assert await unread_places() == ["O", "T", "chat"]
        await client.post("/api/notifications/read", params={"task_id": task["id"]})
        assert await unread_places() == ["O", "chat"]
        await client.post("/api/notifications/read", params={"project_id": project["id"]})
        assert await unread_places() == ["O"]


async def test_reading_a_task_keeps_its_reminders(
    client: httpx2.AsyncClient, project: Json, anna: User, act_as: ActAs
) -> None:
    response = await client.post(
        "/api/tasks",
        json={
            "project_id": project["id"],
            "title": "Soon",
            "due_date": str(local_today() + timedelta(days=1)),
            "assignee_ids": [str(anna.id)],
        },
    )
    task = response.json()
    await comment(client, task_id=task["id"], body_md=mention(anna))

    with act_as(anna):
        kinds = sorted(n["kind"] for n in await notifications(client, unread_only=True))
        assert kinds == ["assigned", "due_soon", "mention"]
        # Opening the task reads the news, not the reminder.
        await client.post("/api/notifications/read", params={"task_id": task["id"]})
        assert [n["kind"] for n in await notifications(client, unread_only=True)] == ["due_soon"]


def test_excerpt() -> None:
    assert excerpt('Hi [@ id="1" label="Anna"],\n\nsee  this') == "Hi @Anna, see this"
    # Plain text: no Markdown marks, links as their text.
    markdown = "## Plan\n> **Wichtig:** see [Doku](https://example.com) and `code`"
    assert excerpt(markdown) == "Plan Wichtig: see Doku and code"
    long = "word " * 60
    cut = excerpt(long)
    assert cut.endswith(" …")
    assert len(cut) <= 142


async def test_everyone_involved_hears_about_status_and_comments(
    client: httpx2.AsyncClient, project: Json, user: User, anna: User, ben: User, act_as: ActAs
) -> None:
    """The review's case: you create a task for Anna, Ben asks something on it. Anna's
    status change reaches you and Ben; a reply reaches Anna and Ben."""
    created = await client.post(
        "/api/tasks",
        json={"project_id": project["id"], "title": "Build", "assignee_ids": [str(anna.id)]},
    )
    task = created.json()
    with act_as(ben):
        await comment(client, task_id=task["id"], body_md="Which colour?")
    with act_as(anna):
        await client.post("/api/notifications/read")
        await client.patch(f"/api/tasks/{task['id']}", json={"status": "done"})
        assert await notifications(client, unread_only=True) == []  # not about her own change

    assert kinds(await notifications(client, unread_only=True)) == ["status", "comment"]
    with act_as(ben):
        assert kinds(await notifications(client, unread_only=True)) == ["status"]

    await comment(client, task_id=task["id"], body_md="Blue")
    for someone in (anna, ben):
        with act_as(someone):
            assert kinds(await notifications(client, unread_only=True))[0] == "comment"


async def test_the_project_chat_notifies_only_its_owners(
    client: httpx2.AsyncClient,
    project: Json,
    user: User,
    anna: User,
    ben: User,
    act_as: ActAs,
    session: AsyncSession,
) -> None:
    carl = User(email="carl@example.com", name="Carl")
    session.add(carl)
    await session.commit()
    await client.patch(f"/api/projects/{project['id']}", json={"owner_ids": [str(anna.id)]})

    # The owner hears about it; Ben, who isn't involved, only through a mention.
    with act_as(ben):
        await comment(client, project_id=project["id"], body_md="Kick-off am Montag?")
    with act_as(anna):
        assert kinds(await notifications(client, unread_only=True)) == ["comment"]
    assert await notifications(client, unread_only=True) == []

    # Having written there doesn't make Ben hear about replies; a mention isn't told twice.
    await comment(client, project_id=project["id"], body_md=f"Ja, {mention(anna)} {mention(carl)}")
    with act_as(ben):
        assert await notifications(client, unread_only=True) == []
    with act_as(anna):
        assert kinds(await notifications(client, unread_only=True)) == ["mention", "comment"]
    with act_as(carl):
        assert kinds(await notifications(client, unread_only=True)) == ["mention"]


async def test_outdated_reminders_disappear(
    client: httpx2.AsyncClient, project: Json, anna: User, act_as: ActAs
) -> None:
    today = local_today()
    created = await client.post(
        "/api/tasks",
        json={
            "project_id": project["id"],
            "title": "Soon",
            "due_date": str(today),
            "assignee_ids": [str(anna.id)],
        },
    )
    url = f"/api/tasks/{created.json()['id']}"

    async def reminders() -> list[str]:
        with act_as(anna):
            return [n["kind"] for n in await notifications(client) if n["kind"] == "due_soon"]

    assert await reminders() == ["due_soon"]
    await client.patch(url, json={"status": "done"})
    assert await reminders() == []  # finished
    await client.patch(url, json={"status": "in_progress"})
    assert await reminders() == ["due_soon"]
    await client.patch(url, json={"assignee_ids": []})
    assert await reminders() == []  # no longer assigned


async def test_overdue_comes_once_and_only_for_recent_dates(
    client: httpx2.AsyncClient, project: Json, anna: User, act_as: ActAs
) -> None:
    today = local_today()

    async def task(title: str, days_ago: int) -> Json:
        response = await client.post(
            "/api/tasks",
            json={
                "project_id": project["id"],
                "title": title,
                "due_date": str(today - timedelta(days=days_ago)),
                "assignee_ids": [str(anna.id)],
            },
        )
        return response.json()

    yesterday = await task("Yesterday", 1)
    await task("Last week", 7)
    await task("Long ago", 8)  # older than OVERDUE_DAYS: on My Work, not in the bell

    with act_as(anna):
        await client.post("/api/notifications/read")  # the "assigned" ones
        assert await unread_count(client) == 2
        assert await unread_count(client) == 2  # asking again adds nothing
        overdue = await notifications(client, unread_only=True)
        assert {n["task"]["title"] for n in overdue} == {"Yesterday", "Last week"}
        assert {n["kind"] for n in overdue} == {"overdue"}
        assert {n["actor"] for n in overdue} == {None}

        await client.patch("/api/users/me", json={"notifications_off": ["overdue"]})
    await task("Also yesterday", 1)
    with act_as(anna):
        await client.post("/api/notifications/read")
        assert await unread_count(client) == 0
    assert yesterday["key"]


async def test_templates_never_notify(
    client: httpx2.AsyncClient, anna: User, act_as: ActAs
) -> None:
    template = await client.post("/api/projects", json={"name": "Vorlage", "is_template": True})
    created = await client.post(
        "/api/tasks",
        json={
            "project_id": template.json()["id"],
            "title": "Kickoff",
            "due_date": str(local_today()),
            "assignee_ids": [str(anna.id)],
        },
    )
    task = created.json()
    await client.patch(f"/api/tasks/{task['id']}", json={"status": "in_progress"})
    await comment(client, task_id=task["id"], body_md=f"Hi {mention(anna)}")
    with act_as(anna):
        assert await notifications(client) == []


async def test_more_than_one_page(
    client: httpx2.AsyncClient, task: Json, anna: User, act_as: ActAs
) -> None:
    for number in range(55):
        await comment(client, task_id=task["id"], body_md=f"{number} {mention(anna)}")
    with act_as(anna):
        assert len(await notifications(client)) == 50
        assert len(await notifications(client, limit=100)) == 55
        # Opening the task reads all of its notifications, not only those on the first page.
        await client.post("/api/notifications/read", params={"task_id": task["id"]})
        assert await unread_count(client) == 0
    response = await client.get("/api/notifications", params={"limit": 501})
    assert response.status_code == 422


async def test_a_mention_added_later_doesnt_notify_twice(
    client: httpx2.AsyncClient, task: Json, anna: User, act_as: ActAs
) -> None:
    await client.patch(f"/api/tasks/{task['id']}", json={"assignee_ids": [str(anna.id)]})
    posted = await comment(client, task_id=task["id"], body_md="Plain")
    await client.patch(f"/api/comments/{posted['id']}", json={"body_md": f"Now {mention(anna)}"})
    with act_as(anna):
        about_comment = [
            n["kind"]
            for n in await notifications(client)
            if n["comment"] and n["comment"]["id"] == posted["id"]
        ]
        assert about_comment == ["comment"]
