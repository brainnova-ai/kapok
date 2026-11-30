"""A project's notes ("Notizen" tab): each its own entry, pinned ones first, then the
newest; archived ones hidden; and the old single text moved into a first note."""

from pathlib import Path
from typing import Any

import httpx2
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
BACKEND_DIR = Path(__file__).parent.parent
NOTES = "0b094b32f065"


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    response = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    return response.json()


async def add(client: httpx2.AsyncClient, project: Json, **fields: object) -> Json:
    response = await client.post("/api/project-notes", json={"project_id": project["id"], **fields})
    assert response.status_code == 201, response.text
    return response.json()


async def notes(
    client: httpx2.AsyncClient, project: Json, *, include_archived: bool = False
) -> list[Json]:
    params = {"project_id": project["id"], "include_archived": str(include_archived).lower()}
    response = await client.get("/api/project-notes", params=params)
    return response.json()


async def test_notes_newest_first_pinned_on_top(
    client: httpx2.AsyncClient, project: Json, user: User
) -> None:
    access = await add(client, project, title=" Zugänge ", body_md="Siehe Drive")
    meeting = await add(client, project, title="Kick-off", body_md="- Ziele besprochen")
    assert access["title"] == "Zugänge"
    assert access["created_by"]["id"] == str(user.id)
    assert [n["title"] for n in await notes(client, project)] == ["Kick-off", "Zugänge"]

    await client.patch(f"/api/project-notes/{access['id']}", json={"pinned": True})
    assert [n["title"] for n in await notes(client, project)] == ["Zugänge", "Kick-off"]

    changed = await client.patch(
        f"/api/project-notes/{meeting['id']}", json={"body_md": "", "title": None}
    )
    assert (changed.json()["title"], changed.json()["body_md"]) == ("Kick-off", "")


async def test_archived_notes_are_hidden_and_come_back(
    client: httpx2.AsyncClient, project: Json
) -> None:
    note = await add(client, project, title="Alt")
    url = f"/api/project-notes/{note['id']}"
    await client.patch(url, json={"archived": True})
    assert await notes(client, project) == []
    assert len(await notes(client, project, include_archived=True)) == 1
    await client.patch(url, json={"archived": False})
    assert [n["title"] for n in await notes(client, project)] == ["Alt"]


async def test_notes_need_a_project_and_keep_to_limits(
    client: httpx2.AsyncClient, project: Json
) -> None:
    missing = await client.post(
        "/api/project-notes", json={"project_id": "0199a0c0-0000-7000-8000-000000000000"}
    )
    assert missing.status_code == 404
    too_long = await client.post(
        "/api/project-notes", json={"project_id": project["id"], "body_md": "x" * 100_001}
    )
    assert too_long.status_code == 422
    unknown = await client.patch(
        "/api/project-notes/0199a0c0-0000-7000-8000-000000000000", json={"pinned": True}
    )
    assert unknown.json()["detail"]["code"] == "project_note_not_found"


def test_the_old_text_becomes_the_first_note(test_database_url: str) -> None:
    config = Config(toml_file=str(BACKEND_DIR / "pyproject.toml"))
    config.attributes["database_url"] = test_database_url
    engine = create_engine(test_database_url)
    command.downgrade(config, f"{NOTES}-1")
    try:
        with engine.begin() as connection:
            run = connection.execute
            customer = run(text("INSERT INTO customers (name) VALUES ('ACME') RETURNING id"))
            customer_id = customer.scalar_one()
            for key, notes_md in (("WEB", "Zugang: Drive"), ("APP", "  ")):
                run(
                    text(
                        "INSERT INTO projects (customer_id, name, key, color, notes_md)"
                        " VALUES (:c, :key, :key, 'teal', :notes)"
                    ),
                    {"c": customer_id, "key": key, "notes": notes_md},
                )

        command.upgrade(config, NOTES)

        with engine.begin() as connection:
            rows = connection.execute(
                text(
                    "SELECT p.key, n.title, n.body_md, n.created_by_id FROM project_notes n"
                    " JOIN projects p ON p.id = n.project_id"
                )
            ).all()
            assert [tuple(row) for row in rows] == [("WEB", "Notizen", "Zugang: Drive", None)]
            for table in ("project_notes", "tasks", "projects", "customers"):
                connection.execute(text(f"DELETE FROM {table}"))
    finally:
        command.upgrade(config, "head")
        engine.dispose()
