from datetime import date
from typing import Any

import httpx2
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]

TODAY = date(2026, 10, 14)  # a Wednesday in KW 42


@pytest.fixture(autouse=True)
def set_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("kapok.workload.router.local_today", lambda: TODAY)


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def task(client: httpx2.AsyncClient, project: Json, title: str, **fields: object) -> Json:
    return await post(client, "/api/tasks", project_id=project["id"], title=title, **fields)


async def test_forecast_fills_the_capacity_in_due_date_order(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    for person in (user, anna):
        await post(
            client,
            "/api/work-schedules",
            user_id=str(person.id),
            valid_from="2026-01-05",
            weekday_minutes=[480, 480, 480, 480, 480, 0, 0],
        )
    customer = await post(client, "/api/customers", name="ACME")
    web = await post(client, "/api/projects", customer_id=customer["id"], name="Website")
    intranet = await post(client, "/api/projects", customer_id=customer["id"], name="Intranet")
    me, her = [str(user.id)], [str(anna.id)]

    # Mine, earliest due date first: the overdue one, then Konzept (Wednesday and
    # Thursday), then Umsetzung (Thursday, Friday and an hour on Monday: too late).
    await task(client, web, "Alt", estimate_minutes=60, assignee_ids=me, due_date="2026-10-01")
    await task(
        client, web, "Umsetzung", estimate_minutes=600, assignee_ids=me, due_date="2026-10-16"
    )
    await task(client, web, "Konzept", estimate_minutes=840, assignee_ids=me, due_date="2026-10-15")
    # Anna's undated task comes after the dated work nobody has: Friday.
    await task(client, web, "Texte", estimate_minutes=300, assignee_ids=her)
    # Nobody's: Anna has Wednesday and Thursday.
    await task(client, intranet, "Suche", estimate_minutes=960, due_date="2026-10-23")
    # Not forecast: done, or without an estimate.
    await task(
        client,
        intranet,
        "Erledigt",
        estimate_minutes=6000,
        assignee_ids=me,
        due_date="2026-10-15",
        status="done",
    )
    await task(client, intranet, "Ohne Schätzung", assignee_ids=me, due_date="2026-10-15")

    response = await client.get("/api/workload/forecast")
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["today"], body["until"]) == ("2026-10-14", "2027-10-14")
    assert [
        (item["task"]["key"], item["task"]["title"], item["due_date"], item["finishes_on"])
        for item in body["at_risk"]
    ] == [("WEB-2", "Umsetzung", "2026-10-16", "2026-10-19")]
    assert {item["project_id"]: item["finishes_on"] for item in body["projects"]} == {
        web["id"]: "2026-10-19",
        intranet["id"]: "2026-10-15",
    }
