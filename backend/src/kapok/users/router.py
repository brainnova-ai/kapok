import uuid

from fastapi import APIRouter, status

from kapok.config import get_settings
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users import service
from kapok.users.deps import AdminUser, CurrentUser
from kapok.users.schemas import MeRead, MeUpdate, UserCreate, UserRead, UserUpdate

router = APIRouter(prefix="/users", tags=["users"])


@router.get("")
async def list_users(
    session: SessionDep, _user: CurrentUser, include_inactive: bool = False
) -> list[UserRead]:
    """Active users, e.g. for the assignee picker. `include_inactive=true` adds the people
    who have left (`active: false`), whose hours still show in past reports."""
    users = await service.list_users(session, include_inactive=include_inactive)
    return [UserRead.model_validate(user) for user in users]


@router.get("/me")
async def get_me(user: CurrentUser) -> MeRead:
    return MeRead.model_validate(user)


@router.patch("/me", responses=error_responses(409))
async def update_me(data: MeUpdate, session: SessionDep, user: CurrentUser) -> MeRead:
    return MeRead.model_validate(await service.update_me(session, user, data))


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(403, 409, 422))
async def create_user(data: UserCreate, session: SessionDep, _admin: AdminUser) -> UserRead:
    """Lets someone sign in with their Google account (one of the team's Workspace, 422
    `users_email_domain` otherwise; 409 `users_email_taken` if the address is already
    here). Admins only."""
    domain = get_settings().google_domain
    return UserRead.model_validate(await service.create_user(session, data, domain=domain))


@router.patch("/{user_id}", responses=error_responses(403, 404, 409))
async def update_user(
    user_id: uuid.UUID, data: UserUpdate, session: SessionDep, admin: AdminUser
) -> UserRead:
    """Name, role and access (`active`) of someone. Deactivating signs them out everywhere;
    their data stays. Your own role and access can't be changed (409
    `users_change_self`). Admins only."""
    return UserRead.model_validate(await service.update_user(session, admin, user_id, data))
