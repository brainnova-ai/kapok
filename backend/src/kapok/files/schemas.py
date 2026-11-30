import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, computed_field

from kapok.files.models import LINK_MAX, NAME_MAX
from kapok.tasks.schemas import TaskRef
from kapok.users.schemas import UserRef


class FileRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    content_type: str
    size_bytes: int

    @computed_field
    @property
    def url(self) -> str:
        """Where the app serves it, for signed-in people only (e.g. in a chat's markdown).
        With `?download=1` it comes as a download under its name."""
        return f"/api/files/{self.id}"


class AttachmentRead(FileRead):
    """A file attached to a task, or to the project itself (`task` empty), as listed on
    the task and its project. A link has `link_url` (and no content)."""

    task: TaskRef | None
    link_url: str | None
    uploaded_by: UserRef
    created_at: datetime


class FileLinkCreate(BaseModel):
    """A link (e.g. to a Google Drive file) on the project; `name` defaults to the
    address."""

    project_id: uuid.UUID
    url: Annotated[
        str,
        StringConstraints(strip_whitespace=True, pattern=r"^https://\S+$"),
        Field(max_length=LINK_MAX),
    ]
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=NAME_MAX)] = ""


class FileUpdate(BaseModel):
    """Archiving takes an attachment off its task (and back with `false`)."""

    archived: bool
