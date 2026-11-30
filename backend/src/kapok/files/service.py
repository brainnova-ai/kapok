import uuid
from datetime import UTC, datetime
from urllib.parse import quote

from fastapi import status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.errors import api_error
from kapok.files.images import sniff
from kapok.files.models import NAME_MAX, StoredFile
from kapok.files.schemas import FileLinkCreate
from kapok.files.storage import FileStorage
from kapok.projects import service as projects
from kapok.tasks import service as tasks
from kapok.tasks.models import Task
from kapok.users.models import User

# Screenshots and photos; bigger files are rarely images worth pasting into a chat.
MAX_BYTES = 10 * 1024 * 1024
# Files attached to a task: documents, exports, recordings of a few minutes.
ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024
TOO_LARGE = "file_too_large"
UNSUPPORTED = "file_type_unsupported"
NOT_FOUND = "file_not_found"

PDF = "application/pdf"
# Any other attachment: only ever downloaded, never shown in the browser.
OTHER = "application/octet-stream"
# A link: no content of its own.
LINK = "text/uri-list"


def attachment_type(data: bytes) -> str:
    """An attachment's type: an image or PDF by its content (shown in the browser), else
    a plain download."""
    if (image := sniff(data)) is not None:
        return image
    if data.startswith(b"%PDF-"):
        return PDF
    return OTHER


def disposition(stored: StoredFile, *, download: bool) -> str:
    """Images and PDFs open in the browser; everything else, or with `download`, is
    saved under its name."""
    if not download and (stored.content_type.startswith("image/") or stored.content_type == PDF):
        return "inline"
    # Plain ASCII for old clients, the real name (RFC 5987) for the rest.
    fallback = "".join(
        c if c.isascii() and c.isprintable() and c not in '"\\' else "_" for c in stored.name
    )
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(stored.name, safe='')}"


async def upload(
    session: AsyncSession,
    storage: FileStorage,
    data: bytes,
    name: str,
    user: User,
    task_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None,
) -> StoredFile:
    """An image for a text, or with `task_id` any file attached to that task, or with
    `project_id` (instead) to the project itself."""
    if task_id is not None:
        task = await session.get(Task, task_id)
        if task is None or task.archived_at is not None:
            raise api_error(status.HTTP_404_NOT_FOUND, tasks.NOT_FOUND)
        project_id = None
    elif project_id is not None:
        project_id = (await projects.require_project(session, project_id)).id
    attachment = task_id is not None or project_id is not None
    limit = ATTACHMENT_MAX_BYTES if attachment else MAX_BYTES
    if len(data) > limit:
        raise api_error(status.HTTP_413_CONTENT_TOO_LARGE, TOO_LARGE)
    content_type = attachment_type(data) if attachment else sniff(data)
    if content_type is None:
        raise api_error(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, UNSUPPORTED)
    stored = StoredFile(
        uploaded_by_id=user.id,
        task_id=task_id,
        project_id=project_id,
        content_type=content_type,
        size_bytes=len(data),
        name=(name.strip() or "file")[:NAME_MAX],
    )
    session.add(stored)
    await session.flush()
    # Stored before the row commits: a failed upload leaves no row pointing at nothing.
    await storage.save(str(stored.id), data, content_type)
    await session.commit()
    return stored


async def add_link(session: AsyncSession, data: FileLinkCreate, user: User) -> StoredFile:
    """A link on the project (e.g. to a Google Drive file): listed with its files,
    nothing stored."""
    project = await projects.require_project(session, data.project_id)
    stored = StoredFile(
        uploaded_by_id=user.id,
        project_id=project.id,
        link_url=data.url,
        content_type=LINK,
        size_bytes=0,
        name=(data.name or data.url)[:NAME_MAX],
    )
    session.add(stored)
    await session.commit()
    return stored


async def get_file(session: AsyncSession, file_id: uuid.UUID) -> StoredFile:
    stored = await session.get(StoredFile, file_id)
    if stored is None or stored.archived_at is not None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return stored


async def list_attachments(
    session: AsyncSession, *, task_id: uuid.UUID | None, project_id: uuid.UUID | None
) -> list[StoredFile]:
    """The files attached to a task, or a project's own files and links together with
    those of its active tasks; newest first."""
    query = (
        select(StoredFile)
        .outerjoin(StoredFile.task)
        .options(
            joinedload(StoredFile.task).joinedload(Task.project),
            joinedload(StoredFile.uploaded_by),
        )
        .where(StoredFile.archived_at.is_(None))
        .order_by(StoredFile.created_at.desc(), StoredFile.id.desc())
    )
    if task_id is not None:
        query = query.where(StoredFile.task_id == task_id)
    if project_id is not None:
        query = query.where(
            or_(
                StoredFile.project_id == project_id,
                (Task.project_id == project_id) & Task.archived_at.is_(None),
            )
        )
    return list(await session.scalars(query))


async def set_archived(session: AsyncSession, file_id: uuid.UUID, archived: bool) -> None:
    """Takes an attachment off its task or project, or brings it back. Images in texts
    stay as long as the text links them."""
    stored = await session.get(StoredFile, file_id)
    if stored is None or (stored.task_id is None and stored.project_id is None):
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    if archived:
        stored.archived_at = stored.archived_at or datetime.now(UTC)
    else:
        stored.archived_at = None
    await session.commit()
