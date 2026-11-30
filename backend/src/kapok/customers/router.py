import uuid

from fastapi import APIRouter, status

from kapok.customers import service
from kapok.customers.schemas import CustomerCreate, CustomerRead, CustomerUpdate
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.files.storage import StorageDep
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/customers", tags=["customers"])


@router.get("")
async def list_customers(
    session: SessionDep, _user: CurrentUser, include_archived: bool = False
) -> list[CustomerRead]:
    customers = await service.list_customers(session, include_archived=include_archived)
    return [CustomerRead.model_validate(customer) for customer in customers]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(409, 422))
async def create_customer(
    data: CustomerCreate, session: SessionDep, storage: StorageDep, user: CurrentUser
) -> CustomerRead:
    """A new customer; with a website, its icon becomes the logo (if one can be found)."""
    customer = await service.create_customer(session, storage, data, user)
    return CustomerRead.model_validate(customer)


@router.get("/{customer_id}", responses=error_responses(404))
async def get_customer(
    customer_id: uuid.UUID, session: SessionDep, _user: CurrentUser
) -> CustomerRead:
    return CustomerRead.model_validate(await service.get_customer(session, customer_id))


@router.patch("/{customer_id}", responses=error_responses(404, 409, 422))
async def update_customer(
    customer_id: uuid.UUID,
    data: CustomerUpdate,
    session: SessionDep,
    storage: StorageDep,
    user: CurrentUser,
) -> CustomerRead:
    customer = await service.update_customer(session, storage, customer_id, data, user)
    return CustomerRead.model_validate(customer)


@router.post("/{customer_id}/logo/refresh", responses=error_responses(404, 422))
async def refresh_customer_logo(
    customer_id: uuid.UUID, session: SessionDep, storage: StorageDep, user: CurrentUser
) -> CustomerRead:
    """Fetches the website's icon again as the logo; 422 `customer_logo_not_found`
    without a website or when none can be found there."""
    customer = await service.refresh_logo(session, storage, customer_id, user)
    return CustomerRead.model_validate(customer)
