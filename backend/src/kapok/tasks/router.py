import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query, status

from kapok.dates import local_midnight
from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.tasks import service
from kapok.tasks.models import TaskStatus
from kapok.tasks.schemas import (
    TaskBulkUpdate,
    TaskCreate,
    TaskDetailRead,
    TaskFromTemplate,
    TaskMove,
    TaskRead,
    TaskToTemplate,
    TaskUpdate,
)
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/tasks", tags=["tasks"])


@router.get("")
async def list_tasks(
    session: SessionDep,
    _user: CurrentUser,
    project_id: uuid.UUID | None = None,
    customer_id: uuid.UUID | None = None,
    parent_id: uuid.UUID | None = None,
    top_level_only: bool = False,
    assignee_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    assigned_since: date | None = None,
    status: Annotated[list[TaskStatus] | None, Query()] = None,
    due_from: date | None = None,
    due_to: date | None = None,
    blocked: bool | None = None,
    jour_fixe: bool | None = None,
    templates: bool = False,
    include_archived: bool = False,
) -> list[TaskRead]:
    """Tasks in manual order. Repeat `assignee_id` or `status` to match any of several;
    `blocked` only those with an open blocker (or only the others); `assigned_since`
    (with `assignee_id`) only those they got on or after that day; `jour_fixe` only the
    tasks a jour fixe is booked on, without those of a finished retainer (or only the
    others). Lists across projects
    leave out the templates' tasks; `templates` lists only those (of templates that aren't
    archived)."""
    tasks = await service.list_tasks(
        session,
        project_id=project_id,
        customer_id=customer_id,
        parent_id=parent_id,
        top_level_only=top_level_only,
        assignee_ids=assignee_id or (),
        assigned_since=None if assigned_since is None else local_midnight(assigned_since),
        statuses=status or (),
        due_from=due_from,
        due_to=due_to,
        blocked=blocked,
        jour_fixe=jour_fixe,
        templates=templates,
        include_archived=include_archived,
    )
    return [TaskRead.model_validate(task) for task in tasks]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 422))
async def create_task(data: TaskCreate, session: SessionDep, user: CurrentUser) -> TaskRead:
    return TaskRead.model_validate(await service.create_task(session, data, created_by=user))


@router.patch("", responses=error_responses(404, 422))
async def update_tasks(
    data: TaskBulkUpdate, session: SessionDep, user: CurrentUser
) -> list[TaskRead]:
    """The same change for several tasks at once (bulk edit), all or nothing."""
    tasks = await service.update_tasks(session, data, user)
    return [TaskRead.model_validate(task) for task in tasks]


@router.post(
    "/from-template", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 422)
)
async def create_tasks_from_template(
    data: TaskFromTemplate, session: SessionDep, user: CurrentUser
) -> list[TaskRead]:
    """Copies one of a template's tasks, or all of them, with their subtasks into a project
    (see TaskFromTemplate). Returns the copied top-level tasks."""
    tasks = await service.create_tasks_from_template(session, data, user)
    return [TaskRead.model_validate(task) for task in tasks]


@router.post(
    "/{task_id}/save-as-template",
    status_code=status.HTTP_201_CREATED,
    responses=error_responses(404, 409, 422),
)
async def save_task_as_template(
    task_id: uuid.UUID, data: TaskToTemplate, session: SessionDep, user: CurrentUser
) -> TaskRead:
    """Copies the task with its subtasks into a template (see TaskToTemplate)."""
    return TaskRead.model_validate(
        await service.save_task_as_template(session, task_id, data, user)
    )


@router.get("/by-key/{key}", responses=error_responses(404))
async def get_task_by_key(key: str, session: SessionDep, _user: CurrentUser) -> TaskDetailRead:
    return TaskDetailRead.model_validate(await service.get_task_by_key(session, key))


@router.get("/{task_id}", responses=error_responses(404))
async def get_task(task_id: uuid.UUID, session: SessionDep, _user: CurrentUser) -> TaskDetailRead:
    return TaskDetailRead.model_validate(await service.get_task(session, task_id))


@router.patch("/{task_id}", responses=error_responses(404, 422))
async def update_task(
    task_id: uuid.UUID, data: TaskUpdate, session: SessionDep, user: CurrentUser
) -> TaskRead:
    return TaskRead.model_validate(await service.update_task(session, task_id, data, user))


@router.post("/{task_id}/move", responses=error_responses(404, 409, 422))
async def move_task(
    task_id: uuid.UUID, data: TaskMove, session: SessionDep, user: CurrentUser
) -> TaskRead:
    """Moves the task under another parent, to the top level or to another project (see
    TaskMove)."""
    return TaskRead.model_validate(await service.move_task(session, task_id, data, user))
