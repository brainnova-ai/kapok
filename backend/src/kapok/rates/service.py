"""A customer's or project's current hourly rate for time already logged.

Each time entry keeps the rate it was logged with, so changing a rate changes only what
comes after. Here an admin applies the current rate to the past too: to entries without a
rate (e.g. imported before the customer had one), or to all whose rate differs. Entries in
an invoiced (locked) month stay as they are and are counted; the billing guard checks
again on the write (billing/guard.py)."""

import uuid

from fastapi import status
from sqlalchemy import ColumnElement, false, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.billing.service import locked_months, month_of
from kapok.customers import service as customers
from kapok.errors import api_error
from kapok.projects import service as projects
from kapok.projects.models import Project
from kapok.rates.schemas import RateApplied, RateApply, RateScope
from kapok.tasks.models import Task
from kapok.time_entries.models import TimeEntry

RATE_MISSING = "rate_missing"


async def apply_customer_rate(
    session: AsyncSession, customer_id: uuid.UUID, data: RateApply
) -> RateApplied:
    """The customer's rate, for the time of its projects without a rate of their own."""
    customer = await customers.get_customer(session, customer_id)
    return await _apply(
        session,
        customer.default_hourly_rate_cents,
        [Project.customer_id == customer.id, Project.hourly_rate_cents.is_(None)],
        data,
    )


async def apply_project_rate(
    session: AsyncSession, project_id: uuid.UUID, data: RateApply
) -> RateApplied:
    """The project's rate (its own, else its customer's), for its time."""
    project = await projects.get_project(session, project_id)
    return await _apply(
        session, project.effective_hourly_rate_cents, [Project.id == project.id], data
    )


async def _apply(
    session: AsyncSession,
    rate: int | None,
    projects_where: list[ColumnElement[bool]],
    data: RateApply,
) -> RateApplied:
    if rate is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, RATE_MISSING)
    differs = (
        TimeEntry.hourly_rate_cents.is_(None)
        if data.scope == RateScope.UNRATED
        else TimeEntry.hourly_rate_cents.is_distinct_from(rate)
    )
    rows = (
        await session.execute(
            select(TimeEntry, Project.customer_id)
            .join(Task, Task.id == TimeEntry.task_id)
            .join(Project, Project.id == Task.project_id)
            .where(
                *projects_where,
                Project.is_template.is_(false()),
                TimeEntry.archived_at.is_(None),
                differs,
            )
        )
    ).all()
    locked = await locked_months(
        session, [(customer_id, entry.work_date) for entry, customer_id in rows if customer_id]
    )
    changing: list[TimeEntry] = [
        entry
        for entry, customer_id in rows
        if (customer_id, month_of(entry.work_date)) not in locked
    ]
    result = RateApplied(
        entries=len(changing),
        minutes=sum(entry.duration_minutes or 0 for entry in changing),
        locked_entries=len(rows) - len(changing),
    )
    if not data.dry_run and changing:
        for entry in changing:
            entry.hourly_rate_cents = rate
        await session.commit()
    return result
