from typing import Annotated

from fastapi import APIRouter, Query

from kapok.db.session import SessionDep
from kapok.search import service
from kapok.search.schemas import SearchResults
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/search", tags=["search"])


@router.get("")
async def search_everything(
    session: SessionDep,
    user: CurrentUser,
    q: Annotated[str, Query(min_length=2, max_length=200)],
    limit: Annotated[int, Query(ge=1, le=20)] = 8,
    mine: bool = False,
    open_only: bool = False,
) -> SearchResults:
    """Tasks (by key, title, description and comments), projects and customers; archived
    ones are left out. Words match from their start, and all of them must match.
    `mine` keeps only the tasks assigned to you, `open_only` only the unfinished ones.
    Among equal matches, the tasks you logged time on lately come first."""
    return await service.search(
        session,
        q,
        limit=limit,
        assignee_id=user.id if mine else None,
        open_only=open_only,
        booked_by=user.id,
    )
