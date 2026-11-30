import uuid

from fastapi import APIRouter, Response, status

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.projects.schemas import ProjectRef
from kapok.tasks.models import Task
from kapok.users.deps import CurrentUser
from kapok.views import service
from kapok.views.models import ViewPage
from kapok.views.schemas import (
    FavoriteTaskRead,
    SavedViewCreate,
    SavedViewRead,
    SavedViewUpdate,
)

router = APIRouter(prefix="/views", tags=["views"])
favorite_tasks_router = APIRouter(prefix="/favorite-tasks", tags=["views"])


@router.get("")
async def list_views(
    session: SessionDep,
    user: CurrentUser,
    page: ViewPage | None = None,
    project_id: uuid.UUID | None = None,
) -> list[SavedViewRead]:
    """Your saved views ("Favoriten"): Meine Arbeit's first, then by project and name.
    `page` and `project_id` narrow them to one list."""
    views = await service.list_views(session, user, page=page, project_id=project_id)
    return [SavedViewRead.model_validate(view) for view in views]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(409, 422))
async def create_view(
    data: SavedViewCreate, session: SessionDep, user: CurrentUser
) -> SavedViewRead:
    """Saves a list's filters under a name; only you see it."""
    return SavedViewRead.model_validate(await service.create_view(session, data, user))


@router.patch("/{view_id}", responses=error_responses(404, 409, 422))
async def update_view(
    view_id: uuid.UUID, data: SavedViewUpdate, session: SessionDep, user: CurrentUser
) -> SavedViewRead:
    """Renames a view, overwrites its filters, or deletes it (`archived: true`)."""
    return SavedViewRead.model_validate(await service.update_view(session, view_id, data, user))


def _favorite_task(task: Task) -> FavoriteTaskRead:
    return FavoriteTaskRead(
        id=task.id,
        key=task.key,
        title=task.title,
        status=task.status,
        project=ProjectRef.model_validate(task.project),
        parent_title=task.parent.title if task.parent else None,
    )


@favorite_tasks_router.get("")
async def list_favorite_tasks(session: SessionDep, user: CurrentUser) -> list[FavoriteTaskRead]:
    """The tasks and subtasks you starred, by project and number."""
    return [_favorite_task(task) for task in await service.list_favorite_tasks(session, user)]


@favorite_tasks_router.put(
    "/{task_id}", status_code=status.HTTP_204_NO_CONTENT, responses=error_responses(422)
)
async def add_favorite_task(task_id: uuid.UUID, session: SessionDep, user: CurrentUser) -> Response:
    """Stars a task for you; only you see it."""
    await service.add_favorite_task(session, task_id, user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@favorite_tasks_router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_favorite_task(
    task_id: uuid.UUID, session: SessionDep, user: CurrentUser
) -> Response:
    """Unstars a task."""
    await service.remove_favorite_task(session, task_id, user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
