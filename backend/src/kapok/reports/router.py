import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query

from kapok.db.session import SessionDep
from kapok.reports import service
from kapok.reports.schemas import (
    EstimateAccuracyReport,
    PausedCustomer,
    TaskTime,
    TimeReport,
)
from kapok.users.deps import CurrentUser
from kapok.users.models import UserRole

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/time")
async def get_time_report(
    session: SessionDep,
    user: CurrentUser,
    date_from: date,
    date_to: date,
    user_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    project_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    customer_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    category_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> TimeReport:
    """Hours and billable value in a date range (both days included); for admins also
    the internal costs."""
    return await service.time_report(
        session,
        service.EntryFilters(
            date_from=date_from,
            date_to=date_to,
            user_ids=user_id or (),
            project_ids=project_id or (),
            customer_ids=customer_id or (),
            category_ids=category_id or (),
        ),
        with_costs=user.role == UserRole.ADMIN,
    )


@router.get("/tasks")
async def get_task_time_report(
    session: SessionDep,
    user: CurrentUser,
    date_from: date,
    date_to: date,
    user_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    project_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    customer_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    category_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> list[TaskTime]:
    """The tasks worked on in a date range (both days included), most time first, with
    the same entries as the time report; for admins also the internal costs."""
    return await service.task_time_report(
        session,
        service.EntryFilters(
            date_from=date_from,
            date_to=date_to,
            user_ids=user_id or (),
            project_ids=project_id or (),
            customer_ids=customer_id or (),
            category_ids=category_id or (),
        ),
        with_costs=user.role == UserRole.ADMIN,
    )


@router.get("/estimate-accuracy")
async def get_estimate_accuracy_report(
    session: SessionDep,
    _user: CurrentUser,
    date_from: date,
    date_to: date,
    user_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    project_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    customer_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> EstimateAccuracyReport:
    """Logged time against the estimate of tasks done in a date range (both days
    included), per person (the tasks they're assigned to, also for the person filter)
    and project."""
    return await service.estimate_accuracy_report(
        session,
        date_from=date_from,
        date_to=date_to,
        user_ids=user_id or (),
        project_ids=project_id or (),
        customer_ids=customer_id or (),
    )


@router.get("/paused")
async def get_paused_report(
    session: SessionDep,
    _user: CurrentUser,
    project_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    customer_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> list[PausedCustomer]:
    """What's paused, per customer: tasks (not archived) in active projects."""
    return await service.paused_report(
        session, project_ids=project_id or (), customer_ids=customer_id or ()
    )
