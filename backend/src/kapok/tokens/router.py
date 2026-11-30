import uuid

from fastapi import APIRouter, status

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.tokens import service
from kapok.tokens.schemas import (
    ApiTokenCreate,
    ApiTokenCreated,
    ApiTokenRead,
    ApiTokenUpdate,
)
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/tokens", tags=["tokens"])


@router.get("")
async def list_tokens(session: SessionDep, user: CurrentUser) -> list[ApiTokenRead]:
    """Your personal access tokens (for Claude) that still work."""
    return [ApiTokenRead.model_validate(t) for t in await service.list_tokens(session, user)]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(422))
async def create_token(
    data: ApiTokenCreate, session: SessionDep, user: CurrentUser
) -> ApiTokenCreated:
    """A new personal access token. Its secret is in this response only."""
    token, secret = await service.create_token(session, data, user)
    return ApiTokenCreated(**ApiTokenRead.model_validate(token).model_dump(), token=secret)


@router.patch("/{token_id}", responses=error_responses(404, 422))
async def update_token(
    token_id: uuid.UUID, data: ApiTokenUpdate, session: SessionDep, user: CurrentUser
) -> ApiTokenRead:
    """`archived: true` revokes one of your tokens; Claude can't use it anymore."""
    return ApiTokenRead.model_validate(await service.update_token(session, token_id, data, user))
