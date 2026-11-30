from datetime import timedelta
from typing import Any

import httpx2
import pytest

from kapok.dates import local_today, month_bounds

pytestmark = pytest.mark.anyio

Json = dict[str, Any]

TODAY = local_today()
THIS_MONTH, _ = month_bounds(TODAY)
LAST_MONTH, _ = month_bounds(THIS_MONTH - timedelta(days=1))


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
async def project(client: httpx2.AsyncClient) -> Json:
    """100 €/h, a 10 h budget; time this month and last month, billable or not."""
    customer = await post(client, "/api/customers", name="ACME", default_hourly_rate_cents=10000)
    project = await post(
        client, "/api/projects", customer_id=customer["id"], name="Retainer", budget_minutes=600
    )
    billable = await post(client, "/api/tasks", project_id=project["id"], title="Build")
    internal = await post(
        client, "/api/tasks", project_id=project["id"], title="Sync", billable=False
    )
    archived = await post(client, "/api/tasks", project_id=project["id"], title="Old")

    async def log(task: Json, day: object, minutes: int) -> None:
        await post(
            client,
            "/api/time-entries",
            task_id=task["id"],
            work_date=str(day),
            duration_minutes=minutes,
        )

    await log(billable, TODAY, 90)
    await log(internal, TODAY, 30)
    await log(billable, LAST_MONTH, 120)
    await log(archived, LAST_MONTH, 45)
    await client.patch(f"/api/tasks/{archived['id']}", json={"archived": True})
    return project


async def get(client: httpx2.AsyncClient, project: Json) -> Json:
    response = await client.get(f"/api/projects/{project['id']}")
    assert response.status_code == 200, response.text
    return response.json()


async def test_total_budget_counts_all_time(client: httpx2.AsyncClient, project: Json) -> None:
    body = await get(client, project)
    assert (body["budget_period"], body["budget_month"]) == ("total", None)
    # Billable or not, also on archived tasks.
    assert body["budget_used_minutes"] == 90 + 30 + 120 + 45
    # The value counts billable time only: 255 min at 100 €/h.
    assert body["budget_used_value_cents"] == 42500


async def test_monthly_budget_counts_this_month(client: httpx2.AsyncClient, project: Json) -> None:
    response = await client.patch(
        f"/api/projects/{project['id']}", json={"budget_period": "monthly"}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["budget_period"], body["budget_month"]) == ("monthly", str(THIS_MONTH))
    assert body["budget_used_minutes"] == 90 + 30
    assert body["budget_used_value_cents"] == 15000

    # null can't clear the period.
    await client.patch(f"/api/projects/{project['id']}", json={"budget_period": None})
    assert (await get(client, project))["budget_period"] == "monthly"


async def test_report_uses_the_month_of_its_end_date(
    client: httpx2.AsyncClient, project: Json
) -> None:
    await client.patch(f"/api/projects/{project['id']}", json={"budget_period": "monthly"})
    last_month_end = THIS_MONTH - timedelta(days=1)
    response = await client.get(
        "/api/reports/time",
        params={"date_from": str(LAST_MONTH), "date_to": str(last_month_end)},
    )
    assert response.status_code == 200, response.text
    [row] = response.json()["by_project"]
    assert (row["budget_period"], row["budget_month"]) == ("monthly", str(LAST_MONTH))
    assert row["budget_used_minutes"] == 120 + 45
    # The estimate column still compares against all time ever logged.
    assert row["logged_minutes"] == 90 + 30 + 120 + 45

    await client.patch(f"/api/projects/{project['id']}", json={"budget_period": "total"})
    response = await client.get(
        "/api/reports/time",
        params={"date_from": str(LAST_MONTH), "date_to": str(last_month_end)},
    )
    [row] = response.json()["by_project"]
    assert (row["budget_month"], row["budget_used_minutes"]) == (None, 90 + 30 + 120 + 45)


async def test_report_never_uses_a_month_still_to_come(
    client: httpx2.AsyncClient, project: Json
) -> None:
    await client.patch(f"/api/projects/{project['id']}", json={"budget_period": "monthly"})
    next_year = TODAY.replace(year=TODAY.year + 1, month=1, day=31)
    response = await client.get(
        "/api/reports/time", params={"date_from": str(LAST_MONTH), "date_to": str(next_year)}
    )
    assert response.status_code == 200, response.text
    [row] = response.json()["by_project"]
    assert (row["budget_month"], row["budget_used_minutes"]) == (str(THIS_MONTH), 90 + 30)
