import uuid
from collections.abc import Collection, Iterable, Sequence
from datetime import UTC, date, datetime

from fastapi import status
from sqlalchemy import Select, select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.billing.models import BilledPeriod
from kapok.billing.schemas import BilledPeriodCreate, BilledPeriodUpdate
from kapok.customers import service as customers
from kapok.customers.models import Customer
from kapok.dates import local_today, month_bounds
from kapok.errors import api_error
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User, UserRole

FORBIDDEN = "billing_forbidden"
MONTH_LOCKED = "billing_month_locked"
MONTH_NOT_OVER = "billing_month_not_over"
NOT_FOUND = "billing_period_not_found"
TIMER_RUNNING = "billing_timer_running"
# Raised by billing/guard.py for writes that would change time in a locked month: time
# entries, and projects moving to another customer (with all their time).
ENTRY_LOCKED = "time_entry_locked"
PROJECT_MONTH_LOCKED = "project_month_locked"

# A customer and the first day of one of its months: what a lock covers.
type CustomerMonth = tuple[uuid.UUID, date]


def month_of(day: date) -> date:
    """The first day of the day's month: how locked months are stored."""
    return month_bounds(day)[0]


def _select_periods() -> Select[BilledPeriod]:
    return select(BilledPeriod).options(
        joinedload(BilledPeriod.customer), joinedload(BilledPeriod.created_by)
    )


async def list_periods(
    session: AsyncSession,
    *,
    customer_ids: Sequence[uuid.UUID] = (),
    date_from: date | None = None,
    date_to: date | None = None,
) -> list[BilledPeriod]:
    """Locked months (not the unlocked ones) that touch the range, newest first."""
    query = _select_periods().where(BilledPeriod.archived_at.is_(None))
    if customer_ids:
        query = query.where(BilledPeriod.customer_id.in_(customer_ids))
    if date_from is not None:
        query = query.where(BilledPeriod.month >= month_of(date_from))
    if date_to is not None:
        query = query.where(BilledPeriod.month <= date_to)
    return list(await session.scalars(query.order_by(BilledPeriod.month.desc())))


async def get_period(session: AsyncSession, period_id: uuid.UUID) -> BilledPeriod:
    period = await session.scalar(
        _select_periods()
        .where(BilledPeriod.id == period_id)
        .execution_options(populate_existing=True)
    )
    if period is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return period


def _check_admin(actor: User) -> None:
    if actor.role != UserRole.ADMIN:
        raise api_error(status.HTTP_403_FORBIDDEN, FORBIDDEN)


async def _lock_customer(session: AsyncSession, customer_id: uuid.UUID) -> None:
    """Holds the customer's row exclusively until the commit. Writes to its time hold it
    shared (billing/guard.py), so locking a month and writing time in it never overlap:
    whichever comes second waits, then sees what the first committed."""
    found = await session.scalar(
        select(Customer.id).where(Customer.id == customer_id).with_for_update(key_share=True)
    )
    if found is None:
        raise api_error(status.HTTP_404_NOT_FOUND, customers.NOT_FOUND)


async def _check_lockable(session: AsyncSession, customer_id: uuid.UUID, month: date) -> None:
    """A month can be locked once it's over (in the app's time zone, the day timers use),
    when it isn't locked yet and no timer of the customer still runs in it (that timer
    could then never be stopped)."""
    start, end = month_bounds(month)
    if end > local_today():
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, MONTH_NOT_OVER)
    if await is_locked(session, customer_id, month):
        raise api_error(status.HTTP_409_CONFLICT, MONTH_LOCKED)
    running = await session.scalar(
        select(TimeEntry.id)
        .join(Task, TimeEntry.task_id == Task.id)
        .join(Project, Task.project_id == Project.id)
        .where(
            Project.customer_id == customer_id,
            TimeEntry.duration_minutes.is_(None),
            TimeEntry.work_date >= start,
            TimeEntry.work_date < end,
        )
        .limit(1)
    )
    if running is not None:
        raise api_error(status.HTTP_409_CONFLICT, TIMER_RUNNING)


async def _commit_or_locked(session: AsyncSession) -> None:
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        # Locked by someone else at the same moment. (The customer row lock normally makes
        # the second request wait and fail the check instead.)
        if "uq_billed_periods_customer_id_month" in str(error.orig):
            raise api_error(status.HTTP_409_CONFLICT, MONTH_LOCKED) from error
        raise


async def create_period(
    session: AsyncSession, data: BilledPeriodCreate, actor: User
) -> BilledPeriod:
    _check_admin(actor)
    month = month_of(data.month)
    await _lock_customer(session, data.customer_id)  # 404 if it doesn't exist
    await _check_lockable(session, data.customer_id, month)
    period = BilledPeriod(
        customer_id=data.customer_id,
        month=month,
        invoiced_on=data.invoiced_on,
        note=data.note,
        created_by_id=actor.id,
    )
    session.add(period)
    await _commit_or_locked(session)
    return await get_period(session, period.id)


async def update_period(
    session: AsyncSession, period_id: uuid.UUID, data: BilledPeriodUpdate, actor: User
) -> BilledPeriod:
    _check_admin(actor)
    period = await get_period(session, period_id)
    if data.archived is False and period.archived_at is not None:
        # Locking it again is locking the month anew. (Unlocking always works, also for a
        # month that was locked before it was over.)
        await _lock_customer(session, period.customer_id)
        await _check_lockable(session, period.customer_id, period.month)
    if data.archived is not None:
        period.archived_at = (period.archived_at or datetime.now(UTC)) if data.archived else None
    if data.invoiced_on is not None:
        period.invoiced_on = data.invoiced_on
    if data.note is not None:
        period.note = data.note
    await _commit_or_locked(session)
    return await get_period(session, period.id)


async def find_for_task(
    session: AsyncSession, task_id: uuid.UUID, day: date
) -> BilledPeriod | None:
    """The lock on the task's customer's month of `day`, if any (for hints before saving)."""
    customer_id = (
        select(Project.customer_id)
        .join(Task, Task.project_id == Project.id)
        .where(Task.id == task_id)
        .scalar_subquery()
    )
    return await session.scalar(
        _select_periods().where(
            BilledPeriod.customer_id == customer_id,
            BilledPeriod.month == month_of(day),
            BilledPeriod.archived_at.is_(None),
        )
    )


async def is_locked(session: AsyncSession, customer_id: uuid.UUID, day: date) -> bool:
    found = await session.scalar(
        select(BilledPeriod.id).where(
            BilledPeriod.customer_id == customer_id,
            BilledPeriod.month == month_of(day),
            BilledPeriod.archived_at.is_(None),
        )
    )
    return found is not None


def locked_months_query(months: Collection[CustomerMonth]) -> Select[uuid.UUID, date]:
    """Which of the (customer, month) pairs are locked."""
    return select(BilledPeriod.customer_id, BilledPeriod.month).where(
        BilledPeriod.archived_at.is_(None),
        tuple_(BilledPeriod.customer_id, BilledPeriod.month).in_(months),
    )


async def locked_months(
    session: AsyncSession, pairs: Iterable[tuple[uuid.UUID, date]]
) -> set[CustomerMonth]:
    """Which of the (customer, day) pairs fall into a locked month, as (customer, month)."""
    wanted = {(customer_id, month_of(day)) for customer_id, day in pairs}
    if not wanted:
        return set()
    rows = await session.execute(locked_months_query(wanted))
    return {(customer_id, month) for customer_id, month in rows}
