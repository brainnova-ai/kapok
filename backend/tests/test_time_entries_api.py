import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.config import get_settings
from kapok.dates import local_date, month_bounds
from kapok.time_entries import service
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User, UserRole

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    customer = await client.post(
        "/api/customers", json={"name": "ACME", "default_hourly_rate_cents": 10000}
    )
    response = await client.post(
        "/api/projects",
        json={"customer_id": customer.json()["id"], "name": "Website"},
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


async def log(client: httpx2.AsyncClient, task: Json, **extra: object) -> Json:
    body = {"task_id": task["id"], "work_date": "2026-09-21", "duration_minutes": 90, **extra}
    response = await client.post("/api/time-entries", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def test_manual_entry_copies_billable_and_rate(
    client: httpx2.AsyncClient, task: Json, project: Json, user: User
) -> None:
    entry = await log(client, task, note="Kickoff")

    assert entry["task"] == {"id": task["id"], "key": "WEB-1", "title": "T", "parent": None}
    assert entry["project"] == {
        "id": project["id"],
        "key": "WEB",
        "name": "Website",
        "color": "teal",
        "is_template": False,
    }
    assert entry["customer"]["name"] == "ACME"
    assert entry["user"]["id"] == str(user.id)
    assert (entry["work_date"], entry["duration_minutes"], entry["note"]) == (
        "2026-09-21",
        90,
        "Kickoff",
    )
    assert (entry["billable"], entry["hourly_rate_cents"]) == (True, 10000)
    assert (entry["running"], entry["started_at"]) == (False, None)


async def test_subtask_entries_name_the_parent(
    client: httpx2.AsyncClient, task: Json, project: Json
) -> None:
    response = await client.post(
        "/api/tasks",
        json={"project_id": project["id"], "title": "Sub", "parent_id": task["id"]},
    )
    subtask = response.json()
    entry = await log(client, subtask)

    assert entry["task"]["parent"] == {"id": task["id"], "key": "WEB-1", "title": "T"}
    listed = (await client.get("/api/time-entries")).json()
    assert listed[0]["task"]["parent"]["key"] == "WEB-1"


async def test_a_tasks_time_with_its_subtasks(
    client: httpx2.AsyncClient, task: Json, project: Json
) -> None:
    subtask = await client.post(
        "/api/tasks",
        json={"project_id": project["id"], "title": "Sub", "parent_id": task["id"]},
    )
    other = await client.post("/api/tasks", json={"project_id": project["id"], "title": "O"})
    own = await log(client, task, work_date="2026-09-20")
    sub = await log(client, subtask.json(), work_date="2026-09-21")
    await log(client, other.json())

    async def ids(**params: Any) -> list[str]:
        response = await client.get("/api/time-entries", params=params)
        assert response.status_code == 200, response.text
        return [entry["id"] for entry in response.json()]

    assert await ids(task_id=task["id"]) == [own["id"]]
    assert await ids(task_id=task["id"], with_subtasks=True) == [sub["id"], own["id"]]
    assert await ids(task_id=subtask.json()["id"], with_subtasks=True) == [sub["id"]]


async def test_later_rate_changes_keep_saved_entries(
    client: httpx2.AsyncClient, task: Json, project: Json
) -> None:
    entry = await log(client, task)

    await client.patch(
        f"/api/projects/{project['id']}",
        json={"hourly_rate_cents": 5000, "billable_default": False},
    )
    newer = await log(client, task)

    old = (await client.get(f"/api/time-entries/{entry['id']}")).json()
    assert (old["billable"], old["hourly_rate_cents"]) == (True, 10000)
    assert (newer["billable"], newer["hourly_rate_cents"]) == (False, 5000)


async def test_billable_can_be_set_per_entry(client: httpx2.AsyncClient, task: Json) -> None:
    entry = await log(client, task, billable=False)
    assert entry["billable"] is False

    response = await client.patch(f"/api/time-entries/{entry['id']}", json={"billable": True})
    assert response.json()["billable"] is True


def clock(value: str | None) -> str | None:
    """An entry's start or end as local day and time."""
    if value is None:
        return None
    local = datetime.fromisoformat(value).astimezone(ZoneInfo(get_settings().time_zone))
    return f"{local:%Y-%m-%d %H:%M}"


async def test_start_and_end_follow_the_entry(client: httpx2.AsyncClient, task: Json) -> None:
    entry = await log(client, task, start_time="09:15")
    assert (clock(entry["started_at"]), clock(entry["ended_at"])) == (
        "2026-09-21 09:15",
        "2026-09-21 10:45",
    )

    # Another day or duration keeps the start's clock time; the end follows.
    response = await client.patch(
        f"/api/time-entries/{entry['id']}",
        json={"work_date": "2026-09-22", "duration_minutes": 120},
    )
    assert (clock(response.json()["started_at"]), clock(response.json()["ended_at"])) == (
        "2026-09-22 09:15",
        "2026-09-22 11:15",
    )
    response = await client.patch(f"/api/time-entries/{entry['id']}", json={"start_time": "14:00"})
    assert (clock(response.json()["started_at"]), clock(response.json()["ended_at"])) == (
        "2026-09-22 14:00",
        "2026-09-22 16:00",
    )

    # An entry without a start gets none from other changes.
    plain = await log(client, task)
    response = await client.patch(f"/api/time-entries/{plain['id']}", json={"duration_minutes": 30})
    assert (response.json()["started_at"], response.json()["ended_at"]) == (None, None)


async def test_moving_an_entry_takes_the_new_tasks_billing(
    client: httpx2.AsyncClient, task: Json, project: Json
) -> None:
    other = await client.post(
        "/api/tasks", json={"project_id": project["id"], "title": "Internal", "billable": False}
    )
    entry = await log(client, task)

    response = await client.patch(
        f"/api/time-entries/{entry['id']}", json={"task_id": other.json()["id"]}
    )

    assert response.json()["task"]["key"] == "WEB-2"
    assert response.json()["billable"] is False


async def test_timer_start_and_stop(client: httpx2.AsyncClient, task: Json) -> None:
    assert (await client.get("/api/time-entries/timer")).json() is None

    started = await client.post("/api/time-entries/timer", json={"task_id": task["id"]})
    assert started.status_code == 201
    running = started.json()
    assert running["running"] is True
    assert running["duration_minutes"] is None
    assert running["started_at"] is not None
    assert (await client.get("/api/time-entries/timer")).json() == running

    stopped = (await client.post("/api/time-entries/timer/stop")).json()
    assert stopped["id"] == running["id"]
    assert stopped["running"] is False
    assert stopped["duration_minutes"] == 1  # ran for less than a minute
    assert (await client.get("/api/time-entries/timer")).json() is None


async def test_starting_a_second_timer_stops_the_first(
    client: httpx2.AsyncClient, task: Json
) -> None:
    first = (await client.post("/api/time-entries/timer", json={"task_id": task["id"]})).json()
    second = (await client.post("/api/time-entries/timer", json={"task_id": task["id"]})).json()

    first_now = (await client.get(f"/api/time-entries/{first['id']}")).json()
    assert first_now["running"] is False
    assert (await client.get("/api/time-entries/timer")).json()["id"] == second["id"]


async def test_stop_without_a_running_timer(client: httpx2.AsyncClient) -> None:
    response = await client.post("/api/time-entries/timer/stop")

    assert response.status_code == 409
    assert response.json() == {"detail": {"code": "time_entry_no_running_timer"}}


async def test_running_entry_only_takes_task_and_note(
    client: httpx2.AsyncClient, task: Json
) -> None:
    running = (await client.post("/api/time-entries/timer", json={"task_id": task["id"]})).json()

    noted = await client.patch(f"/api/time-entries/{running['id']}", json={"note": "Call"})
    rejected = await client.patch(
        f"/api/time-entries/{running['id']}", json={"duration_minutes": 30}
    )

    assert noted.json()["note"] == "Call"
    assert rejected.status_code == 409
    assert rejected.json() == {"detail": {"code": "time_entry_running"}}


def test_stop_rounds_to_the_nearest_minute() -> None:
    started = datetime(2026, 9, 21, 9, 0, tzinfo=UTC)
    entry = TimeEntry(started_at=started)

    service._stop(entry, started + timedelta(minutes=44, seconds=31))  # pyright: ignore[reportPrivateUsage]

    assert entry.duration_minutes == 45
    assert entry.ended_at == started + timedelta(minutes=44, seconds=31)


def test_timer_entries_count_for_the_local_day() -> None:
    late_evening_in_berlin = datetime(2026, 9, 21, 22, 30, tzinfo=UTC)

    assert local_date(late_evening_in_berlin) == date(2026, 9, 22)


def test_month_bounds() -> None:
    assert month_bounds(date(2026, 12, 31)) == (date(2026, 12, 1), date(2027, 1, 1))
    assert month_bounds(date(2026, 2, 1)) == (date(2026, 2, 1), date(2026, 3, 1))


async def test_archived_entries_disappear_and_come_back(
    client: httpx2.AsyncClient, task: Json
) -> None:
    entry = await log(client, task)

    await client.patch(f"/api/time-entries/{entry['id']}", json={"archived": True})
    assert (await client.get("/api/time-entries")).json() == []

    await client.patch(f"/api/time-entries/{entry['id']}", json={"archived": False})
    assert [e["id"] for e in (await client.get("/api/time-entries")).json()] == [entry["id"]]


async def test_members_edit_only_their_own_entries(
    client: httpx2.AsyncClient, task: Json, user: User, anna: User, session: AsyncSession
) -> None:
    annas = await log(client, task, user_id=str(anna.id))
    mine = await log(client, task)
    user.role = UserRole.MEMBER
    await session.commit()

    own = await client.patch(f"/api/time-entries/{mine['id']}", json={"note": "ok"})
    foreign = await client.patch(f"/api/time-entries/{annas['id']}", json={"note": "no"})
    for_anna = await client.post(
        "/api/time-entries",
        json={
            "task_id": task["id"],
            "work_date": "2026-09-21",
            "duration_minutes": 5,
            "user_id": str(anna.id),
        },
    )

    assert own.status_code == 200
    for response in [foreign, for_anna]:
        assert response.status_code == 403
        assert response.json() == {"detail": {"code": "time_entry_forbidden"}}


async def test_admins_log_time_for_others(
    client: httpx2.AsyncClient, task: Json, anna: User
) -> None:
    entry = await log(client, task, user_id=str(anna.id))

    assert entry["user"]["name"] == "Anna"


async def test_list_filters(
    client: httpx2.AsyncClient, task: Json, project: Json, user: User, anna: User
) -> None:
    other_customer = await client.post("/api/customers", json={"name": "Globex"})
    other_project = await client.post(
        "/api/projects",
        json={"customer_id": other_customer.json()["id"], "name": "App"},
    )
    other_task = await client.post(
        "/api/tasks", json={"project_id": other_project.json()["id"], "title": "O"}
    )
    a = await log(client, task, work_date="2026-09-20")
    b = await log(client, task, work_date="2026-09-22", user_id=str(anna.id))
    c = await log(client, other_task.json(), work_date="2026-09-21")

    async def ids(**params: Any) -> list[str]:
        response = await client.get("/api/time-entries", params=params)
        assert response.status_code == 200, response.text
        return [entry["id"] for entry in response.json()]

    assert await ids() == [b["id"], c["id"], a["id"]]  # newest day first
    assert await ids(user_id=str(anna.id)) == [b["id"]]
    assert await ids(task_id=task["id"]) == [b["id"], a["id"]]
    assert await ids(project_id=other_project.json()["id"]) == [c["id"]]
    assert await ids(customer_id=project["customer"]["id"]) == [b["id"], a["id"]]
    assert await ids(date_from="2026-09-21", date_to="2026-09-21") == [c["id"]]


async def test_validation_errors(
    client: httpx2.AsyncClient, task: Json, session: AsyncSession
) -> None:
    unknown_task = await client.post(
        "/api/time-entries",
        json={"task_id": str(uuid.uuid7()), "work_date": "2026-09-21", "duration_minutes": 5},
    )
    too_long = await client.post(
        "/api/time-entries",
        json={"task_id": task["id"], "work_date": "2026-09-21", "duration_minutes": 24 * 60 + 1},
    )
    gone = User(email="gone@example.com", name="Gone", active=False)
    session.add(gone)
    await session.commit()
    inactive_user = await client.post(
        "/api/time-entries",
        json={
            "task_id": task["id"],
            "work_date": "2026-09-21",
            "duration_minutes": 5,
            "user_id": str(gone.id),
        },
    )

    assert unknown_task.json() == {"detail": {"code": "time_entry_task_invalid"}}
    assert too_long.status_code == 422
    assert inactive_user.json() == {"detail": {"code": "time_entry_user_invalid"}}


async def test_unknown_entry_returns_404(client: httpx2.AsyncClient) -> None:
    missing = uuid.uuid7()

    for response in [
        await client.get(f"/api/time-entries/{missing}"),
        await client.patch(f"/api/time-entries/{missing}", json={"note": "x"}),
    ]:
        assert response.status_code == 404
        assert response.json() == {"detail": {"code": "time_entry_not_found"}}


async def test_time_starts_a_task_and_its_parent(
    client: httpx2.AsyncClient, project: Json, task: Json
) -> None:
    async def status_of(task_id: str) -> str:
        return (await client.get(f"/api/tasks/{task_id}")).json()["status"]

    subtask = await client.post(
        "/api/tasks", json={"project_id": project["id"], "parent_id": task["id"], "title": "S"}
    )
    other = await client.post("/api/tasks", json={"project_id": project["id"], "title": "O"})
    entry = await client.post(
        "/api/time-entries",
        json={"task_id": subtask.json()["id"], "work_date": "2026-11-13", "duration_minutes": 30},
    )
    assert entry.status_code == 201, entry.text
    assert await status_of(subtask.json()["id"]) == "in_progress"
    assert await status_of(task["id"]) == "in_progress"
    # Its history says so, like a change by hand.
    history = (await client.get(f"/api/tasks/{task['id']}/activity")).json()
    assert any(event["kind"] == "status" for event in history)

    # A timer starts one too; a finished task stays finished.
    await client.post("/api/time-entries/timer", json={"task_id": other.json()["id"]})
    assert await status_of(other.json()["id"]) == "in_progress"
    await client.post("/api/time-entries/timer/stop")
    await client.patch(f"/api/tasks/{other.json()['id']}", json={"status": "done"})
    await client.post(
        "/api/time-entries",
        json={"task_id": other.json()["id"], "work_date": "2026-11-13", "duration_minutes": 5},
    )
    assert await status_of(other.json()["id"]) == "done"

    # Moved onto a task, the time starts that one.
    moved_to = await client.post("/api/tasks", json={"project_id": project["id"], "title": "M"})
    await client.patch(
        f"/api/time-entries/{entry.json()['id']}", json={"task_id": moved_to.json()["id"]}
    )
    assert await status_of(moved_to.json()["id"]) == "in_progress"


async def test_time_resumes_a_paused_task(
    client: httpx2.AsyncClient, project: Json, task: Json
) -> None:
    subtask = await client.post(
        "/api/tasks", json={"project_id": project["id"], "parent_id": task["id"], "title": "S"}
    )

    async def status_of(task_id: str) -> str:
        return (await client.get(f"/api/tasks/{task_id}")).json()["status"]

    for paused in (task["id"], subtask.json()["id"]):
        await client.patch(f"/api/tasks/{paused}", json={"status": "paused"})
    await client.post(
        "/api/time-entries",
        json={"task_id": subtask.json()["id"], "work_date": "2026-11-13", "duration_minutes": 30},
    )
    assert await status_of(subtask.json()["id"]) == "in_progress"
    # Its history says so; the parent (only its time includes this) stays paused.
    history = (await client.get(f"/api/tasks/{subtask.json()['id']}/activity")).json()
    assert (history[-1]["kind"], history[-1]["new_value"]) == ("status", "in_progress")
    assert await status_of(task["id"]) == "paused"
