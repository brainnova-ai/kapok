"""Budgets: what they cover, and where the current pace takes them. The pace is the time
that counts toward the budget logged in the RATE_DAYS calendar days before today, per day
(holidays and vacation in that window lower it; capacities aren't considered)."""

from dataclasses import dataclass
from datetime import date, timedelta
from enum import StrEnum

from kapok.dates import month_bounds


class BudgetPeriod(StrEnum):
    """What `budget_minutes` covers: the whole project, or each calendar month (a
    retainer; unused hours expire)."""

    TOTAL = "total"
    MONTHLY = "monthly"


RATE_DAYS = 28
# A run-out date further away than this isn't worth naming (nor would it fit in a date).
_HORIZON_DAYS = 10 * 365


@dataclass(frozen=True)
class BudgetForecast:
    # The day the budget is likely used up.
    runs_out_on: date | None = None
    # For a monthly budget: the month's likely usage by its last day.
    forecast_minutes: int | None = None


def rate_window_start(today: date, created: date) -> date:
    """The first day the pace counts: RATE_DAYS before today, or a younger project's
    creation day. The window ends yesterday: today is only half logged."""
    return max(today - timedelta(days=RATE_DAYS), created)


def budget_forecast(
    budget_minutes: int | None,
    period: BudgetPeriod,
    used: int,
    recent: int,
    today: date,
    created: date,
) -> BudgetForecast:
    """Where the current pace takes a budget. `used` is what counts against it now (all
    time, or this month's), today included; `recent` is the time logged in the pace's
    window (rate_window_start up to yesterday). From tomorrow on, every day adds the pace.

    A total budget gets the day its rest runs out, none once it's used up. A monthly one
    gets the month's likely usage by its last day, and the day it runs out if that comes
    before (a later day doesn't matter: the next month starts afresh). Nothing without a
    budget or without time in the window (that includes a project created today).
    """
    days = (today - rate_window_start(today, created)).days
    if budget_minutes is None or days <= 0 or recent <= 0:
        return BudgetForecast()
    left = budget_minutes - used
    runs_out_on = None
    if left > 0:
        # Whole days until the rest is gone, tomorrow being the first: ceil(left / pace).
        days_to_run_out = -(-left * days // recent)
        if days_to_run_out <= _HORIZON_DAYS:
            runs_out_on = today + timedelta(days=days_to_run_out)
    if period == BudgetPeriod.TOTAL:
        return BudgetForecast(runs_out_on=runs_out_on)

    _, next_month = month_bounds(today)
    days_left = (next_month - today).days - 1  # tomorrow up to the month's last day
    forecast = used + round(recent * days_left / days)
    # If the forecast goes over, the run-out day is in this month (by the same pace).
    return BudgetForecast(
        runs_out_on=runs_out_on if forecast > budget_minutes else None,
        forecast_minutes=forecast,
    )
