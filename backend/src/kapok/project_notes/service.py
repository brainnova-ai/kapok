import uuid
from datetime import UTC, datetime

from fastapi import status
from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.errors import api_error
from kapok.project_notes.models import ProjectNote
from kapok.project_notes.schemas import ProjectNoteCreate, ProjectNoteUpdate
from kapok.projects import service as projects
from kapok.users.models import User

NOT_FOUND = "project_note_not_found"


def _select_notes() -> Select[ProjectNote]:
    """Pinned ones first, then the newest."""
    return (
        select(ProjectNote)
        .options(joinedload(ProjectNote.created_by))
        .order_by(ProjectNote.pinned.desc(), ProjectNote.created_at.desc(), ProjectNote.id.desc())
    )


async def list_notes(
    session: AsyncSession, project_id: uuid.UUID, *, include_archived: bool = False
) -> list[ProjectNote]:
    query = _select_notes().where(ProjectNote.project_id == project_id)
    if not include_archived:
        query = query.where(ProjectNote.archived_at.is_(None))
    return list(await session.scalars(query))


async def get_note(session: AsyncSession, note_id: uuid.UUID) -> ProjectNote:
    note = await session.scalar(
        _select_notes().where(ProjectNote.id == note_id).execution_options(populate_existing=True)
    )
    if note is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return note


async def create_note(session: AsyncSession, data: ProjectNoteCreate, user: User) -> ProjectNote:
    """A new note at the top (below the pinned ones). 404 if the project doesn't exist."""
    await projects.require_project(session, data.project_id)
    note = ProjectNote(
        project_id=data.project_id,
        title=data.title,
        body_md=data.body_md,
        created_by_id=user.id,
    )
    session.add(note)
    await session.commit()
    return await get_note(session, note.id)


async def update_note(
    session: AsyncSession, note_id: uuid.UUID, data: ProjectNoteUpdate
) -> ProjectNote:
    note = await get_note(session, note_id)
    changes = data.model_dump(exclude_unset=True)
    if (archived := changes.pop("archived", None)) is not None:
        note.archived_at = (note.archived_at or datetime.now(UTC)) if archived else None
    for field, value in changes.items():
        if value is not None:  # none of these can be cleared to null ("" empties a text)
            setattr(note, field, value)
    await session.commit()
    return await get_note(session, note.id)
