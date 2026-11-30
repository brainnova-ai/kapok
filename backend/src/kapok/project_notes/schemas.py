import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from kapok.project_notes.models import TITLE_MAX
from kapok.users.schemas import UserRef

NoteTitle = Annotated[str, StringConstraints(strip_whitespace=True, max_length=TITLE_MAX)]
NoteBody = Annotated[str, Field(max_length=100_000)]


class ProjectNoteCreate(BaseModel):
    project_id: uuid.UUID
    title: NoteTitle = ""
    body_md: NoteBody = ""


class ProjectNoteUpdate(BaseModel):
    """Only the fields that are sent are changed."""

    title: NoteTitle | None = None
    body_md: NoteBody | None = None
    pinned: bool | None = None
    archived: bool | None = None


class ProjectNoteRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    project_id: uuid.UUID
    title: str
    body_md: str
    # Empty for notes moved from the old single text.
    created_by: UserRef | None
    pinned: bool
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime
