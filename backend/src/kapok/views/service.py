import uuid
from datetime import UTC, datetime

from fastapi import status
from sqlalchemy import Select, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import contains_eager, joinedload

from kapok.errors import api_error, violated_constraint
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.users.models import User
from kapok.views.models import FavoriteTask, SavedView, ViewPage
from kapok.views.schemas import SavedViewCreate, SavedViewUpdate, ViewFilters

NOT_FOUND = "view_not_found"
NAME_TAKEN = "view_name_taken"
PROJECT_INVALID = "view_project_invalid"
TASK_INVALID = "view_task_invalid"


def _select_views(user: User) -> Select[SavedView]:
    return (
        select(SavedView)
        .outerjoin(SavedView.project)
        .options(contains_eager(SavedView.project))
        .where(SavedView.user_id == user.id, SavedView.archived_at.is_(None))
    )


async def list_views(
    session: AsyncSession,
    user: User,
    *,
    page: ViewPage | None = None,
    project_id: uuid.UUID | None = None,
) -> list[SavedView]:
    """Your views, Meine Arbeit's first, then by project and name; only those of `page`
    (and `project_id`) if given. Views of archived projects are left out."""
    query = _select_views(user).where(Project.archived_at.is_(None))
    if page is not None:
        query = query.where(SavedView.page == page)
    if project_id is not None:
        query = query.where(SavedView.project_id == project_id)
    views = list(await session.scalars(query))
    return sorted(
        views,
        key=lambda view: (
            view.project is not None,
            view.project.name.casefold() if view.project else "",
            view.name.casefold(),
        ),
    )


async def get_view(session: AsyncSession, view_id: uuid.UUID, user: User) -> SavedView:
    """One of your views; anyone else's is a 404."""
    view = await session.scalar(
        _select_views(user).where(SavedView.id == view_id).execution_options(populate_existing=True)
    )
    if view is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return view


async def create_view(session: AsyncSession, data: SavedViewCreate, user: User) -> SavedView:
    if (data.page == ViewPage.PROJECT) != (data.project_id is not None):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, PROJECT_INVALID)
    if data.project_id is not None:
        project = await session.get(Project, data.project_id)
        if project is None or project.archived_at is not None or project.is_template:
            raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, PROJECT_INVALID)
    view = SavedView(
        user_id=user.id,
        page=data.page,
        project_id=data.project_id,
        name=data.name,
        filters=_stored(data.filters),
    )
    session.add(view)
    await _commit_or_name_taken(session)
    return await get_view(session, view.id, user)


async def update_view(
    session: AsyncSession, view_id: uuid.UUID, data: SavedViewUpdate, user: User
) -> SavedView:
    view = await get_view(session, view_id, user)
    if data.name is not None:
        view.name = data.name
    if data.filters is not None:
        view.filters = _stored(data.filters)
    if data.archived:
        view.archived_at = datetime.now(UTC)
    await _commit_or_name_taken(session)
    if view.archived_at is not None:
        return view
    return await get_view(session, view.id, user)


def _stored(filters: ViewFilters) -> dict[str, object]:
    """The filters as in the URL, empty ones left out."""
    return filters.model_dump(mode="json", exclude_none=True)


async def _commit_or_name_taken(session: AsyncSession) -> None:
    try:
        await session.commit()
    except IntegrityError as error:
        # The request's session rolls back on the error.
        if violated_constraint(error) == "uq_saved_views_name":
            raise api_error(status.HTTP_409_CONFLICT, NAME_TAKEN) from error
        raise


async def list_favorite_tasks(session: AsyncSession, user: User) -> list[Task]:
    """The tasks you starred, by project and number; archived tasks and projects are left
    out (their stars come back if they're restored)."""
    tasks = await session.scalars(
        select(Task)
        .join(FavoriteTask, FavoriteTask.task_id == Task.id)
        .join(Task.project)
        .options(contains_eager(Task.project), joinedload(Task.parent))
        .where(
            FavoriteTask.user_id == user.id,
            FavoriteTask.archived_at.is_(None),
            Task.archived_at.is_(None),
            Project.archived_at.is_(None),
        )
        # Like the views (casefolded in Python), so both lists order projects alike.
        .order_by(func.lower(Project.name), Project.id, Task.number)
    )
    return list(tasks)


async def add_favorite_task(session: AsyncSession, task_id: uuid.UUID, user: User) -> None:
    """Stars a task for you (again starring a starred one changes nothing). Tasks of
    templates can't be starred."""
    task = await session.get(Task, task_id, options=[joinedload(Task.project)])
    if task is None or task.archived_at is not None or task.project.is_template:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, TASK_INVALID)
    # Two stars at once (two tabs, Undo) must not both insert.
    result = await session.execute(
        insert(FavoriteTask)
        .values(user_id=user.id, task_id=task_id)
        .on_conflict_do_nothing(
            index_elements=["user_id", "task_id"],
            index_where=FavoriteTask.archived_at.is_(None),
        )
        .returning(FavoriteTask.id)
    )
    if result.first() is not None:
        await session.commit()


async def remove_favorite_task(session: AsyncSession, task_id: uuid.UUID, user: User) -> None:
    """Unstars a task (nothing happens if it wasn't starred)."""
    favorite = await _favorite(session, task_id, user)
    if favorite is not None:
        favorite.archived_at = datetime.now(UTC)
        await session.commit()


async def _favorite(session: AsyncSession, task_id: uuid.UUID, user: User) -> FavoriteTask | None:
    return await session.scalar(
        select(FavoriteTask).where(
            FavoriteTask.user_id == user.id,
            FavoriteTask.task_id == task_id,
            FavoriteTask.archived_at.is_(None),
        )
    )
