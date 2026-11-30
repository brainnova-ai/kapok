import uuid

from fastapi import APIRouter, status

from kapok.allocations import service
from kapok.allocations.schemas import AllocationCreate, AllocationRead, AllocationUpdate
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/allocations", tags=["allocations"])


@router.get("")
async def list_allocations(
    session: SessionDep, _user: CurrentUser, project_id: uuid.UUID
) -> list[AllocationRead]:
    """A project's reservations (not the deleted ones), earliest first."""
    allocations = await service.list_allocations(session, project_id)
    return [AllocationRead.model_validate(allocation) for allocation in allocations]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 422))
async def create_allocation(
    data: AllocationCreate, session: SessionDep, _user: CurrentUser
) -> AllocationRead:
    """A reservation: time a project needs per week before it has tasks for it."""
    return AllocationRead.model_validate(await service.create_allocation(session, data))


@router.patch("/{allocation_id}", responses=error_responses(404, 422))
async def update_allocation(
    allocation_id: uuid.UUID, data: AllocationUpdate, session: SessionDep, _user: CurrentUser
) -> AllocationRead:
    allocation = await service.update_allocation(session, allocation_id, data)
    return AllocationRead.model_validate(allocation)
