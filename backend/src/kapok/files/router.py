import uuid
from typing import Annotated

from fastapi import APIRouter, File, Form, Response, UploadFile, status
from fastapi.responses import RedirectResponse

from kapok.db.session import SessionDep
from kapok.errors import api_error, error_responses
from kapok.files import service
from kapok.files.schemas import AttachmentRead, FileLinkCreate, FileRead, FileUpdate
from kapok.files.storage import StorageDep
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/files", tags=["files"])

FILTER_MISSING = "file_filter_missing"


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 413, 415, 503))
async def upload_file(
    file: Annotated[UploadFile, File()],
    session: SessionDep,
    storage: StorageDep,
    user: CurrentUser,
    task_id: Annotated[uuid.UUID | None, Form()] = None,
    project_id: Annotated[uuid.UUID | None, Form()] = None,
) -> FileRead:
    """An image (PNG, JPEG, GIF or WebP, checked by its content; at most 10 MB), e.g. a
    screenshot pasted into a chat; its `url` goes into the text. With `task_id`: any file
    (at most 25 MB), attached to that task; with `project_id` instead, to the project."""
    attachment = task_id is not None or project_id is not None
    limit = service.ATTACHMENT_MAX_BYTES if attachment else service.MAX_BYTES
    # One byte over the limit is enough to tell it's too large.
    data = await file.read(limit + 1)
    stored = await service.upload(
        session, storage, data, file.filename or "", user, task_id, project_id
    )
    return FileRead.model_validate(stored)


@router.post("/links", status_code=status.HTTP_201_CREATED, responses=error_responses(404, 422))
async def add_file_link(data: FileLinkCreate, session: SessionDep, user: CurrentUser) -> FileRead:
    """A link on the project (an https address, e.g. a Google Drive file): listed with
    its files and opened there."""
    return FileRead.model_validate(await service.add_link(session, data, user))


@router.get("", responses=error_responses(422))
async def list_attachments(
    session: SessionDep,
    _user: CurrentUser,
    task_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None,
) -> list[AttachmentRead]:
    """The files attached to a task, or a project's own files and links together with
    those of its active tasks; newest first.
    422 `file_filter_missing` without either."""
    if task_id is None and project_id is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, FILTER_MISSING)
    found = await service.list_attachments(session, task_id=task_id, project_id=project_id)
    return [AttachmentRead.model_validate(stored) for stored in found]


@router.patch("/{file_id}", status_code=status.HTTP_204_NO_CONTENT, responses=error_responses(404))
async def update_file(
    file_id: uuid.UUID, data: FileUpdate, session: SessionDep, _user: CurrentUser
) -> None:
    """Archives an attachment (it can be brought back), or brings it back."""
    await service.set_archived(session, file_id, data.archived)


# Not in the API schema: it answers with the file itself (or a redirect to it), for <img>
# tags and links, not with JSON for the generated client.
@router.get("/{file_id}", include_in_schema=False)
async def get_file(
    file_id: uuid.UUID,
    session: SessionDep,
    storage: StorageDep,
    _user: CurrentUser,
    download: bool = False,
) -> Response:
    """The file, for signed-in people only: from the folder, or a redirect to a signed
    link to the bucket that works for a few minutes. Images and PDFs open in the browser,
    other files (or with `download`) are saved under their name."""
    stored = await service.get_file(session, file_id)
    if stored.link_url is not None:
        return RedirectResponse(stored.link_url, status_code=status.HTTP_307_TEMPORARY_REDIRECT)
    return await storage.serve(
        str(stored.id), stored.content_type, service.disposition(stored, download=download)
    )
