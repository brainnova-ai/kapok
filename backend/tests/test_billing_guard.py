"""The locked months check also covers writes that don't go through the services."""

import uuid
from collections.abc import Awaitable, Callable
from datetime import date
from typing import Any

import httpx2
import pytest
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def refused(session: AsyncSession, change: Callable[[], Awaitable[None]]) -> object:
    """Makes the change in a savepoint and flushes it; returns why it was refused."""
    savepoint = await session.begin_nested()
    await change()
    with pytest.raises(HTTPException) as caught:
        await session.flush()
    await savepoint.rollback()
    assert caught.value.status_code == 409
    return caught.value.detail


async def test_orm_writes_are_checked_too(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    customer = await post(client, "/api/customers", name="ACME")
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    task = await post(client, "/api/tasks", project_id=project["id"], title="Work")
    beta = await post(client, "/api/customers", name="Beta")
    beta_project = await post(client, "/api/projects", customer_id=beta["id"], name="Shop")
    entries: dict[str, uuid.UUID] = {}
    for day in ("2026-08-20", "2026-09-15"):
        entry = await post(
            client, "/api/time-entries", task_id=task["id"], work_date=day, duration_minutes=60
        )
        entries[day] = uuid.UUID(entry["id"])
    await post(
        client,
        "/api/billed-periods",
        customer_id=customer["id"],
        month="2026-09-01",
        invoiced_on="2026-10-03",
    )
    task_id = uuid.UUID(task["id"])

    async def load[T: TimeEntry | Task | Project](model: type[T], id_: uuid.UUID) -> T:
        # Fresh from the database: a refused change was rolled back.
        return await session.get_one(model, id_, populate_existing=True)

    async def add() -> None:
        session.add(
            TimeEntry(
                task_id=task_id,
                user_id=user.id,
                work_date=date(2026, 9, 30),
                duration_minutes=15,
                billable=True,
            )
        )

    async def edit() -> None:
        (await load(TimeEntry, entries["2026-09-15"])).note = "changed"

    async def delete() -> None:
        await session.delete(await load(TimeEntry, entries["2026-09-15"]))

    async def move_out() -> None:
        (await load(TimeEntry, entries["2026-09-15"])).work_date = date(2026, 10, 1)

    async def move_in() -> None:
        (await load(TimeEntry, entries["2026-08-20"])).work_date = date(2026, 9, 1)

    async def move_task() -> None:
        (await load(Task, task_id)).project_id = uuid.UUID(beta_project["id"])

    for change in (add, edit, delete, move_out, move_in, move_task):
        assert await refused(session, change) == {"code": "time_entry_locked"}, change.__name__

    async def move_project() -> None:
        (await load(Project, uuid.UUID(project["id"]))).customer_id = uuid.UUID(beta["id"])

    assert await refused(session, move_project) == {"code": "project_month_locked"}

    # Outside the locked month, writes go through.
    (await load(TimeEntry, entries["2026-08-20"])).note = "fine"
    await session.flush()
