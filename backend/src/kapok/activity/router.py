import uuid

from fastapi import APIRouter

from kapok.activity import service
from kapok.activity.schemas import ActivityRead
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.tasks import service as tasks
from kapok.users.deps import CurrentUser

router = APIRouter(tags=["activity"])


@router.get("/tasks/{task_id}/activity", responses=error_responses(404))
async def list_task_activity(
    task_id: uuid.UUID, session: SessionDep, _user: CurrentUser
) -> list[ActivityRead]:
    """A task's history, oldest first."""
    task = await tasks.get_task(session, task_id)
    events = await service.list_task_activity(session, task.id)
    return [ActivityRead.model_validate(event) for event in events]
