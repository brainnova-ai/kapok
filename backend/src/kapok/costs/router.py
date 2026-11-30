import uuid

from fastapi import APIRouter, status

from kapok.costs import service
from kapok.costs.schemas import CostRateCreate, CostRateRead, CostRateUpdate
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users.deps import AdminUser

router = APIRouter(prefix="/cost-rates", tags=["costs"])


@router.get("", responses=error_responses(403))
async def list_cost_rates(
    session: SessionDep, _admin: AdminUser, user_id: uuid.UUID | None = None
) -> list[CostRateRead]:
    """Internal hourly costs per person, newest version first. Admins only."""
    return [
        CostRateRead.model_validate(rate) for rate in await service.list_rates(session, user_id)
    ]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(403, 409, 422))
async def create_cost_rate(
    data: CostRateCreate, session: SessionDep, _admin: AdminUser
) -> CostRateRead:
    """A new version of someone's internal hourly cost, from `valid_from` on. Admins only."""
    return CostRateRead.model_validate(await service.create_rate(session, data))


@router.patch("/{rate_id}", responses=error_responses(403, 404, 409))
async def update_cost_rate(
    rate_id: uuid.UUID, data: CostRateUpdate, session: SessionDep, _admin: AdminUser
) -> CostRateRead:
    """`archived: true` removes the version, `archived: false` restores it. An archived
    version can only be changed by the request that restores it. Admins only."""
    return CostRateRead.model_validate(await service.update_rate(session, rate_id, data))
