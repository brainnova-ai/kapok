import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx2
import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.projects import service
from kapok.projects.budget import BudgetForecast, BudgetPeriod, budget_forecast
from kapok.projects.models import Project

pytestmark = pytest.mark.anyio

Json = dict[str, Any]
TOTAL, MONTHLY = BudgetPeriod.TOTAL, BudgetPeriod.MONTHLY
TODAY = date(2026, 10, 15)  # 16 days left in October after today
LONG_AGO = date(2026, 1, 1)
# 100 minutes a day over the 28 days before today.
PACE_100 = 28 * 100


def forecast(
    budget: int | None,
    period: BudgetPeriod,
    used: int,
    recent: int,
    today: date = TODAY,
    created: date = LONG_AGO,
) -> BudgetForecast:
    return budget_forecast(budget, period, used, recent, today, created)


def test_total_budget_lasts_until_the_rest_is_used_at_the_pace() -> None:
    # 2:00 h a day, 56:00 h left: 28 days from tomorrow on.
    assert forecast(6000, TOTAL, used=2640, recent=28 * 120) == BudgetForecast(
        runs_out_on=date(2026, 11, 12)
    )
    # A minute more than 28 days' worth lasts into the 29th day.
    assert forecast(6001, TOTAL, used=2640, recent=28 * 120).runs_out_on == date(2026, 11, 13)
    # Less than a day's worth: tomorrow (today's time is already in `used`).
    assert forecast(6000, TOTAL, used=5990, recent=PACE_100).runs_out_on == date(2026, 10, 16)


def test_no_forecast_without_a_budget_or_recent_time() -> None:
    assert forecast(None, TOTAL, used=600, recent=PACE_100) == BudgetForecast()
    assert forecast(6000, TOTAL, used=600, recent=0) == BudgetForecast()
    assert forecast(2400, MONTHLY, used=600, recent=0) == BudgetForecast()


def test_a_used_up_total_budget_gets_no_date() -> None:
    assert forecast(6000, TOTAL, used=6000, recent=PACE_100) == BudgetForecast()
    assert forecast(6000, TOTAL, used=6500, recent=PACE_100) == BudgetForecast()


def test_a_date_years_away_is_left_out() -> None:
    # A minute in four weeks against a million hours: no date (nor an overflow).
    assert forecast(60_000_000, TOTAL, used=0, recent=1) == BudgetForecast()


def test_monthly_budget_forecasts_the_month_end() -> None:
    # 26:24 h used, 96 min a day for the 16 days left: 52:00 h of 40:00 h, used up on the
    # 9th day from tomorrow (8,5 days' worth left).
    assert forecast(2400, MONTHLY, used=1584, recent=28 * 96) == BudgetForecast(
        runs_out_on=date(2026, 10, 24), forecast_minutes=3120
    )


def test_monthly_budget_within_reach_gets_no_date() -> None:
    # At this pace the 40:00 h would last until 3 November, but the month ends before.
    assert forecast(2400, MONTHLY, used=600, recent=28 * 96) == BudgetForecast(
        forecast_minutes=600 + 16 * 96
    )


def test_monthly_budget_already_over_keeps_its_forecast() -> None:
    assert forecast(2400, MONTHLY, used=2500, recent=PACE_100) == BudgetForecast(
        forecast_minutes=2500 + 16 * 100
    )


def test_monthly_budget_at_the_end_of_the_month() -> None:
    # The last day: nothing left to add, the forecast is what's used.
    last_day = date(2026, 10, 31)
    assert forecast(2400, MONTHLY, used=2000, recent=PACE_100, today=last_day) == (
        BudgetForecast(forecast_minutes=2000)
    )
    assert forecast(2400, MONTHLY, used=2000, recent=PACE_100, today=date(2026, 12, 31)) == (
        BudgetForecast(forecast_minutes=2000)
    )
    # The day before: one more day, and that's when it runs out.
    assert forecast(2400, MONTHLY, used=2350, recent=PACE_100, today=date(2026, 10, 30)) == (
        BudgetForecast(runs_out_on=last_day, forecast_minutes=2450)
    )
    # February in a leap year has 29 days.
    assert forecast(2400, MONTHLY, used=0, recent=PACE_100, today=date(2028, 2, 27)) == (
        BudgetForecast(forecast_minutes=200)
    )


def test_young_project_counts_the_days_since_it_was_created() -> None:
    # Created 10 days ago, 10:00 h since: 1:00 h a day, 90:00 h left.
    young = forecast(6000, TOTAL, used=600, recent=600, created=TODAY - timedelta(days=10))
    assert young.runs_out_on == TODAY + timedelta(days=90)
    # The same time over a full window would be a slower pace.
    assert forecast(6000, TOTAL, used=600, recent=600).runs_out_on == TODAY + timedelta(days=252)
    # Created yesterday: one day counts. Created today: no pace yet.
    assert forecast(6000, TOTAL, used=60, recent=60, created=TODAY - timedelta(days=1)) == (
        BudgetForecast(runs_out_on=TODAY + timedelta(days=99))
    )
    assert forecast(6000, TOTAL, used=60, recent=60, created=TODAY) == BudgetForecast()


async def post(client: httpx2.AsyncClient, url: str, **body: object) -> Json:
    response = await client.post(url, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_a_project_forecasts_from_the_day_its_time_was_counted_for() -> None:
    # Not the day it's read on: a request around midnight would otherwise mix two days.
    project = Project(
        budget_minutes=6000,
        budget_period=TOTAL,
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
        budget_used_minutes=3600,
        budget_recent_minutes=2800,
        budget_counted_on=TODAY - timedelta(days=1),
    )
    assert (project.budget_runs_out_on, project.budget_forecast_minutes) == (
        date(2026, 11, 7),
        None,
    )
    # Read without the project queries' budget expressions: nothing to forecast from.
    project.budget_counted_on = None
    assert project.budget_runs_out_on is None


@pytest.fixture
def pinned_today(monkeypatch: pytest.MonkeyPatch) -> None:
    """The project queries take TODAY as today (and the forecast the day they counted)."""
    monkeypatch.setattr(service, "local_today", lambda: TODAY)


async def set_created_at(session: AsyncSession, project: Json, moment: datetime) -> None:
    project_id = uuid.UUID(project["id"])
    await session.execute(update(Project).where(Project.id == project_id).values(created_at=moment))


@pytest.fixture
async def project(client: httpx2.AsyncClient, session: AsyncSession, pinned_today: None) -> Json:
    """A 100 h budget, created long ago; 100 min a day over the last 28 days, billable or
    not, on an archived task too, plus time today and before the window."""
    customer = await post(client, "/api/customers", name="ACME")
    project = await post(
        client, "/api/projects", customer_id=customer["id"], name="Retainer", budget_minutes=6000
    )
    await set_created_at(session, project, datetime(2026, 1, 1, tzinfo=UTC))
    build = await post(client, "/api/tasks", project_id=project["id"], title="Build")
    sync = await post(client, "/api/tasks", project_id=project["id"], title="Sync", billable=False)
    old = await post(client, "/api/tasks", project_id=project["id"], title="Old")

    async def log(task: Json, day: date, minutes: int) -> None:
        await post(
            client,
            "/api/time-entries",
            task_id=task["id"],
            work_date=str(day),
            duration_minutes=minutes,
        )

    await log(build, TODAY, 300)  # today: used, but not in the pace
    await log(build, date(2026, 10, 14), 1200)
    await log(old, date(2026, 10, 1), 1000)
    await log(sync, date(2026, 9, 30), 400)
    await log(sync, date(2026, 9, 17), 200)  # the window's first day
    await log(build, date(2026, 9, 16), 500)  # before the window
    await client.patch(f"/api/tasks/{old['id']}", json={"archived": True})
    return project


async def get(client: httpx2.AsyncClient, project: Json) -> Json:
    response = await client.get(f"/api/projects/{project['id']}")
    assert response.status_code == 200, response.text
    return response.json()


def forecast_of(body: Json) -> tuple[str | None, int | None]:
    return body["budget_runs_out_on"], body["budget_forecast_minutes"]


async def test_api_forecasts_a_total_budget(client: httpx2.AsyncClient, project: Json) -> None:
    body = await get(client, project)
    assert body["budget_used_minutes"] == 3600
    # 2800 min in the window, 100 a day: the 2400 min left last 24 days from tomorrow on.
    assert forecast_of(body) == ("2026-11-08", None)
    # The list is loaded the same way.
    [listed] = (await client.get("/api/projects")).json()
    assert forecast_of(listed) == ("2026-11-08", None)


async def test_api_forecasts_a_monthly_budget(client: httpx2.AsyncClient, project: Json) -> None:
    response = await client.patch(
        f"/api/projects/{project['id']}", json={"budget_period": "monthly", "budget_minutes": 3000}
    )
    body = response.json()
    # 2500 min in October, plus 100 a day for the 16 days left; the 500 min left last 5 days.
    assert (body["budget_used_minutes"], forecast_of(body)) == (2500, ("2026-10-20", 4100))


async def test_api_counts_a_young_project_since_its_creation_day(
    client: httpx2.AsyncClient, session: AsyncSession, project: Json
) -> None:
    await client.patch(
        f"/api/projects/{project['id']}", json={"budget_period": "monthly", "budget_minutes": 3000}
    )
    # 1 October, 00:30 in Berlin: the window is 1 to 14 October, and the 400 min logged on
    # 30 September don't count toward the pace.
    await set_created_at(session, project, datetime(2026, 9, 30, 22, 30, tzinfo=UTC))
    # 2200 min in 14 days: 2514 more by the month end; the 500 min left last 3,2 days.
    assert forecast_of(await get(client, project)) == ("2026-10-19", 2500 + 2514)


async def test_api_has_no_forecast_for_an_archived_project(
    client: httpx2.AsyncClient, project: Json
) -> None:
    response = await client.patch(f"/api/projects/{project['id']}", json={"archived": True})
    assert forecast_of(response.json()) == (None, None)
