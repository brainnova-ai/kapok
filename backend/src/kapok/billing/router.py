import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query, status

from kapok.billing import service
from kapok.billing.schemas import BilledPeriodCreate, BilledPeriodRead, BilledPeriodUpdate
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/billed-periods", tags=["billing"])


@router.get("")
async def list_billed_periods(
    session: SessionDep,
    _user: CurrentUser,
    customer_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> list[BilledPeriodRead]:
    """Locked (invoiced) months that touch the range; repeat `customer_id` for several."""
    periods = await service.list_periods(
        session, customer_ids=customer_id or (), date_from=date_from, date_to=date_to
    )
    return [BilledPeriodRead.model_validate(period) for period in periods]


@router.get("/for-task")
async def find_billed_period_for_task(
    session: SessionDep, _user: CurrentUser, task_id: uuid.UUID, work_date: date
) -> BilledPeriodRead | None:
    """The lock on the task's customer's month of `work_date`, or null when it's open."""
    period = await service.find_for_task(session, task_id, work_date)
    return None if period is None else BilledPeriodRead.model_validate(period)


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(403, 404, 409, 422))
async def create_billed_period(
    data: BilledPeriodCreate, session: SessionDep, user: CurrentUser
) -> BilledPeriodRead:
    """Locks a customer's month: its time entries can't change any more. Admins only.
    Only a month that is over (422 `billing_month_not_over`) and in which none of the
    customer's timers still runs (409 `billing_timer_running`)."""
    return BilledPeriodRead.model_validate(await service.create_period(session, data, user))


@router.patch("/{period_id}", responses=error_responses(403, 404, 409, 422))
async def update_billed_period(
    period_id: uuid.UUID, data: BilledPeriodUpdate, session: SessionDep, user: CurrentUser
) -> BilledPeriodRead:
    """`archived: true` unlocks the month, `archived: false` locks it again (with the same
    checks as a new lock). Admins only."""
    period = await service.update_period(session, period_id, data, user)
    return BilledPeriodRead.model_validate(period)
