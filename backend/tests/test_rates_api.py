"""Applying a customer's or project's current rate to time already logged."""

import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import date
from typing import Any

import httpx2
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.billing.models import BilledPeriod
from kapok.dates import local_today
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User, UserRole

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
type ActAs = Callable[[User], AbstractContextManager[None]]

SEPTEMBER = date(2026, 9, 15)
OCTOBER = date(2026, 10, 15)


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def log(client: httpx2.AsyncClient, task: Json, day: date, minutes: int) -> Json:
    return await post(
        client,
        "/api/time-entries",
        task_id=task["id"],
        work_date=day.isoformat(),
        duration_minutes=minutes,
    )


async def rates(session: AsyncSession) -> list[tuple[date, int, int | None]]:
    rows = await session.execute(
        select(TimeEntry.work_date, TimeEntry.duration_minutes, TimeEntry.hourly_rate_cents)
        .execution_options(populate_existing=True)
        .order_by(TimeEntry.work_date, TimeEntry.duration_minutes)
    )
    return [(day, minutes or 0, rate) for day, minutes, rate in rows]


async def apply(client: httpx2.AsyncClient, url: str, scope: str, *, dry_run: bool = False):
    return await client.post(url, json={"scope": scope, "dry_run": dry_run})


async def test_a_customers_new_rate_for_time_already_logged(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    customer = await post(client, "/api/customers", name="Acme")
    own = await post(
        client, "/api/projects", customer_id=customer["id"], name="Own", hourly_rate_cents=9000
    )
    website = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    work = await post(client, "/api/tasks", project_id=website["id"], title="Work")
    other = await post(client, "/api/tasks", project_id=own["id"], title="Other")
    # Logged without a rate, in September (invoiced later) and October.
    await log(client, work, SEPTEMBER, 60)
    await log(client, work, OCTOBER, 30)
    await log(client, other, OCTOBER, 45)
    response = await client.patch(
        f"/api/customers/{customer['id']}", json={"default_hourly_rate_cents": 10_000}
    )
    assert response.status_code == 200, response.text
    await log(client, work, OCTOBER, 15)  # logged with the new rate
    session.add(
        BilledPeriod(
            customer_id=uuid.UUID(customer["id"]),
            month=SEPTEMBER.replace(day=1),
            invoiced_on=local_today(),
            created_by_id=user.id,
        )
    )
    await session.commit()
    url = f"/api/customers/{customer['id']}/apply-rate"

    # Asking first changes nothing.
    response = await apply(client, url, "unrated", dry_run=True)
    assert response.json() == {"entries": 1, "minutes": 30, "locked_entries": 1}
    assert (OCTOBER, 30, None) in await rates(session)

    response = await apply(client, url, "unrated")
    assert response.json() == {"entries": 1, "minutes": 30, "locked_entries": 1}
    # The invoiced month and the project with its own rate stay as they are.
    assert await rates(session) == [
        (SEPTEMBER, 60, None),
        (OCTOBER, 15, 10_000),
        (OCTOBER, 30, 10_000),
        (OCTOBER, 45, 9000),
    ]

    # A rate changed again: "open" takes all time whose rate differs.
    await client.patch(
        f"/api/customers/{customer['id']}", json={"default_hourly_rate_cents": 12_000}
    )
    assert (await apply(client, url, "unrated")).json()["entries"] == 0
    assert (await apply(client, url, "open")).json() == {
        "entries": 2,
        "minutes": 45,
        "locked_entries": 1,
    }
    assert [rate for _, _, rate in await rates(session)] == [None, 12_000, 12_000, 9000]


async def test_a_projects_rate_for_its_time(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    customer = await post(client, "/api/customers", name="Acme", default_hourly_rate_cents=10_000)
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    work = await post(client, "/api/tasks", project_id=project["id"], title="Work")
    await log(client, work, OCTOBER, 60)
    await client.patch(f"/api/projects/{project['id']}", json={"hourly_rate_cents": 15_000})

    response = await apply(client, f"/api/projects/{project['id']}/apply-rate", "open")
    assert response.json() == {"entries": 1, "minutes": 60, "locked_entries": 0}
    assert await rates(session) == [(OCTOBER, 60, 15_000)]


async def test_only_admins_and_only_with_a_rate(
    client: httpx2.AsyncClient, session: AsyncSession, act_as: ActAs
) -> None:
    customer = await post(client, "/api/customers", name="Acme")
    url = f"/api/customers/{customer['id']}/apply-rate"
    response = await apply(client, url, "unrated")
    assert (response.status_code, response.json()["detail"]["code"]) == (422, "rate_missing")

    member = User(email="anna@example.com", name="Anna", role=UserRole.MEMBER)
    session.add(member)
    await session.commit()
    with act_as(member):
        response = await apply(client, url, "unrated")
    assert (response.status_code, response.json()["detail"]["code"]) == (403, "admin_required")
