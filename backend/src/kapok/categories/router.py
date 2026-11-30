import uuid

from fastapi import APIRouter, status

from kapok.categories import service
from kapok.categories.schemas import CategoryCreate, CategoryRead, CategoryUpdate
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users.deps import AdminUser, CurrentUser

router = APIRouter(prefix="/categories", tags=["categories"])


@router.get("")
async def list_categories(
    session: SessionDep, _user: CurrentUser, include_archived: bool = False
) -> list[CategoryRead]:
    categories = await service.list_categories(session, include_archived=include_archived)
    return [CategoryRead.model_validate(category) for category in categories]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(409))
async def create_category(
    data: CategoryCreate, session: SessionDep, _admin: AdminUser
) -> CategoryRead:
    """Admins only."""
    return CategoryRead.model_validate(await service.create_category(session, data))


@router.patch("/{category_id}", responses=error_responses(404, 409))
async def update_category(
    category_id: uuid.UUID, data: CategoryUpdate, session: SessionDep, _admin: AdminUser
) -> CategoryRead:
    """Admins only."""
    return CategoryRead.model_validate(await service.update_category(session, category_id, data))
