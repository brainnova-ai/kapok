import uuid

from fastapi import APIRouter, status

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.projects import service
from kapok.projects.schemas import (
    ProjectCreate,
    ProjectFromTemplate,
    ProjectRead,
    ProjectToTemplate,
    ProjectUpdate,
)
from kapok.tasks import service as tasks
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/projects", tags=["projects"])


@router.get("")
async def list_projects(
    session: SessionDep,
    _user: CurrentUser,
    customer_id: uuid.UUID | None = None,
    include_archived: bool = False,
    templates: bool = False,
) -> list[ProjectRead]:
    """Projects, or with `templates` only the templates."""
    projects = await service.list_projects(
        session, customer_id=customer_id, include_archived=include_archived, templates=templates
    )
    return [ProjectRead.model_validate(project) for project in projects]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 409, 422))
async def create_project(
    data: ProjectCreate, session: SessionDep, user: CurrentUser
) -> ProjectRead:
    """A new project; with JOUR_FIXE, a customer's project starts with a "Jour fixe" task. 409
    `project_github_repo_taken` when another project has one of its GitHub repos."""
    return ProjectRead.model_validate(await tasks.create_project(session, data, user))


@router.post(
    "/from-template", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 409, 422)
)
async def create_project_from_template(
    data: ProjectFromTemplate, session: SessionDep, user: CurrentUser
) -> ProjectRead:
    """A new project with copies of a template's tasks (see ProjectFromTemplate)."""
    project = await tasks.create_project_from_template(session, data, user)
    return ProjectRead.model_validate(project)


@router.post(
    "/{project_id}/save-as-template",
    status_code=status.HTTP_201_CREATED,
    responses=error_responses(404, 409, 422),
)
async def save_project_as_template(
    project_id: uuid.UUID, data: ProjectToTemplate, session: SessionDep, user: CurrentUser
) -> ProjectRead:
    """A new template with copies of the project's tasks (see ProjectToTemplate)."""
    template = await tasks.save_project_as_template(session, project_id, data, user)
    return ProjectRead.model_validate(template)


@router.get("/by-key/{key}", responses=error_responses(404))
async def get_project_by_key(key: str, session: SessionDep, _user: CurrentUser) -> ProjectRead:
    return ProjectRead.model_validate(await service.get_project_by_key(session, key))


@router.get("/{project_id}", responses=error_responses(404))
async def get_project(
    project_id: uuid.UUID, session: SessionDep, _user: CurrentUser
) -> ProjectRead:
    return ProjectRead.model_validate(await service.get_project(session, project_id))


@router.patch("/{project_id}", responses=error_responses(404, 409, 422))
async def update_project(
    project_id: uuid.UUID, data: ProjectUpdate, session: SessionDep, _user: CurrentUser
) -> ProjectRead:
    """A new `customer_id` moves the project's time to that customer: refused (409
    `project_month_locked`) while a month with its time is locked for either customer."""
    return ProjectRead.model_validate(await service.update_project(session, project_id, data))
