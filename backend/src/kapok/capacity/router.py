import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query, status

from kapok.capacity import service
from kapok.capacity.schemas import (
    AbsenceCreate,
    AbsenceRead,
    AbsenceUpdate,
    CapacityRead,
    Holiday,
    TeamMemberCapacity,
    WorkScheduleCreate,
    WorkScheduleRead,
    WorkScheduleUpdate,
)
from kapok.dates import local_today
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users.deps import CurrentUser

router = APIRouter(tags=["capacity"])


@router.get("/work-schedules")
async def list_work_schedules(
    session: SessionDep, user: CurrentUser, user_id: uuid.UUID | None = None
) -> list[WorkScheduleRead]:
    """Someone's weekly hours versions (default: yours), newest first."""
    schedules = await service.list_work_schedules(session, user_id or user.id)
    return [WorkScheduleRead.model_validate(schedule) for schedule in schedules]


@router.get("/work-schedules/team")
async def list_team_work_schedules(
    session: SessionDep, _user: CurrentUser
) -> list[WorkScheduleRead]:
    """Every active person's weekly hours versions, newest first (one request)."""
    schedules = await service.list_team_work_schedules(session)
    return [WorkScheduleRead.model_validate(schedule) for schedule in schedules]


@router.post(
    "/work-schedules",
    status_code=status.HTTP_201_CREATED,
    responses=error_responses(403, 409, 422),
)
async def create_work_schedule(
    data: WorkScheduleCreate, session: SessionDep, user: CurrentUser
) -> WorkScheduleRead:
    return WorkScheduleRead.model_validate(await service.create_work_schedule(session, data, user))


@router.patch("/work-schedules/{schedule_id}", responses=error_responses(403, 404, 409, 422))
async def update_work_schedule(
    schedule_id: uuid.UUID, data: WorkScheduleUpdate, session: SessionDep, user: CurrentUser
) -> WorkScheduleRead:
    schedule = await service.update_work_schedule(session, schedule_id, data, user)
    return WorkScheduleRead.model_validate(schedule)


@router.get("/absences")
async def list_absences(
    session: SessionDep,
    _user: CurrentUser,
    date_from: date,
    date_to: date,
    user_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> list[AbsenceRead]:
    """Everyone's absences that touch the range (both days included)."""
    absences = await service.list_absences(
        session, date_from=date_from, date_to=date_to, user_ids=user_id or ()
    )
    return [AbsenceRead.model_validate(absence) for absence in absences]


@router.post(
    "/absences", status_code=status.HTTP_201_CREATED, responses=error_responses(403, 409, 422)
)
async def create_absence(
    data: AbsenceCreate, session: SessionDep, user: CurrentUser
) -> AbsenceRead:
    return AbsenceRead.model_validate(await service.create_absence(session, data, user))


@router.patch("/absences/{absence_id}", responses=error_responses(403, 404, 409, 422))
async def update_absence(
    absence_id: uuid.UUID, data: AbsenceUpdate, session: SessionDep, user: CurrentUser
) -> AbsenceRead:
    return AbsenceRead.model_validate(await service.update_absence(session, absence_id, data, user))


@router.get("/holidays", responses=error_responses(422))
async def list_holidays(_user: CurrentUser, date_from: date, date_to: date) -> list[Holiday]:
    """Public holidays in the company's state (at most a year at a time)."""
    service.check_range(date_from, date_to)
    return service.list_holidays(date_from, date_to)


@router.get("/capacity/team", responses=error_responses(422))
async def get_team_capacity(
    session: SessionDep, _user: CurrentUser, date_from: date, date_to: date
) -> list[TeamMemberCapacity]:
    """Every active person's capacity per day (at most a year) and their overtime balance,
    which counts the days up to today."""
    service.check_range(date_from, date_to)
    return await service.get_team_capacity(session, date_from, date_to, local_today())


@router.get("/capacity", responses=error_responses(422))
async def get_capacity(
    session: SessionDep,
    user: CurrentUser,
    date_from: date,
    date_to: date,
    user_id: uuid.UUID | None = None,
) -> CapacityRead:
    """Someone's capacity per day (default: yours, at most a year) and their overtime
    balance, which counts the days up to today."""
    service.check_range(date_from, date_to)
    return await service.get_capacity(
        session, user_id or user.id, date_from, date_to, local_today()
    )
