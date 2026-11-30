import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from kapok.feedback.models import FeedbackKind
from kapok.tasks.models import TaskStatus
from kapok.tasks.schemas import Description, TaskRef, TaskTitle
from kapok.users.schemas import UserRef

PagePath = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
ElementKey = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
ElementLabel = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]


class FeedbackCreate(BaseModel):
    """Feedback from the comment mode. It becomes a task in the project "kapok Feedback"
    (created with the first feedback); the app writes the task's title and description in
    the language of the person giving it."""

    kind: FeedbackKind
    title: TaskTitle
    description_md: Description
    page_path: PagePath
    element_key: ElementKey | None = None
    element_label: ElementLabel | None = None


class FeedbackTask(TaskRef):
    """The task a feedback became: its status says how far it is."""

    status: TaskStatus
    archived_at: datetime | None
    assignees: list[UserRef]


class FeedbackRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: FeedbackKind
    page_path: str
    element_key: str | None
    element_label: str | None
    created_at: datetime
    created_by: UserRef
    task: FeedbackTask
