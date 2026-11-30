from fastapi import APIRouter, status

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.feedback import service
from kapok.feedback.schemas import FeedbackCreate, FeedbackRead
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/feedback", tags=["feedback"])


@router.get("")
async def list_feedback(session: SessionDep, _user: CurrentUser) -> list[FeedbackRead]:
    """All feedback on kapok, newest first, with the task each one became."""
    return [FeedbackRead.model_validate(item) for item in await service.list_feedback(session)]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(409, 422))
async def create_feedback(
    data: FeedbackCreate, session: SessionDep, user: CurrentUser
) -> FeedbackRead:
    """Feedback from the comment mode: becomes a task in the project "kapok Feedback"
    (under any customer), which the first feedback creates. Its status, assignees and
    chat are the task's."""
    return FeedbackRead.model_validate(await service.create_feedback(session, data, user))
