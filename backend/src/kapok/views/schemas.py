import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints

from kapok.projects.schemas import ProjectRef
from kapok.tasks.models import TaskStatus
from kapok.views.models import ViewPage

ViewName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class ViewFilters(BaseModel):
    """A task list's filters, as in its URL (frontend: features/tasks/filters.ts). Empty
    ones are left out."""

    model_config = ConfigDict(extra="forbid")

    # "me" or a user id.
    assignee: Literal["me"] | uuid.UUID | None = None
    status: Literal["all", "open"] | TaskStatus | None = None
    due: Literal["overdue", "today", "week"] | None = None
    blocked: Literal[True] | None = None
    # Meine Arbeit only: one customer or project, and tasks you got in the last days.
    customer: uuid.UUID | None = None
    project: uuid.UUID | None = None
    recent: Literal[True] | None = None
    # The project page's layout.
    view: Literal["list", "board", "gantt"] | None = None


class SavedViewCreate(BaseModel):
    """`project_id` is needed for page "project" and not allowed for "my_work"."""

    page: ViewPage
    project_id: uuid.UUID | None = None
    name: ViewName
    filters: ViewFilters


class SavedViewUpdate(BaseModel):
    """Only the fields that are sent are changed; `archived: true` deletes the view."""

    name: ViewName | None = None
    filters: ViewFilters | None = None
    archived: bool | None = None


class SavedViewRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    page: ViewPage
    # The project of a project page's view.
    project: ProjectRef | None
    name: str
    filters: ViewFilters


class FavoriteTaskRead(BaseModel):
    """A starred task, as the Favoriten page lists it (`id` is the task's)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    title: str
    status: TaskStatus
    project: ProjectRef
    # The parent's title, for a subtask.
    parent_title: str | None
