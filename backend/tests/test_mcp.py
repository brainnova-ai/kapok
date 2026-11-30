"""The MCP tools, through the SDK's in-process client, and the endpoint's token check."""

import uuid
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from typing import Any, cast

import httpx2
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI, HTTPException
from mcp.client import Client
from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp_types import TextContent
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.activity.models import ActivityEvent
from kapok.dates import local_today
from kapok.google_calendar import service as calendar
from kapok.google_calendar.api import Grant
from kapok.mcp.server import build_server, parse_duration
from kapok.tasks import service as tasks
from kapok.tasks.schemas import TaskCreate
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


# The project fixture as list_projects shows it (no rates set).
WEBSITE = {
    "key": "WEB",
    "name": "Website",
    "hourly_rate_eur": None,
    "own_rate": False,
    "billable_default": True,
}


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await client.post("/api/customers", json={"name": "ACME"})
    response = await client.post(
        "/api/projects", json={"customer_id": customer.json()["id"], "name": "Website"}
    )
    return response.json()


async def create_task(client: httpx2.AsyncClient, project: Json, title: str, **extra: Any) -> Json:
    response = await client.post(
        "/api/tasks", json={"project_id": project["id"], "title": title, **extra}
    )
    assert response.status_code == 201, response.text
    return response.json()


def server_as(session: AsyncSession, someone: User) -> MCPServer:
    """The tools, running as `someone` on the test session."""

    @asynccontextmanager
    async def open_session() -> AsyncGenerator[AsyncSession]:
        yield session

    async def as_someone(_ctx: Context, _session: AsyncSession) -> User | None:
        return someone

    return build_server(open_session, as_someone)


@pytest.fixture
def server(session: AsyncSession, user: User) -> MCPServer:
    """The tools, running as `user` (an admin)."""
    return server_as(session, user)


async def call(server: MCPServer, tool: str, **arguments: Any) -> Any:
    """The tool's structured result; a tool error fails with its text."""
    async with Client(server) as client:
        result = await client.call_tool(tool, arguments)
    if result.is_error:
        raise ToolFailedError(cast(TextContent, result.content[0]).text)
    structured: Any = result.structured_content
    return structured.get("result", structured)


class ToolFailedError(Exception):
    pass


def test_durations() -> None:
    assert [parse_duration(text) for text in ("1:30", "1,5h", "1.5", "2h", "90m", "45 min")] == [
        90,
        90,
        90,
        120,
        90,
        45,
    ]
    for wrong in ("", "abc", "0", "25h", "1:75"):
        with pytest.raises(Exception, match="duration"):
            parse_duration(wrong)


async def test_reading_shows_only_the_minimal_fields(
    client: httpx2.AsyncClient, project: Json, user: User, server: MCPServer
) -> None:
    due = local_today() + timedelta(days=3)
    await create_task(
        client,
        project,
        "Launch page",
        description_md="Secret customer details",
        due_date=str(due),
        assignee_ids=[str(user.id)],
    )
    await create_task(client, project, "Imprint")
    archived = await create_task(client, project, "Launch old")
    await client.patch(f"/api/tasks/{archived['id']}", json={"archived": True})
    template = await client.post("/api/projects", json={"name": "Vorlage", "is_template": True})
    await create_task(client, template.json(), "Launch template")

    found = await call(server, "search_tasks", query="launch")
    assert found == [
        {
            "key": "WEB-1",
            "title": "Launch page",
            "status": "not_started",
            "due_date": str(due),
            "project": "Website",
        }
    ]
    assert [t["key"] for t in await call(server, "search_tasks", query="web-2")] == ["WEB-2"]
    assert [t["title"] for t in await call(server, "my_open_tasks")] == ["Launch page"]
    assert await call(server, "list_projects") == [WEBSITE]


async def test_project_notes(client: httpx2.AsyncClient, project: Json, server: MCPServer) -> None:
    notes = "- [Briefing](https://drive.google.com/file/d/abc)"
    created = await client.post(
        "/api/project-notes",
        json={"project_id": project["id"], "title": "Dokumente", "body_md": notes},
    )
    await client.post("/api/project-notes", json={"project_id": project["id"], "title": "Alt"})
    await client.patch(f"/api/project-notes/{created.json()['id']}", json={"pinned": True})

    result = await call(server, "get_project_notes", project_key="web")
    assert (result["key"], result["name"], result["customer"]) == ("WEB", "Website", "ACME")
    assert [(n["title"], n["text"], n["pinned"]) for n in result["notes"]] == [
        ("Dokumente", notes, True),
        ("Alt", "", False),
    ]
    with pytest.raises(ToolFailedError, match="No project with that key"):
        await call(server, "get_project_notes", project_key="NOPE")


async def test_a_task_in_full_without_its_comments(
    client: httpx2.AsyncClient, project: Json, user: User, server: MCPServer
) -> None:
    task = await create_task(
        client,
        project,
        "Launch page",
        description_md="Hero, pricing, contact",
        estimate_minutes=120,
        assignee_ids=[str(user.id)],
    )
    await create_task(client, project, "Copy", parent_id=task["id"], estimate_minutes=60)
    await client.post(
        "/api/time-entries",
        json={"task_id": task["id"], "work_date": str(local_today()), "duration_minutes": 45},
    )
    await client.post("/api/comments", json={"task_id": task["id"], "body_md": "Secret chat"})

    detail = await call(server, "get_task", task_key="WEB-1")
    assert detail["description"] == "Hero, pricing, contact"
    assert detail["customer"] == "ACME"
    assert detail["assignees"] == ["Tester"]
    # The parent's estimate covers its subtask's.
    assert (detail["estimate_minutes"], detail["logged_minutes"]) == (120, 45)
    assert [subtask["key"] for subtask in detail["subtasks"]] == ["WEB-2"]
    assert "Secret chat" not in str(detail)


async def test_the_time_report_has_hours_and_amounts(
    client: httpx2.AsyncClient, user: User, server: MCPServer, session: AsyncSession
) -> None:
    customer = (await client.post("/api/customers", json={"name": "ACME GmbH"})).json()
    project = (
        await client.post(
            "/api/projects",
            json={"customer_id": customer["id"], "name": "Shop", "hourly_rate_cents": 10_000},
        )
    ).json()
    task = await create_task(client, project, "Checkout")
    today = str(local_today())
    await client.post(
        "/api/time-entries",
        json={"task_id": task["id"], "work_date": today, "duration_minutes": 90},
    )
    await client.post(
        "/api/cost-rates",
        json={"user_id": str(user.id), "valid_from": "2020-01-01", "hourly_cost_cents": 4000},
    )

    report = await call(
        server, "time_report", date_from=today, date_to=today, customer="acme", person="Tester"
    )
    assert report["totals"]["total_minutes"] == 90
    assert report["totals"]["billable_value_eur"] == 150.0
    assert report["totals"]["cost_eur"] == 60.0
    assert [row["project_key"] for row in report["by_project"]] == ["SHO"]
    assert [row["person"] for row in report["by_person"]] == ["Tester"]

    # A member sees hours and amounts, but no internal costs (like in the app).
    member = User(email="mia@example.com", name="Mia")
    session.add(member)
    await session.commit()
    as_member = await call(
        server_as(session, member), "time_report", date_from=today, date_to=today
    )
    assert as_member["totals"]["billable_value_eur"] == 150.0
    assert as_member["totals"]["cost_eur"] is None

    with pytest.raises(ToolFailedError, match="No unique customer"):
        await call(server, "time_report", date_from=today, date_to=today, customer="Nobody")


async def test_logging_time_and_the_timer(
    client: httpx2.AsyncClient, project: Json, user: User, server: MCPServer, session: AsyncSession
) -> None:
    await create_task(client, project, "Review")
    logged = await call(server, "log_time", task_key="web-1", duration="1:30", note="Review")
    assert logged == {"task": "WEB-1", "date": str(local_today()), "minutes": 90}

    assert await call(server, "start_timer", task_key="WEB-1") == {
        "task": "WEB-1",
        "running": True,
        "minutes": None,
    }
    stopped = await call(server, "stop_timer")
    assert (stopped["task"], stopped["running"]) == ("WEB-1", False)
    with pytest.raises(ToolFailedError, match="No timer is running"):
        await call(server, "stop_timer")

    entries = list(await session.scalars(select(TimeEntry).where(TimeEntry.user_id == user.id)))
    assert [entry.via for entry in entries] == ["claude", "claude"]


async def test_creating_tasks_and_their_status(
    client: httpx2.AsyncClient, project: Json, user: User, server: MCPServer, session: AsyncSession
) -> None:
    anna = User(email="anna@example.com", name="Anna Schmidt")
    session.add(anna)
    await session.commit()

    created = await call(
        server,
        "create_tasks",
        project_key="web",
        new_tasks=[
            {"title": "Kickoff", "assignees": ["Anna"]},
            {"title": "Protokoll", "description": "Notes", "due_date": str(local_today())},
        ],
    )
    assert created == [{"key": "WEB-1", "title": "Kickoff"}, {"key": "WEB-2", "title": "Protokoll"}]
    kickoff = (await client.get("/api/tasks/by-key/WEB-1")).json()
    assert [a["name"] for a in kickoff["assignees"]] == ["Anna Schmidt"]

    with pytest.raises(ToolFailedError, match="No unique teammate"):
        await call(
            server,
            "create_tasks",
            project_key="WEB",
            new_tasks=[{"title": "X", "assignees": ["Bob"]}],
        )
    assert len((await client.get("/api/tasks", params={"project_id": project["id"]})).json()) == 2

    # Subtasks: under a top-level task of the same project only.
    created = await call(
        server,
        "create_tasks",
        project_key="WEB",
        parent_key="WEB-1",
        new_tasks=[{"title": "Agenda"}],
    )
    assert created == [{"key": "WEB-3", "title": "Agenda"}]
    agenda = (await client.get("/api/tasks/by-key/WEB-3")).json()
    assert agenda["parent"]["key"] == "WEB-1"
    with pytest.raises(ToolFailedError, match="top-level task of the same project"):
        await call(
            server,
            "create_tasks",
            project_key="WEB",
            parent_key="WEB-3",
            new_tasks=[{"title": "Too deep"}],
        )

    changed = await call(server, "set_task_status", task_key="WEB-1", status="done")
    assert changed == {"task": "WEB-1", "status": "done"}
    events = list(
        await session.scalars(select(ActivityEvent).where(ActivityEvent.task_id == kickoff["id"]))
    )
    assert {event.via for event in events} == {"claude"}
    history = (await client.get(f"/api/tasks/{kickoff['id']}/activity")).json()
    assert {event["via"] for event in history} == {"claude"}


async def test_refusals_come_back_as_tool_errors(
    client: httpx2.AsyncClient, project: Json, server: MCPServer
) -> None:
    with pytest.raises(ToolFailedError, match="No task with that key"):
        await call(server, "log_time", task_key="WEB-99", duration="1h")
    with pytest.raises(ToolFailedError, match="No project with that key"):
        await call(server, "create_tasks", project_key="NOPE", new_tasks=[{"title": "X"}])
    # A locked (invoiced) month.
    await create_task(client, project, "Old work")
    last_month = local_today().replace(day=1) - timedelta(days=1)
    month = last_month.replace(day=1)
    locked = await client.post(
        "/api/billed-periods",
        json={
            "customer_id": project["customer"]["id"],
            "month": str(month),
            "invoiced_on": str(local_today()),
        },
    )
    assert locked.status_code == 201, locked.text
    with pytest.raises(ToolFailedError, match="invoiced and locked"):
        await call(server, "log_time", task_key="WEB-1", duration="1h", work_date=str(month))


@pytest.mark.fresh_app  # starts Claude's endpoint, which runs once per app
async def test_the_endpoint_needs_a_working_token(app: FastAPI, client: httpx2.AsyncClient) -> None:
    created = (await client.post("/api/tokens", json={"name": "Laptop"})).json()
    request: dict[str, object] = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
    headers = {"Accept": "application/json, text/event-stream"}

    transport = httpx2.ASGITransport(app=app)
    async with (
        app.state.mcp.session_manager.run(),
        httpx2.AsyncClient(transport=transport, base_url="http://localhost") as mcp,
    ):
        response = await mcp.post("/api/mcp/", json=request, headers=headers)
        assert response.status_code == 401
        # Where Claude finds out how to sign in instead (oauth/, test_oauth_api.py).
        assert response.headers["www-authenticate"].startswith("Bearer resource_metadata=")

        wrong = {**headers, "Authorization": "Bearer bnpm_wrong"}
        assert (await mcp.post("/api/mcp/", json=request, headers=wrong)).status_code == 401

        working = {**headers, "Authorization": f"Bearer {created['token']}"}
        response = await mcp.post("/api/mcp/", json=request, headers=working)
        assert response.status_code == 200, response.text
        assert "log_time" in response.text

        # A tool runs as the token's owner, also for clients that send an Origin.
        call_tool: dict[str, object] = {
            **request,
            "method": "tools/call",
            "params": {"name": "list_projects", "arguments": {}},
        }
        with_origin = {**working, "Origin": "http://localhost:6274"}
        response = await mcp.post("/api/mcp/", json=call_tool, headers=with_origin)
        assert response.status_code == 200, response.text
        assert '"isError":false' in response.text.replace(" ", "")

        await client.patch(f"/api/tokens/{created['id']}", json={"archived": True})
        assert (await mcp.post("/api/mcp/", json=request, headers=working)).status_code == 401


async def test_the_exact_key_comes_first_and_my_tasks_sort_by_number(
    client: httpx2.AsyncClient, project: Json, user: User, server: MCPServer
) -> None:
    first = await create_task(client, project, "First", assignee_ids=[str(user.id)])
    await client.patch(f"/api/tasks/{first['id']}", json={"status": "done"})
    for number in range(2, 20):
        await create_task(client, project, f"Task {number}", assignee_ids=[str(user.id)])

    # WEB-10 to WEB-19 are open and match the prefix too, but WEB-1 is the one asked for.
    found = await call(server, "search_tasks", query="WEB-1")
    assert [t["key"] for t in found][:2] == ["WEB-1", "WEB-10"]
    mine = [t["key"] for t in await call(server, "my_open_tasks")]
    assert mine[:3] == ["WEB-2", "WEB-3", "WEB-4"]


async def test_tasks_of_archived_projects_are_left_out(
    client: httpx2.AsyncClient, project: Json, user: User, server: MCPServer
) -> None:
    await create_task(client, project, "Old work", assignee_ids=[str(user.id)])
    await client.patch(f"/api/projects/{project['id']}", json={"archived": True})

    assert await call(server, "my_open_tasks") == []
    assert await call(server, "search_tasks", query="WEB-1") == []
    with pytest.raises(ToolFailedError, match="No task with that key"):
        await call(server, "get_task", task_key="WEB-1")
    with pytest.raises(ToolFailedError, match="No task with that key"):
        await call(server, "log_time", task_key="WEB-1", duration="1h")


async def test_creating_several_tasks_is_all_or_nothing(
    project: Json, user: User, session: AsyncSession
) -> None:
    project_id = uuid.UUID(project["id"])
    ok = TaskCreate(project_id=project_id, title="Fine")
    wrong = TaskCreate(
        project_id=project_id,
        title="Ends before it starts",
        start_date=date(2026, 10, 16),
        due_date=date(2026, 10, 15),
    )
    with pytest.raises(HTTPException):
        await tasks.create_tasks(session, [ok, wrong], created_by=user)
    await session.rollback()
    assert await tasks.list_tasks(session, project_id=project_id) == []


async def test_reading_changing_and_deleting_time_entries(
    client: httpx2.AsyncClient, project: Json, user: User, server: MCPServer, session: AsyncSession
) -> None:
    await create_task(client, project, "Review")
    await create_task(client, project, "Doku")
    day = local_today() - timedelta(days=1)
    await call(
        server,
        "log_time",
        task_key="WEB-1",
        duration="1:30",
        work_date=str(day),
        start_time="09:15",
        note="Review",
        billable=False,
    )
    assert await call(server, "current_timer") is None
    await call(server, "start_timer", task_key="WEB-2", note="Schreiben")
    running = await call(server, "current_timer")
    assert (running["task"], running["note"]) == ("WEB-2", "Schreiben")

    listed = await call(server, "list_time_entries", date_from=str(day), date_to=str(local_today()))
    by_task = {entry["task"]: entry for entry in listed["entries"]}
    review = by_task["WEB-1"]
    assert (review["start"], review["end"], review["minutes"]) == ("09:15", "10:45", 90)
    assert (review["billable"], review["person"], review["locked"]) == (False, "Tester", False)
    assert by_task["WEB-2"]["running"] is True
    assert (listed["total_minutes"], listed["truncated"]) == (90, False)

    changed = await call(
        server,
        "update_time_entry",
        entry_id=review["id"],
        task_key="WEB-2",
        duration="2h",
        note="Review und Doku",
        start_time="08:00",
    )
    assert (changed["task"], changed["minutes"], changed["note"]) == (
        "WEB-2",
        120,
        "Review und Doku",
    )
    assert (changed["start"], changed["end"]) == ("08:00", "10:00")
    await call(server, "delete_time_entry", entry_id=review["id"])
    listed = await call(server, "list_time_entries", date_from=str(day), date_to=str(day))
    assert listed["entries"] == []

    # Someone else's: readable by name, never changeable through Claude, not even by an
    # admin (the `user` fixture is one).
    anna = User(email="anna@example.com", name="Anna Schmidt")
    session.add(anna)
    await session.commit()
    anna_server = server_as(session, anna)
    await call(anna_server, "log_time", task_key="WEB-1", duration="30m")
    annas = await call(
        server,
        "list_time_entries",
        date_from=str(local_today()),
        date_to=str(local_today()),
        person="Anna",
    )
    [entry] = annas["entries"]
    assert entry["person"] == "Anna Schmidt"
    mine = await call(
        anna_server, "list_time_entries", date_from=str(day), date_to=str(local_today())
    )
    assert [e["person"] for e in mine["entries"]] == ["Anna Schmidt"]
    running_id = by_task["WEB-2"]["id"]
    with pytest.raises(ToolFailedError, match="Only your own time entries"):
        await call(anna_server, "update_time_entry", entry_id=running_id, note="x")
    for tool, extra in [("update_time_entry", {"note": "x"}), ("delete_time_entry", {})]:
        with pytest.raises(ToolFailedError, match="Only your own time entries"):
            await call(server, tool, entry_id=entry["id"], **extra)


async def test_editing_a_task(
    client: httpx2.AsyncClient, project: Json, server: MCPServer, session: AsyncSession
) -> None:
    session.add(User(email="anna@example.com", name="Anna Schmidt"))
    await session.commit()
    await create_task(client, project, "Kickoff", due_date=str(local_today()))

    changed = await call(
        server,
        "update_task",
        task_key="WEB-1",
        title="Kickoff mit Kunde",
        description="**Agenda**",
        estimate="40h",
        assignees=["Anna"],
        clear=["due_date"],
    )
    assert changed["task"] == "WEB-1"
    assert set(changed["changed"]) == {"title", "description", "estimate", "assignees", "due_date"}
    task = (await client.get("/api/tasks/by-key/WEB-1")).json()
    assert (task["title"], task["description_md"], task["estimate_minutes"], task["due_date"]) == (
        "Kickoff mit Kunde",
        "**Agenda**",
        2400,
        None,
    )
    assert [a["name"] for a in task["assignees"]] == ["Anna Schmidt"]
    with pytest.raises(ToolFailedError, match="Nothing to change"):
        await call(server, "update_task", task_key="WEB-1")


async def test_moving_a_task(client: httpx2.AsyncClient, project: Json, server: MCPServer) -> None:
    await create_task(client, project, "Design")  # WEB-1
    logo = await create_task(client, project, "Logo")  # WEB-2
    app = (
        await client.post(
            "/api/projects", json={"customer_id": project["customer"]["id"], "name": "App"}
        )
    ).json()

    under = await call(server, "update_task", task_key="WEB-2", move_to="WEB-1")
    assert under == {"task": "WEB-2", "changed": ["moved"]}
    assert (await client.get(f"/api/tasks/{logo['id']}")).json()["parent"]["key"] == "WEB-1"

    # To another project with a change at once: the new key comes back.
    there = await call(server, "update_task", task_key="WEB-1", title="Brand", move_to="APP")
    assert there == {"task": "APP-1", "changed": ["title", "moved"]}
    assert (await client.get("/api/tasks/by-key/APP-2")).json()["parent"]["key"] == "APP-1"
    assert app["key"] == "APP"

    await create_task(client, app, "Other")  # APP-3
    with pytest.raises(ToolFailedError, match="A task with subtasks"):
        await call(server, "update_task", task_key="APP-1", move_to="APP-3")
    with pytest.raises(ToolFailedError, match="No project with that key"):
        await call(server, "update_task", task_key="APP-2", move_to="NOPE")


@pytest.mark.jour_fixe_off
async def test_no_jour_fixe_tool_without_jour_fixe(server: MCPServer) -> None:
    assert "book_jour_fixe" not in {tool.name for tool in await server.list_tools()}


async def test_people_and_customers(
    client: httpx2.AsyncClient, project: Json, server: MCPServer
) -> None:
    assert await call(server, "list_people") == ["Tester"]
    assert await call(server, "list_customers") == [
        {"name": "ACME", "hourly_rate_eur": None, "projects": [WEBSITE]}
    ]


async def test_absences_never_tell_sickness(
    client: httpx2.AsyncClient, server: MCPServer, session: AsyncSession
) -> None:
    anna = User(email="anna@example.com", name="Anna Schmidt")
    session.add(anna)
    await session.commit()
    sick = await client.post(
        "/api/absences",
        json={
            "kind": "sick",
            "start_date": "2026-12-07",
            "end_date": "2026-12-08",
            "note": "Grippe",
            "user_id": str(anna.id),
        },
    )
    assert sick.status_code == 201, sick.text

    mine = await call(
        server,
        "add_absence",
        start_date="2026-12-07",
        end_date="2026-12-11",
        note="Skiurlaub",
    )
    assert (mine["person"], mine["kind"], mine["hours"]) == ("Tester", "vacation", [])
    doctor = await call(
        server,
        "add_absence",
        start_date="2026-12-14",
        end_date="2026-12-14",
        kind="other",
        start_time="08:00",
        end_time="10:00",
    )
    assert doctor["hours"] == [{"date": "2026-12-14", "start": "08:00", "end": "10:00"}]

    listed = await call(server, "list_absences", date_from="2026-12-01", date_to="2026-12-31")
    # Anna's sick days only as "away", and no notes at all.
    assert [(a["person"], a["kind"]) for a in listed] == [
        ("Anna Schmidt", "away"),
        ("Tester", "vacation"),
        ("Tester", "other"),
    ]
    assert "Grippe" not in str(listed)
    assert "Skiurlaub" not in str(listed)
    only_anna = await call(
        server, "list_absences", date_from="2026-12-01", date_to="2026-12-31", person="Anna"
    )
    assert [a["kind"] for a in only_anna] == ["away"]

    # The same person can't be away twice; Anna at the same time is fine (done above).
    with pytest.raises(ToolFailedError, match="already away"):
        await call(server, "add_absence", start_date="2026-12-10", end_date="2026-12-10")
    with pytest.raises(ToolFailedError, match="single day"):
        await call(
            server,
            "add_absence",
            start_date="2026-12-15",
            end_date="2026-12-16",
            start_time="08:00",
            end_time="10:00",
        )

    # Changing: shorter, then only hours on a single day; Anna's sick days not at all.
    shorter = await call(
        server, "update_absence", absence_id=mine["id"], end_date="2026-12-09", note="Ski"
    )
    assert (shorter["start_date"], shorter["end_date"]) == ("2026-12-07", "2026-12-09")
    single = await call(
        server,
        "update_absence",
        absence_id=mine["id"],
        end_date="2026-12-07",
        start_time="13:00",
        end_time="17:00",
        kind="other",
    )
    assert (single["kind"], single["hours"]) == (
        "other",
        [{"date": "2026-12-07", "start": "13:00", "end": "17:00"}],
    )
    with pytest.raises(ToolFailedError, match="already away"):
        await call(server, "update_absence", absence_id=mine["id"], end_date="2026-12-14")
    own_sick = await client.post(
        "/api/absences",
        json={"kind": "sick", "start_date": "2026-12-28", "end_date": "2026-12-28"},
    )
    with pytest.raises(ToolFailedError, match="only be changed in the app"):
        await call(server, "update_absence", absence_id=own_sick.json()["id"], note="x")
    with pytest.raises(ToolFailedError, match="Nothing to change"):
        await call(server, "update_absence", absence_id=mine["id"])

    # Nothing is deleted through Claude.
    tools = {tool.name for tool in await server.list_tools()}
    assert "delete_absence" not in tools

    # Others' absences can't be entered or changed through Claude, not even by an admin.
    annas_vacation = await client.post(
        "/api/absences",
        json={
            "kind": "vacation",
            "start_date": "2026-12-21",
            "end_date": "2026-12-23",
            "user_id": str(anna.id),
        },
    )
    with pytest.raises(ToolFailedError, match="Only your own absences"):
        await call(server, "update_absence", absence_id=annas_vacation.json()["id"], note="x")
    tool = next(t for t in await server.list_tools() if t.name == "add_absence")
    assert "person" not in tool.input_schema["properties"]


async def test_rates_are_readable_and_admins_change_them(
    client: httpx2.AsyncClient, project: Json, server: MCPServer, session: AsyncSession
) -> None:
    await create_task(client, project, "Review")
    await call(server, "log_time", task_key="WEB-1", duration="1h")

    customer = await call(server, "set_hourly_rate", customer="acme", rate_eur=100)
    assert customer == {
        "customer": "ACME",
        "project_key": None,
        "hourly_rate_eur": 100.0,
        "effective_hourly_rate_eur": None,
    }
    [listed] = await call(server, "list_customers")
    assert listed["hourly_rate_eur"] == 100.0
    assert listed["projects"][0]["hourly_rate_eur"] == 100.0
    assert listed["projects"][0]["own_rate"] is False

    own = await call(server, "set_hourly_rate", project_key="web", rate_eur=112.5)
    assert (own["customer"], own["hourly_rate_eur"], own["effective_hourly_rate_eur"]) == (
        "ACME",
        112.5,
        112.5,
    )
    [website] = await call(server, "list_projects")
    assert (website["hourly_rate_eur"], website["own_rate"]) == (112.5, True)

    # New time gets the new rate; the time logged before keeps the one it was saved with.
    await call(server, "log_time", task_key="WEB-1", duration="30m")
    today = str(local_today())
    listed_entries = await call(server, "list_time_entries", date_from=today, date_to=today)
    assert sorted((e["minutes"], e["hourly_rate_eur"]) for e in listed_entries["entries"]) == [
        (30, 112.5),
        (60, None),
    ]

    # Without its own rate, the project takes the customer's again.
    cleared = await call(server, "set_hourly_rate", project_key="WEB", rate_eur=None)
    assert (cleared["hourly_rate_eur"], cleared["effective_hourly_rate_eur"]) == (None, 100.0)

    with pytest.raises(ToolFailedError, match="exactly one"):
        await call(server, "set_hourly_rate", rate_eur=90)
    with pytest.raises(ToolFailedError, match="No unique customer"):
        await call(server, "set_hourly_rate", customer="Nobody", rate_eur=90)
    anna = User(email="anna@example.com", name="Anna Schmidt")
    session.add(anna)
    await session.commit()
    with pytest.raises(ToolFailedError, match="Only admins"):
        await call(server_as(session, anna), "set_hourly_rate", customer="ACME", rate_eur=1)
    assert (await call(server, "list_customers"))[0]["hourly_rate_eur"] == 100.0


class CalendarStandIn:
    """Google's calendar with a few appointments; only reading is used here."""

    def __init__(self, appointments: list[Json]) -> None:
        self.appointments = appointments

    async def exchange_code(self, *, code: str, verifier: str, redirect_uri: str) -> Grant:
        raise NotImplementedError

    async def access_token(self, refresh_token: str) -> str:
        return "access"

    async def put_event(self, access_token: str, event_id: str, body: Json) -> None:
        raise NotImplementedError

    async def delete_event(self, access_token: str, event_id: str) -> None:
        raise NotImplementedError

    async def revoke(self, refresh_token: str) -> None:
        raise NotImplementedError

    async def list_events(
        self, access_token: str, time_min: datetime, time_max: datetime
    ) -> list[Json]:
        return self.appointments


async def test_booking_calendar_appointments(
    client: httpx2.AsyncClient,
    project: Json,
    session: AsyncSession,
    user: User,
    server: MCPServer,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    week = {"date_from": "2026-11-09", "date_to": "2026-11-15"}
    with pytest.raises(ToolFailedError, match="isn't connected"):
        await call(server, "list_appointments", **week)

    key = Fernet.generate_key().decode()
    monkeypatch.setattr(calendar, "token_key", lambda: key)
    calendar.use_api(
        CalendarStandIn(
            [
                {
                    "id": "daily_20261111T080000Z",
                    "recurringEventId": "daily",
                    "summary": "Daily",
                    "description": "Agenda: secret things",
                    "location": "Room 1",
                    "attendees": [
                        {"email": user.email, "self": True, "responseStatus": "accepted"},
                        {"email": "guest@example.com", "responseStatus": "accepted"},
                    ],
                    "start": {"dateTime": "2026-11-11T09:00:00+01:00"},
                    "end": {"dateTime": "2026-11-11T09:15:00+01:00"},
                }
            ]
        )
    )
    try:
        await calendar.connect(session, user, google_email=user.email, refresh_token="refresh")
        listed = await call(server, "list_appointments", **week)
        # Only what booking needs: no description, place or guests.
        assert listed == [
            {
                "id": "daily_20261111T080000Z",
                "title": "Daily",
                "date": "2026-11-11",
                "start": "09:00",
                "end": "09:15",
                "minutes": 15,
                "booked": False,
                "suggested_task": None,
            }
        ]
        booking = {"appointment_id": "daily_20261111T080000Z", "work_date": "2026-11-11"}
        with pytest.raises(ToolFailedError, match="Name the task"):
            await call(server, "book_appointment", **booking)
        with pytest.raises(ToolFailedError, match="No appointment"):
            await call(server, "book_appointment", **{**booking, "work_date": "2026-11-12"})

        task = await create_task(client, project, "Meetings")
        logged = await call(server, "book_appointment", **booking, task_key=task["key"])
        assert logged == {"task": task["key"], "date": "2026-11-11", "minutes": 15}
        entry = await session.scalar(select(TimeEntry).where(TimeEntry.task_id == task["id"]))
        assert entry is not None
        assert (entry.note, entry.via, entry.calendar_series_id) == ("Daily", "claude", "daily")
        assert entry.started_at is not None
        assert entry.started_at.astimezone(UTC).hour == 8

        [booked] = await call(server, "list_appointments", **week)
        assert (booked["booked"], booked["suggested_task"]) == (True, task["key"])
        with pytest.raises(ToolFailedError, match="booked already"):
            await call(server, "book_appointment", **booking)
    finally:
        calendar.use_api(None)


@pytest.mark.jour_fixe_tasks
async def test_booking_a_jour_fixe(
    client: httpx2.AsyncClient, user: User, server: MCPServer, session: AsyncSession
) -> None:
    customer = (await client.post("/api/customers", json={"name": "ACME"})).json()
    keys: dict[str, str] = {}
    for name in ("Website", "Shop", "Intern"):
        response = await client.post(
            "/api/projects", json={"customer_id": customer["id"], "name": name}
        )
        keys[name] = response.json()["key"]
    web, shop, intern = keys["Website"], keys["Shop"], keys["Intern"]
    # An open retainer's "Jour fixe" subtask takes the share before the project's own.
    retainer = await create_task(client, {"id": await project_id(client, shop)}, "Retainer")
    subtask = await create_task(
        client,
        {"id": retainer["project"]["id"]},
        "Jour fixe",
        parent_id=retainer["id"],
        jour_fixe=True,
    )

    booked = await call(
        server,
        "book_jour_fixe",
        total="1:00",
        shares={web.lower(): "15m", shop: "20m"},
        work_date="2026-11-13",
    )

    assert booked == {
        "date": "2026-11-13",
        "total_minutes": 60,
        "shares": [
            {"project": web, "task": f"{web}-1", "minutes": 15},
            {"project": shop, "task": subtask["key"], "minutes": 20},
            {"project": intern, "task": f"{intern}-1", "minutes": 25},
        ],
    }
    entries = list(await session.scalars(select(TimeEntry).where(TimeEntry.user_id == user.id)))
    assert {entry.via for entry in entries} == {"claude"}

    with pytest.raises(ToolFailedError, match="more than the whole"):
        await call(server, "book_jour_fixe", total="10m", shares={web: "15m"})
    with pytest.raises(ToolFailedError, match="NOPE has no jour fixe task"):
        await call(server, "book_jour_fixe", total="10m", shares={"NOPE": "5m"})


async def project_id(client: httpx2.AsyncClient, key: str) -> str:
    response = await client.get("/api/projects")
    return next(project["id"] for project in response.json() if project["key"] == key)
