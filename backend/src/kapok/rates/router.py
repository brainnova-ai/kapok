import uuid

from fastapi import APIRouter

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.rates import service
from kapok.rates.schemas import RateApplied, RateApply
from kapok.users.deps import AdminUser

router = APIRouter(tags=["rates"])


@router.post("/customers/{customer_id}/apply-rate", responses=error_responses(404, 409, 422))
async def apply_customer_rate(
    customer_id: uuid.UUID, data: RateApply, session: SessionDep, _admin: AdminUser
) -> RateApplied:
    """The customer's current rate for time already logged on its projects without a rate
    of their own (admins). 422 `rate_missing` when the customer has none; 409 when a month
    was locked meanwhile."""
    return await service.apply_customer_rate(session, customer_id, data)


@router.post("/projects/{project_id}/apply-rate", responses=error_responses(404, 409, 422))
async def apply_project_rate(
    project_id: uuid.UUID, data: RateApply, session: SessionDep, _admin: AdminUser
) -> RateApplied:
    """The project's current rate (its own, else its customer's) for time already logged on
    it (admins)."""
    return await service.apply_project_rate(session, project_id, data)
