import uuid

from fastapi import APIRouter, status

from kapok.comments import service
from kapok.comments.schemas import (
    CommentCreate,
    CommentRead,
    CommentUpdate,
    ReactionSet,
)
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/comments", tags=["comments"])


@router.get("", responses=error_responses(422))
async def list_comments(
    session: SessionDep,
    _user: CurrentUser,
    task_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None,
) -> list[CommentRead]:
    """Pass exactly one of `task_id` or `project_id` (the project's own chat)."""
    comments = await service.list_comments(session, task_id=task_id, project_id=project_id)
    return [CommentRead.model_validate(comment) for comment in comments]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 422))
async def create_comment(
    data: CommentCreate, session: SessionDep, user: CurrentUser
) -> CommentRead:
    return CommentRead.model_validate(await service.create_comment(session, data, user))


@router.patch("/{comment_id}", responses=error_responses(403, 404, 422))
async def update_comment(
    comment_id: uuid.UUID, data: CommentUpdate, session: SessionDep, user: CurrentUser
) -> CommentRead:
    return CommentRead.model_validate(await service.update_comment(session, comment_id, data, user))


@router.put("/{comment_id}/reaction", responses=error_responses(404, 422))
async def set_comment_reaction(
    comment_id: uuid.UUID, data: ReactionSet, session: SessionDep, user: CurrentUser
) -> CommentRead:
    """Your reaction to the message; it replaces the one you had."""
    return CommentRead.model_validate(
        await service.set_reaction(session, comment_id, data.emoji, user)
    )


@router.delete("/{comment_id}/reaction", responses=error_responses(404))
async def delete_comment_reaction(
    comment_id: uuid.UUID, session: SessionDep, user: CurrentUser
) -> CommentRead:
    """Takes your reaction back."""
    return CommentRead.model_validate(await service.set_reaction(session, comment_id, None, user))
