from typing import Any

import httpx2
import pytest
from sqlalchemy import func, select, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.comments.models import Comment
from kapok.dates import local_today
from kapok.db.search import SIMPLE, comment_document, task_document
from kapok.search.service import prefix_query
from kapok.tasks.models import Task
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def search(client: httpx2.AsyncClient, q: str) -> Json:
    response = await client.get("/api/search", params={"q": q})
    assert response.status_code == 200, response.text
    return response.json()


def keys(body: Json) -> list[tuple[str, str]]:
    return [(hit["task"]["key"], hit["matched"]) for hit in body["tasks"]]


@pytest.fixture
async def data(client: httpx2.AsyncClient, user: User) -> Json:
    acme = await post(client, "/api/customers", name="ACME Industries")
    project = await post(client, "/api/projects", customer_id=acme["id"], name="Website Relaunch")

    async def task(title: str, **extra: object) -> Json:
        return await post(client, "/api/tasks", project_id=project["id"], title=title, **extra)

    invoice = await task("Rechnungsvorlage bauen")
    login = await task("Login", description_md="Der Kunde braucht **Zwei-Faktor** über SMS.")
    chat = await task("Abstimmung")
    await post(
        client,
        "/api/comments",
        task_id=chat["id"],
        body_md=f'[@ id="{user.id}" label="Anna"] die Druckerei liefert am '
        "[Freitag](https://example.com/plan).",
    )
    return {"acme": acme, "project": project, "invoice": invoice, "login": login, "chat": chat}


async def test_finds_tasks_by_title_prefix(client: httpx2.AsyncClient, data: Json) -> None:
    body = await search(client, "rechn")
    assert keys(body) == [(data["invoice"]["key"], "title")]
    assert body["tasks"][0]["snippet"] is None
    assert body["tasks"][0]["project"]["name"] == "Website Relaunch"
    assert body["tasks"][0]["status"] == "not_started"


async def test_finds_description_and_comment_with_snippet(
    client: httpx2.AsyncClient, data: Json
) -> None:
    # Snippets are plain text: no highlight markers, Markdown or mention markup.
    description = await search(client, "Zwei-Faktor")
    assert keys(description) == [(data["login"]["key"], "description")]
    assert description["tasks"][0]["snippet"] == "Kunde braucht Zwei-Faktor über SMS."

    comment = await search(client, "druckerei frei")  # every word, each as a prefix
    assert keys(comment) == [(data["chat"]["key"], "comment")]
    assert comment["tasks"][0]["snippet"] == "Anna die Druckerei liefert am Freitag."

    assert (await search(client, "druckerei montag"))["tasks"] == []


async def test_finds_what_people_see_not_markup(client: httpx2.AsyncClient, data: Json) -> None:
    # A mention is [@ id="…" label="Anna"], a link [Freitag](https://example.com/plan).
    assert keys(await search(client, "anna")) == [(data["chat"]["key"], "comment")]
    for markup in ["label", "id", "example", "plan"]:
        assert (await search(client, markup))["tasks"] == [], markup


async def test_open_only_leaves_out_finished_tasks(client: httpx2.AsyncClient, data: Json) -> None:
    response = await client.patch(f"/api/tasks/{data['invoice']['id']}", json={"status": "done"})
    assert response.status_code == 200, response.text
    assert keys(await search(client, "rechn")) == [(data["invoice"]["key"], "title")]
    response = await client.get("/api/search", params={"q": "rechn", "open_only": True})
    assert response.json()["tasks"] == []
    response = await client.get("/api/search", params={"q": "druckerei", "open_only": True})
    assert keys(response.json()) == [(data["chat"]["key"], "comment")]


async def test_queries_use_the_indexes(session: AsyncSession) -> None:
    """The migration writes the index expressions by hand; Postgres only uses an index
    while its expression equals the one the query builds (db/search.py)."""
    await session.execute(text("SET LOCAL enable_seqscan = off"))
    query = func.to_tsquery(SIMPLE, "rech:*")
    statements = {
        "ix_tasks_search": select(Task.id).where(
            task_document(Task.title, Task.description_md).op("@@")(query)
        ),
        "ix_comments_search": select(Comment.id).where(
            comment_document(Comment.body_md).op("@@")(query)
        ),
    }
    for index, statement in statements.items():
        sql = statement.compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
        plan = "\n".join(await session.scalars(text(f"EXPLAIN {sql}")))
        assert index in plan, plan


async def test_finds_tasks_by_key_first(client: httpx2.AsyncClient, data: Json) -> None:
    key = data["login"]["key"]  # e.g. WR-2
    body = await search(client, key.lower())
    assert keys(body)[0] == (key, "key")


async def test_finds_projects_and_customers(client: httpx2.AsyncClient, data: Json) -> None:
    body = await search(client, "relaunch")
    assert [p["name"] for p in body["projects"]] == ["Website Relaunch"]
    assert body["projects"][0]["customer"]["name"] == "ACME Industries"
    by_key = await search(client, data["project"]["key"])
    assert [p["name"] for p in by_key["projects"]] == ["Website Relaunch"]
    assert [c["name"] for c in (await search(client, "industr"))["customers"]] == [
        "ACME Industries"
    ]


async def test_leaves_out_archived(client: httpx2.AsyncClient, data: Json) -> None:
    await client.patch(f"/api/tasks/{data['invoice']['id']}", json={"archived": True})
    assert (await search(client, "rechn"))["tasks"] == []

    await client.patch(f"/api/projects/{data['project']['id']}", json={"archived": True})
    await client.patch(f"/api/customers/{data['acme']['id']}", json={"archived": True})
    body = await search(client, "druckerei")
    assert body["tasks"] == []
    assert (await search(client, "relaunch"))["projects"] == []
    assert (await search(client, "acme"))["customers"] == []


async def test_odd_input_is_safe(client: httpx2.AsyncClient, data: Json) -> None:
    assert (await search(client, "Rechn & | ! :* '"))["tasks"][0]["task"]["key"] == data["invoice"][
        "key"
    ]
    assert (await search(client, "%_"))["projects"] == []
    response = await client.get("/api/search", params={"q": "x"})
    assert response.status_code == 422


def test_prefix_query() -> None:
    assert prefix_query("Rech  kun") == "rech:* & kun:*"
    assert prefix_query("a&b|!c") == "a:* & b:* & c:*"
    assert prefix_query("!!") is None


async def test_mine_keeps_only_my_tasks(client: httpx2.AsyncClient, data: Json, user: User) -> None:
    await client.patch(f"/api/tasks/{data['chat']['id']}", json={"assignee_ids": [str(user.id)]})
    response = await client.get("/api/search", params={"q": "a", "mine": True})
    assert response.status_code == 422  # still at least two characters

    everything = await search(client, "abstimmung")
    assert len(everything["tasks"]) == 1
    response = await client.get("/api/search", params={"q": "druckerei", "mine": True})
    assert [hit["task"]["key"] for hit in response.json()["tasks"]] == [data["chat"]["key"]]
    response = await client.get("/api/search", params={"q": "rechn", "mine": True})
    assert response.json()["tasks"] == []
    # Projects and customers aren't assigned to anyone, so they stay.
    response = await client.get("/api/search", params={"q": "relaunch", "mine": True})
    assert len(response.json()["projects"]) == 1


async def test_names_the_parent_and_puts_my_recent_tasks_first(
    client: httpx2.AsyncClient, data: Json
) -> None:
    project = data["project"]["id"]
    general = await post(client, "/api/tasks", project_id=project, title="Meetings")
    sales = await post(client, "/api/tasks", project_id=project, title="Vertrieb")
    sales_meetings = await post(
        client, "/api/tasks", project_id=project, parent_id=sales["id"], title="Meetings"
    )

    hits = (await search(client, "meeting"))["tasks"]
    # The parent tells the two apart.
    parents = {hit["task"]["id"]: hit["parent"] for hit in hits}
    assert parents[general["id"]] is None
    assert parents[sales_meetings["id"]] == {
        "id": sales["id"],
        "key": sales["key"],
        "title": "Vertrieb",
    }

    # Time I logged lately puts that one first.
    await post(
        client,
        "/api/time-entries",
        task_id=sales_meetings["id"],
        work_date=str(local_today()),
        duration_minutes=30,
    )
    hits = (await search(client, "meeting"))["tasks"]
    assert [hit["task"]["id"] for hit in hits] == [sales_meetings["id"], general["id"]]
