import uuid
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, Query

from kapok.dates import local_today
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users.deps import CurrentUser
from kapok.workload import service
from kapok.workload.schemas import (
    DayPlan,
    Workload,
    WorkloadConflicts,
    WorkloadForecast,
    WorkloadPreview,
)

router = APIRouter(prefix="/workload", tags=["workload"])


@router.get("", responses=error_responses(422))
async def get_workload(
    session: SessionDep,
    _user: CurrentUser,
    date_from: date,
    weeks: Annotated[int, Query(ge=1)] = 8,
) -> Workload:
    """The plan for `weeks` weeks (at most 26) from the week of `date_from` (its Monday):
    the open tasks' remaining work spread over everyone's capacity, from today on."""
    return await service.get_workload(
        session, date_from=date_from, weeks=weeks, today=local_today()
    )


def now() -> datetime:
    return datetime.now(UTC)


@router.get("/days", responses=error_responses(422))
async def get_day_plan(
    session: SessionDep,
    _user: CurrentUser,
    date_from: date,
    date_to: date,
    user_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> DayPlan:
    """Which tasks each person (or these, by `user_id`) works on which of these days (at
    most 42): their capacity without calendar appointments filled from today on, earliest
    due date first; and their open tasks without an estimate or a due date."""
    return await service.get_day_plan(
        session,
        date_from=date_from,
        date_to=date_to,
        user_ids=None if user_id is None else set(user_id),
        today=local_today(),
        now=now(),
    )


@router.get("/forecast")
async def get_workload_forecast(session: SessionDep, _user: CurrentUser) -> WorkloadForecast:
    """Which open tasks won't be done by their due date and when each project's open work
    would be: everyone's capacity filled from today on, earliest due date first."""
    return await service.get_workload_forecast(session, today=local_today())


# Unset fields are left out, so each suggestion's patch holds only what it changes (a
# field sent as null to PATCH /api/tasks would clear it).
@router.get("/conflicts", responses=error_responses(422), response_model_exclude_unset=True)
async def get_workload_conflicts(
    session: SessionDep,
    _user: CurrentUser,
    date_from: date,
    weeks: Annotated[int, Query(ge=1)] = 8,
) -> WorkloadConflicts:
    """The same plan's conflicts (over-planned person-weeks, unassigned work the team has
    no room for, budgets the plan goes over), with suggestions to apply through PATCH
    /api/tasks; and the work without a due date, with due dates that fit."""
    return await service.get_conflicts(
        session, date_from=date_from, weeks=weeks, today=local_today()
    )


@router.post("/preview", responses=error_responses(422))
async def preview_workload(
    data: WorkloadPreview, session: SessionDep, _user: CurrentUser
) -> Workload:
    """The plan as it would be with these bulk edits (the bodies of PATCH /api/tasks)
    made; nothing is saved."""
    return await service.preview_workload(session, data, today=local_today())
