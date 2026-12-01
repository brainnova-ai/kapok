import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.users.models import User, UserRole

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


def mention(user: User) -> str:
    return f'[@ id="{user.id}" label="{user.name}"]'


async def post(client: httpx2.AsyncClient, **body: object) -> Json:
    response = await client.post("/api/comments", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def test_task_comment_round_trip(
    client: httpx2.AsyncClient, task: Json, project: Json, user: User
) -> None:
    comment = await post(client, task_id=task["id"], body_md="  Hello **team**  ")

    assert comment["body_md"] == "Hello **team**"
    assert comment["task"] == {"id": task["id"], "key": "WEB-1", "title": "T"}
    assert comment["project"]["id"] == project["id"]
    assert comment["author"]["id"] == str(user.id)
    assert comment["edited_at"] is None

    listed = await client.get("/api/comments", params={"task_id": task["id"]})
    assert [c["id"] for c in listed.json()] == [comment["id"]]


async def test_project_chat_excludes_task_comments(
    client: httpx2.AsyncClient, task: Json, project: Json
) -> None:
    await post(client, task_id=task["id"], body_md="On the task")
    own = await post(client, project_id=project["id"], body_md="On the project")

    listed = await client.get("/api/comments", params={"project_id": project["id"]})
    assert [c["id"] for c in listed.json()] == [own["id"]]
    assert own["task"] is None


@pytest.mark.parametrize(
    "params", [{}, {"task_id": str(uuid.uuid7()), "project_id": str(uuid.uuid7())}]
)
async def test_list_needs_exactly_one_target(
    client: httpx2.AsyncClient, params: dict[str, str]
) -> None:
    response = await client.get("/api/comments", params=params)
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "comment_target_invalid"


async def test_create_rejects_bad_targets(
    client: httpx2.AsyncClient, task: Json, project: Json
) -> None:
    for body in (
        {"body_md": "x"},
        {"task_id": str(uuid.uuid7()), "body_md": "x"},
        {"task_id": task["id"], "project_id": str(uuid.uuid7()), "body_md": "x"},
    ):
        response = await client.post("/api/comments", json=body)
        assert response.status_code == 422, body
        assert response.json()["detail"]["code"] == "comment_target_invalid"

    response = await client.post(
        "/api/comments", json={"project_id": str(uuid.uuid7()), "body_md": "x"}
    )
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "project_not_found"

    response = await client.post("/api/comments", json={"task_id": task["id"], "body_md": " "})
    assert response.status_code == 422


async def test_edit_marks_edited(client: httpx2.AsyncClient, task: Json) -> None:
    comment = await post(client, task_id=task["id"], body_md="Frist")

    response = await client.patch(f"/api/comments/{comment['id']}", json={"body_md": "First"})

    assert response.status_code == 200
    assert response.json()["body_md"] == "First"
    assert response.json()["edited_at"] is not None


async def test_delete_and_restore(client: httpx2.AsyncClient, task: Json) -> None:
    comment = await post(client, task_id=task["id"], body_md="Oops")
    url = f"/api/comments/{comment['id']}"

    assert (await client.patch(url, json={"archived": True})).json()["archived_at"] is not None
    listed = await client.get("/api/comments", params={"task_id": task["id"]})
    assert listed.json() == []

    assert (await client.patch(url, json={"archived": False})).json()["archived_at"] is None


async def test_only_the_author_edits_and_admins_delete(
    client: httpx2.AsyncClient, task: Json, anna: User, act_as: ActAs
) -> None:
    comment = await post(client, task_id=task["id"], body_md="Mine")
    url = f"/api/comments/{comment['id']}"
    anna.role = UserRole.ADMIN

    with act_as(anna):
        response = await client.patch(url, json={"body_md": "Changed"})
        assert response.status_code == 403
        assert response.json()["detail"]["code"] == "comment_forbidden"
        assert (await client.patch(url, json={"archived": True})).status_code == 200

        anna.role = UserRole.MEMBER
        assert (await client.patch(url, json={"archived": False})).status_code == 403


async def notifications_of(client: httpx2.AsyncClient, act_as: ActAs, someone: User) -> list[Json]:
    with act_as(someone):
        return (await client.get("/api/notifications")).json()


async def test_reactions_one_per_person_like_whatsapp(
    client: httpx2.AsyncClient,
    task: Json,
    anna: User,
    user: User,
    act_as: ActAs,
    session: AsyncSession,
) -> None:
    # Anna writes; the `user` fixture reacts.
    with act_as(anna):
        comment = await post(client, task_id=task["id"], body_md="Fertig!")
    url = f"/api/comments/{comment['id']}/reaction"

    reacted = await client.put(url, json={"emoji": "thumbs_up"})
    assert reacted.status_code == 200, reacted.text
    assert [(r["emoji"], r["user"]["id"]) for r in reacted.json()["reactions"]] == [
        ("thumbs_up", str(user.id))
    ]
    # A new one replaces it: still one per person.
    replaced = (await client.put(url, json={"emoji": "tada"})).json()
    assert [r["emoji"] for r in replaced["reactions"]] == ["tada"]

    # Anna hears about it once per message, with the latest reaction, unread.
    [told] = [n for n in await notifications_of(client, act_as, anna) if n["kind"] == "reaction"]
    assert (told["actor"]["id"], told["reaction"], told["read_at"]) == (
        str(user.id),
        "tada",
        None,
    )

    # Someone else reacts too: two reactions, still one notification (now theirs).
    bob = User(email="bob@example.com", name="Bob")
    session.add(bob)
    await session.commit()
    with act_as(bob):
        both = (await client.put(url, json={"emoji": "joy"})).json()
    assert sorted(r["emoji"] for r in both["reactions"]) == ["joy", "tada"]
    [told] = [n for n in await notifications_of(client, act_as, anna) if n["kind"] == "reaction"]
    assert (told["actor"]["name"], told["reaction"]) == ("Bob", "joy")

    # Taken back before Anna read it: the notification goes; the reaction list shrinks.
    with act_as(bob):
        after = (await client.delete(url)).json()
    assert [r["emoji"] for r in after["reactions"]] == ["tada"]
    assert [
        n for n in await notifications_of(client, act_as, anna) if n["kind"] == "reaction"
    ] == []

    # Reacting to your own message tells nobody.
    with act_as(anna):
        own = (await client.put(url, json={"emoji": "pray"})).json()
    assert sorted(r["emoji"] for r in own["reactions"]) == ["pray", "tada"]
    assert [
        n for n in await notifications_of(client, act_as, anna) if n["kind"] == "reaction"
    ] == []

    # Listed with the comments; unknown emoji refused; deleted messages can't get any.
    listed = (await client.get("/api/comments", params={"task_id": task["id"]})).json()
    assert len(listed[0]["reactions"]) == 2
    assert (await client.put(url, json={"emoji": "heart"})).status_code == 422
    with act_as(anna):
        await client.patch(f"/api/comments/{comment['id']}", json={"archived": True})
    assert (await client.put(url, json={"emoji": "smile"})).status_code == 404


async def test_replies_quote_the_message_they_answer(
    client: httpx2.AsyncClient,
    task: Json,
    project: Json,
    anna: User,
    user: User,
    act_as: ActAs,
) -> None:
    # Anna writes in the project chat; the `user` fixture answers her.
    with act_as(anna):
        question = await post(client, project_id=project["id"], body_md="Wer macht das?")
    reply = await post(client, project_id=project["id"], body_md="Ich!", reply_to_id=question["id"])

    quote = reply["reply_to"]
    assert (quote["id"], quote["author"]["name"], quote["body_md"]) == (
        question["id"],
        "Anna",
        "Wer macht das?",
    )
    assert quote["archived_at"] is None
    assert question["reply_to"] is None
    # Anna hears about the answer, though she doesn't own the project's chat.
    told = await notifications_of(client, act_as, anna)
    assert [(n["kind"], n["actor"]["id"]) for n in told] == [("comment", str(user.id))]

    # Deleted, the quote says so; the reply stays.
    await client.patch(f"/api/comments/{question['id']}", json={"archived": True})
    listed = (await client.get("/api/comments", params={"project_id": project["id"]})).json()
    assert [c["id"] for c in listed] == [reply["id"]]
    assert listed[0]["reply_to"]["archived_at"] is not None
    assert listed[0]["reply_to"]["body_md"] == ""


async def test_replies_stay_in_their_chat(
    client: httpx2.AsyncClient, task: Json, project: Json
) -> None:
    in_task = await post(client, task_id=task["id"], body_md="Task")
    in_chat = await post(client, project_id=project["id"], body_md="Chat")
    deleted = await post(client, task_id=task["id"], body_md="Weg")
    await client.patch(f"/api/comments/{deleted['id']}", json={"archived": True})

    for body in (
        {"project_id": project["id"], "reply_to_id": in_task["id"]},
        {"task_id": task["id"], "reply_to_id": in_chat["id"]},
        {"task_id": task["id"], "reply_to_id": deleted["id"]},
        {"task_id": task["id"], "reply_to_id": str(uuid.uuid7())},
    ):
        response = await client.post("/api/comments", json={**body, "body_md": "Antwort"})
        assert response.status_code == 422, body
        assert response.json()["detail"]["code"] == "comment_reply_invalid"
