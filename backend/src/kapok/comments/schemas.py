from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints, model_validator

from kapok.comments.models import ReactionEmoji
from kapok.projects.schemas import ProjectRef
from kapok.tasks.schemas import TaskRef
from kapok.users.schemas import UserRef

CommentBody = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000)
]


class CommentCreate(BaseModel):
    """Set `task_id` for a task comment, or only `project_id` for the project chat."""

    task_id: uuid.UUID | None = None
    project_id: uuid.UUID | None = None
    body_md: CommentBody
    # Answers another message of the same chat.
    reply_to_id: uuid.UUID | None = None


class CommentUpdate(BaseModel):
    """Only the author can change the text. `archived: true` deletes a comment (the author
    or an admin), `archived: false` brings it back."""

    body_md: CommentBody | None = None
    archived: bool | None = None


class ReactionSet(BaseModel):
    emoji: ReactionEmoji


class CommentReactionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    emoji: ReactionEmoji
    user: UserRef


class CommentQuote(BaseModel):
    """The message a reply answers, shown above it (deleted ones without their text)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    author: UserRef
    body_md: str
    archived_at: datetime | None

    @model_validator(mode="after")
    def _hide_deleted_text(self) -> CommentQuote:
        if self.archived_at is not None:
            self.body_md = ""
        return self


class CommentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    project: ProjectRef
    task: TaskRef | None
    author: UserRef
    body_md: str
    edited_at: datetime | None
    archived_at: datetime | None
    created_at: datetime
    reply_to: CommentQuote | None
    # Who reacted how, oldest first (one per person).
    reactions: list[CommentReactionRead]
