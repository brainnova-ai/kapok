import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from kapok.activity.models import ActivityKind
from kapok.users.schemas import UserRef


class ActivityUser(BaseModel):
    """An assignee as named when the change happened."""

    id: uuid.UUID
    name: str


class ActivityTask(BaseModel):
    """A blocker as named when the change happened."""

    id: uuid.UUID
    key: str
    title: str


class ActivityPlace(BaseModel):
    """Where a task was or is, for a move: its key there, the project's name and the
    parent's key and title (empty for a top-level task), as they were then."""

    key: str
    project: str
    parent_key: str
    parent_title: str


# Assignees, blockers or a place; bool comes before int so flags stay flags.
type ActivityValue = (
    str | bool | int | list[ActivityUser] | list[ActivityTask] | list[ActivityPlace] | None
)


class ActivityRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    task_id: uuid.UUID
    actor: UserRef
    kind: ActivityKind
    old_value: ActivityValue
    new_value: ActivityValue
    # "claude" for changes made through the MCP tools.
    via: str | None
    created_at: datetime
