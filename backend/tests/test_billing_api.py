import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.billing import service
from kapok.billing.models import BilledPeriod
from kapok.dates import local_today, month_bounds
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
# The `act_as` fixture (conftest.py).
type ActAs = Callable[[User], AbstractContextManager[None]]


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def setup_task(client: httpx2.AsyncClient, customer_name: str) -> Json:
    customer = await post(client, "/api/customers", name=customer_name)
    project = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    return await post(client, "/api/tasks", project_id=project["id"], title="Work")


async def customer_of(client: httpx2.AsyncClient, task: Json) -> str:
    project = (await client.get(f"/api/projects/{task['project']['id']}")).json()
    return project["customer"]["id"]


async def lock(client: httpx2.AsyncClient, task: Json, month: str) -> Json:
    return await post(
        client,
        "/api/billed-periods",
        customer_id=await customer_of(client, task),
        month=month,
        invoiced_on="2026-10-03",
        note="RE-2026-042",
    )


async def lock_directly(
    session: AsyncSession, customer_id: str, day: date, user: User, **extra: object
) -> BilledPeriod:
    """A lock straight in the database, past the API's checks: like one made before months
    had to be over, or (archived) an earlier one of the month."""
    period = BilledPeriod(
        customer_id=uuid.UUID(customer_id),
        month=service.month_of(day),
        invoiced_on=local_today(),
        created_by_id=user.id,
        **extra,
    )
    session.add(period)
    await session.commit()
    return period


def error(response: httpx2.Response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]["code"]


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")  # a member
    session.add(anna)
    await session.commit()
    return anna


async def test_a_locked_month_blocks_every_change(client: httpx2.AsyncClient) -> None:
    acme = await setup_task(client, "ACME")
    other = await setup_task(client, "Other")
    september = await post(
        client, "/api/time-entries", task_id=acme["id"], work_date="2026-09-15", duration_minutes=60
    )
    october = await post(
        client, "/api/time-entries", task_id=acme["id"], work_date="2026-10-01", duration_minutes=30
    )

    period = await lock(client, acme, "2026-09-20")  # any day of the month
    assert (period["month"], period["note"]) == ("2026-09-01", "RE-2026-042")

    # The forms ask before saving.
    async def lock_for(day: str) -> Json | None:
        params = {"task_id": acme["id"], "work_date": day}
        return (await client.get("/api/billed-periods/for-task", params=params)).json()

    assert (await lock_for("2026-09-30"))["id"] == period["id"]  # type: ignore[index]
    assert await lock_for("2026-10-01") is None

    entries = (await client.get("/api/time-entries")).json()
    assert {e["work_date"]: e["locked"] for e in entries} == {
        "2026-09-15": True,
        "2026-10-01": False,
    }

    url = f"/api/time-entries/{september['id']}"
    for response in (
        await client.post(
            "/api/time-entries",
            json={"task_id": acme["id"], "work_date": "2026-09-30", "duration_minutes": 15},
        ),
        await client.patch(url, json={"note": "changed"}),
        await client.patch(url, json={"work_date": "2026-10-02"}),  # out of the month
        await client.patch(url, json={"task_id": other["id"]}),  # to another customer
        await client.patch(url, json={"archived": True}),
        # Into the locked month, from an open one.
        await client.patch(f"/api/time-entries/{october['id']}", json={"work_date": "2026-09-10"}),
    ):
        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "time_entry_locked"

    # Another customer's September and ACME's October stay open.
    await post(
        client, "/api/time-entries", task_id=other["id"], work_date="2026-09-15", duration_minutes=5
    )
    response = await client.patch(f"/api/time-entries/{october['id']}", json={"note": "ok"})
    assert response.status_code == 200

    # Unlocked, it can change again.
    response = await client.patch(f"/api/billed-periods/{period['id']}", json={"archived": True})
    assert response.status_code == 200
    assert (await client.patch(url, json={"note": "fixed"})).status_code == 200
    listed = (await client.get("/api/billed-periods")).json()
    assert listed == []


async def test_a_timer_in_a_locked_month(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    # Only possible with a lock from before months had to be over to be locked.
    acme = await setup_task(client, "ACME")
    other = await setup_task(client, "Other")
    timer = await post(client, "/api/time-entries/timer", task_id=other["id"])
    assert (await client.get("/api/time-entries/timer")).json()["locked"] is False
    period = await lock_directly(session, await customer_of(client, other), local_today(), user)

    running = (await client.get("/api/time-entries/timer")).json()
    assert (running["id"], running["locked"]) == (timer["id"], True)

    # Stopping the running timer (directly, or by starting another) would change it.
    response = await client.post("/api/time-entries/timer/stop")
    assert error(response) == (409, "time_entry_locked")
    response = await client.post("/api/time-entries/timer", json={"task_id": acme["id"]})
    assert error(response) == (409, "time_entry_locked")
    assert (await client.get("/api/time-entries/timer")).json()["id"] == timer["id"]

    # Such a lock can still be lifted, but not put back on the unfinished month.
    url = f"/api/billed-periods/{period.id}"
    assert (await client.patch(url, json={"archived": True})).status_code == 200
    assert (await client.post("/api/time-entries/timer/stop")).status_code == 200
    response = await client.patch(url, json={"archived": False})
    assert error(response) == (422, "billing_month_not_over")

    # Nor can a timer start in a locked month.
    await lock_directly(session, await customer_of(client, other), local_today(), user)
    response = await client.post("/api/time-entries/timer", json={"task_id": other["id"]})
    assert error(response) == (409, "time_entry_locked")
    assert (await client.get("/api/time-entries/timer")).json() is None


async def test_only_admins_lock_and_a_month_locks_once(
    client: httpx2.AsyncClient, anna: User, act_as: ActAs
) -> None:
    acme = await setup_task(client, "ACME")
    period = await lock(client, acme, "2026-09-01")
    customer_id = await customer_of(client, acme)
    body = {"customer_id": customer_id, "month": "2026-09-30", "invoiced_on": "2026-10-04"}

    response = await client.post("/api/billed-periods", json=body)
    assert (response.status_code, response.json()["detail"]["code"]) == (
        409,
        "billing_month_locked",
    )
    with act_as(anna):
        for response in (
            await client.post("/api/billed-periods", json={**body, "month": "2026-08-01"}),
            await client.patch(f"/api/billed-periods/{period['id']}", json={"archived": True}),
        ):
            assert response.status_code == 403
            assert response.json()["detail"]["code"] == "billing_forbidden"
        # Everyone sees what's locked.
        listed = (
            await client.get("/api/billed-periods", params={"date_from": "2026-09-10"})
        ).json()
        assert [p["month"] for p in listed] == ["2026-09-01"]

    # Unlocked, the month can be locked again; the old lock can't come back on top.
    await client.patch(f"/api/billed-periods/{period['id']}", json={"archived": True})
    await post(client, "/api/billed-periods", **body)
    response = await client.patch(f"/api/billed-periods/{period['id']}", json={"archived": False})
    assert response.status_code == 409


async def test_only_months_that_are_over_can_be_locked(client: httpx2.AsyncClient) -> None:
    acme = await setup_task(client, "ACME")
    customer_id = await customer_of(client, acme)
    today = local_today()
    this_month, next_month = month_bounds(today)
    last_month = service.month_of(this_month - timedelta(days=1))

    for day in (this_month, today, next_month):
        body = {"customer_id": customer_id, "month": day.isoformat(), "invoiced_on": "2026-10-03"}
        response = await client.post("/api/billed-periods", json=body)
        assert error(response) == (422, "billing_month_not_over")
    period = await lock(client, acme, last_month.isoformat())
    assert period["month"] == last_month.isoformat()


async def test_a_running_timer_keeps_its_month_open(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    acme = await setup_task(client, "ACME")
    other = await setup_task(client, "Other")
    customer_id = await customer_of(client, acme)
    last_day = service.month_of(local_today()) - timedelta(days=1)
    # Started on the last evening of last month and still running.
    session.add(
        TimeEntry(
            task_id=uuid.UUID(acme["id"]),
            user_id=user.id,
            work_date=last_day,
            started_at=datetime.now(UTC) - timedelta(hours=3),
            billable=True,
        )
    )
    earlier = await lock_directly(
        session, customer_id, last_day, user, archived_at=datetime.now(UTC)
    )

    body = {"customer_id": customer_id, "month": last_day.isoformat(), "invoiced_on": "2026-10-03"}
    response = await client.post("/api/billed-periods", json=body)
    assert error(response) == (409, "billing_timer_running")
    url = f"/api/billed-periods/{earlier.id}"
    response = await client.patch(url, json={"archived": False})
    assert error(response) == (409, "billing_timer_running")
    await lock(client, other, last_day.isoformat())  # other customers' timers don't matter

    # Once it's stopped, the month can be locked.
    assert (await client.post("/api/time-entries/timer/stop")).status_code == 200
    relocked = await client.patch(url, json={"archived": False})
    assert (relocked.status_code, relocked.json()["archived_at"]) == (200, None)


async def test_moving_a_project_keeps_locked_months_as_they_are(
    client: httpx2.AsyncClient,
) -> None:
    acme = await setup_task(client, "ACME")
    beta = await post(client, "/api/customers", name="Beta")
    for day in ("2026-08-20", "2026-09-15"):
        await post(
            client, "/api/time-entries", task_id=acme["id"], work_date=day, duration_minutes=60
        )
    project_url = f"/api/projects/{acme['project']['id']}"
    move = {"customer_id": beta["id"]}

    # Out of ACME's locked September,
    september = await lock(client, acme, "2026-09-01")
    response = await client.patch(project_url, json=move)
    assert error(response) == (409, "project_month_locked")
    # or into Beta's.
    await client.patch(f"/api/billed-periods/{september['id']}", json={"archived": True})
    beta_september = await post(
        client,
        "/api/billed-periods",
        customer_id=beta["id"],
        month="2026-09-01",
        invoiced_on="2026-10-03",
    )
    response = await client.patch(project_url, json=move)
    assert error(response) == (409, "project_month_locked")

    # Locked months without time in this project don't matter.
    await client.patch(f"/api/billed-periods/{beta_september['id']}", json={"archived": True})
    await lock(client, acme, "2026-07-01")
    await post(
        client,
        "/api/billed-periods",
        customer_id=beta["id"],
        month="2026-06-01",
        invoiced_on="2026-10-03",
    )
    response = await client.patch(project_url, json=move)
    assert response.status_code == 200, response.text
    entries = (await client.get("/api/time-entries")).json()
    assert {entry["customer"]["name"] for entry in entries} == {"Beta"}


async def test_a_lock_made_at_the_same_moment_is_a_conflict(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    acme = await setup_task(client, "ACME")
    customer_id = await customer_of(client, acme)
    await lock(client, acme, "2026-09-01")

    # As if the other lock committed only after this request checked: the unique index
    # catches it.
    async def not_locked(*_args: object) -> bool:
        return False

    monkeypatch.setattr(service, "is_locked", not_locked)
    body = {"customer_id": customer_id, "month": "2026-09-15", "invoiced_on": "2026-10-03"}
    response = await client.post("/api/billed-periods", json=body)
    assert error(response) == (409, "billing_month_locked")
