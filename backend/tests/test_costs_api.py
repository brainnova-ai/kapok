from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import date
from typing import Any

import httpx2
import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.costs import service
from kapok.costs.schemas import CostRateCreate
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
# The `act_as` fixture (conftest.py).
type ActAs = Callable[[User], AbstractContextManager[None]]


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")  # a member
    session.add(anna)
    await session.commit()
    return anna


async def report(client: httpx2.AsyncClient) -> Json:
    params = {"date_from": "2026-09-01", "date_to": "2026-09-30"}
    response = await client.get("/api/reports/time", params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def test_costs_and_margins_in_the_report(
    client: httpx2.AsyncClient, user: User, anna: User, act_as: ActAs
) -> None:
    customer = await post(client, "/api/customers", name="ACME", default_hourly_rate_cents=10000)
    billed = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    internal = await post(
        client, "/api/projects", customer_id=customer["id"], name="Intern", billable_default=False
    )
    task = await post(client, "/api/tasks", project_id=billed["id"], title="Build")
    chores = await post(client, "/api/tasks", project_id=internal["id"], title="Chores")

    # Me: 50 €/h until 14 Sep, 60 €/h from the 15th; an archived version doesn't count.
    await post(
        client,
        "/api/cost-rates",
        user_id=str(user.id),
        valid_from="2026-01-01",
        hourly_cost_cents=5000,
    )
    await post(
        client,
        "/api/cost-rates",
        user_id=str(user.id),
        valid_from="2026-09-15",
        hourly_cost_cents=6000,
    )
    gone = await post(
        client,
        "/api/cost-rates",
        user_id=str(user.id),
        valid_from="2026-09-20",
        hourly_cost_cents=99900,
    )
    await client.patch(f"/api/cost-rates/{gone['id']}", json={"archived": True})

    def entry(task: Json, day: str, minutes: int, **extra: object) -> dict[str, object]:
        return {"task_id": task["id"], "work_date": day, "duration_minutes": minutes, **extra}

    for body in (
        entry(task, "2026-09-10", 120),  # 2 h x 50 = 100 €, billed 200 €
        entry(task, "2026-09-21", 60),  # 1 h x 60 = 60 €, billed 100 €
        entry(chores, "2026-09-22", 30),  # not billable, still 30 € cost
        entry(task, "2026-09-23", 90, user_id=str(anna.id)),  # Anna has no rate yet
    ):
        response = await client.post("/api/time-entries", json=body)
        assert response.status_code == 201, response.text

    body = await report(client)
    totals = body["totals"]
    assert totals["billable_value_cents"] == 45000
    assert (totals["cost_cents"], totals["uncosted_minutes"]) == (19000, 90)
    by_project = {row["project"]["name"]: row for row in body["by_project"]}
    assert (by_project["Website"]["cost_cents"], by_project["Intern"]["cost_cents"]) == (
        16000,
        3000,
    )
    assert body["by_customer"][0]["cost_cents"] == 19000

    # Members see neither the rates nor any cost figure.
    with act_as(anna):
        response = await client.get("/api/cost-rates")
        assert (response.status_code, response.json()["detail"]["code"]) == (
            403,
            "admin_required",
        )
        body = await report(client)
        assert body["totals"]["cost_cents"] is None
        assert body["by_project"][0]["cost_cents"] is None
        assert body["by_customer"][0]["uncosted_minutes"] is None


async def test_rate_versions(client: httpx2.AsyncClient, user: User, anna: User) -> None:
    first = await post(
        client,
        "/api/cost-rates",
        user_id=str(anna.id),
        valid_from="2026-01-01",
        hourly_cost_cents=4000,
    )
    response = await client.post(
        "/api/cost-rates",
        json={"user_id": str(anna.id), "valid_from": "2026-01-01", "hourly_cost_cents": 1},
    )
    assert (response.status_code, response.json()["detail"]["code"]) == (
        409,
        "cost_rate_date_taken",
    )
    await post(
        client,
        "/api/cost-rates",
        user_id=str(anna.id),
        valid_from="2026-06-01",
        hourly_cost_cents=4500,
    )
    await post(
        client,
        "/api/cost-rates",
        user_id=str(user.id),
        valid_from="2026-03-01",
        hourly_cost_cents=7000,
    )

    rates = (await client.get("/api/cost-rates", params={"user_id": str(anna.id)})).json()
    assert [r["valid_from"] for r in rates] == ["2026-06-01", "2026-01-01"]
    assert len((await client.get("/api/cost-rates")).json()) == 3

    response = await client.patch(
        f"/api/cost-rates/{first['id']}", json={"hourly_cost_cents": 4200}
    )
    assert response.json()["hourly_cost_cents"] == 4200


async def test_members_get_none_of_the_routes(
    client: httpx2.AsyncClient, anna: User, act_as: ActAs
) -> None:
    rate = await post(
        client,
        "/api/cost-rates",
        user_id=str(anna.id),
        valid_from="2026-01-01",
        hourly_cost_cents=4000,
    )
    new = {"user_id": str(anna.id), "valid_from": "2026-02-01", "hourly_cost_cents": 1}

    with act_as(anna):
        responses = [
            await client.get("/api/cost-rates"),
            await client.post("/api/cost-rates", json=new),
            await client.patch(f"/api/cost-rates/{rate['id']}", json={"hourly_cost_cents": 1}),
        ]

    assert [(r.status_code, r.json()["detail"]["code"]) for r in responses] == [
        (403, "admin_required")
    ] * 3
    rates = (await client.get("/api/cost-rates")).json()
    assert [r["hourly_cost_cents"] for r in rates] == [4000]


async def test_archived_versions_change_only_when_restored(
    client: httpx2.AsyncClient, anna: User
) -> None:
    body = {"user_id": str(anna.id), "valid_from": "2026-01-01", "hourly_cost_cents": 4000}
    url = f"/api/cost-rates/{(await post(client, '/api/cost-rates', **body))['id']}"
    await client.patch(url, json={"archived": True})

    for change in ({"hourly_cost_cents": 4200}, {"hourly_cost_cents": 4200, "archived": True}):
        response = await client.patch(url, json=change)
        assert (response.status_code, response.json()["detail"]["code"]) == (
            409,
            "cost_rate_archived",
        )

    response = await client.patch(url, json={"hourly_cost_cents": 4200, "archived": False})
    assert response.status_code == 200, response.text
    assert (response.json()["hourly_cost_cents"], response.json()["archived_at"]) == (4200, None)

    # Restoring needs its date to be free again.
    await client.patch(url, json={"archived": True})
    await post(client, "/api/cost-rates", **body)
    response = await client.patch(url, json={"archived": False})
    assert (response.status_code, response.json()["detail"]["code"]) == (
        409,
        "cost_rate_date_taken",
    )


async def test_a_race_for_the_same_date_is_caught_by_the_index(
    client: httpx2.AsyncClient, anna: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    body = {"user_id": str(anna.id), "valid_from": "2026-01-01", "hourly_cost_cents": 4000}
    await post(client, "/api/cost-rates", **body)

    async def looks_free(*_args: object) -> None:
        """As if the other request committed right after this one checked."""

    monkeypatch.setattr(service, "_check_date_free", looks_free)
    response = await client.post("/api/cost-rates", json=body)

    assert (response.status_code, response.json()["detail"]["code"]) == (
        409,
        "cost_rate_date_taken",
    )


async def test_other_integrity_errors_are_not_a_taken_date(
    session: AsyncSession, anna: User
) -> None:
    # The API rejects negative costs itself; the check constraint is the last line.
    data = CostRateCreate.model_construct(
        user_id=anna.id, valid_from=date(2026, 1, 1), hourly_cost_cents=-1
    )

    with pytest.raises(IntegrityError, match="ck_cost_rates_cost_not_negative"):
        await service.create_rate(session, data)
