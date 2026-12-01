import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query, status

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.time_entries import service
from kapok.time_entries.schemas import (
    JourFixeBooking,
    TimeEntryCreate,
    TimeEntryRead,
    TimeEntryUpdate,
    TimerStart,
)
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/time-entries", tags=["time-entries"])


@router.get("")
async def list_time_entries(
    session: SessionDep,
    _user: CurrentUser,
    user_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    task_id: uuid.UUID | None = None,
    with_subtasks: bool = False,
    project_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    customer_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    date_from: date | None = None,
    date_to: date | None = None,
    include_running: bool = True,
) -> list[TimeEntryRead]:
    """Newest first. Repeat `user_id`, `project_id` or `customer_id` to match any of several.
    `with_subtasks` adds the time on `task_id`'s subtasks."""
    entries = await service.list_entries(
        session,
        user_ids=user_id or (),
        task_id=task_id,
        with_subtasks=with_subtasks,
        project_ids=project_id or (),
        customer_ids=customer_id or (),
        date_from=date_from,
        date_to=date_to,
        include_running=include_running,
    )
    return [TimeEntryRead.model_validate(entry) for entry in entries]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(403, 409, 422))
async def create_time_entry(
    data: TimeEntryCreate, session: SessionDep, user: CurrentUser
) -> TimeEntryRead:
    return TimeEntryRead.model_validate(await service.create_entry(session, data, user))


@router.get("/timer")
async def get_running_timer(session: SessionDep, user: CurrentUser) -> TimeEntryRead | None:
    """The current user's running timer, or null."""
    running = await service.get_running(session, user)
    return None if running is None else TimeEntryRead.model_validate(running)


@router.post("/jour-fixe", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 422))
async def book_jour_fixe(
    data: JourFixeBooking, session: SessionDep, user: CurrentUser
) -> list[TimeEntryRead]:
    """Splits a jour fixe across projects as your own entries (see JourFixeBooking)."""
    entries = await service.book_jour_fixe(session, data, user)
    return [TimeEntryRead.model_validate(entry) for entry in entries]


@router.post("/timer", status_code=status.HTTP_201_CREATED, responses=error_responses(409, 422))
async def start_timer(data: TimerStart, session: SessionDep, user: CurrentUser) -> TimeEntryRead:
    """Starts a timer on a task; stops the one already running, if any."""
    return TimeEntryRead.model_validate(await service.start_timer(session, data, user))


@router.post("/timer/stop", responses=error_responses(409))
async def stop_timer(session: SessionDep, user: CurrentUser) -> TimeEntryRead:
    return TimeEntryRead.model_validate(await service.stop_timer(session, user))


@router.get("/{entry_id}", responses=error_responses(404))
async def get_time_entry(
    entry_id: uuid.UUID, session: SessionDep, _user: CurrentUser
) -> TimeEntryRead:
    return TimeEntryRead.model_validate(await service.get_entry(session, entry_id))


@router.patch("/{entry_id}", responses=error_responses(403, 404, 409, 422))
async def update_time_entry(
    entry_id: uuid.UUID, data: TimeEntryUpdate, session: SessionDep, user: CurrentUser
) -> TimeEntryRead:
    """Your own entries; admins can change everyone's. `archived: true` deletes an entry
    (it stops counting everywhere), `archived: false` brings it back."""
    return TimeEntryRead.model_validate(await service.update_entry(session, entry_id, data, user))
