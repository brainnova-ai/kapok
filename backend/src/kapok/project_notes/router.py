import uuid

from fastapi import APIRouter, status

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.project_notes import service
from kapok.project_notes.schemas import (
    ProjectNoteCreate,
    ProjectNoteRead,
    ProjectNoteUpdate,
)
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/project-notes", tags=["project-notes"])


@router.get("")
async def list_project_notes(
    project_id: uuid.UUID,
    session: SessionDep,
    _user: CurrentUser,
    include_archived: bool = False,
) -> list[ProjectNoteRead]:
    """A project's notes ("Notizen" tab): pinned ones first, then the newest."""
    notes = await service.list_notes(session, project_id, include_archived=include_archived)
    return [ProjectNoteRead.model_validate(note) for note in notes]


@router.post("", status_code=status.HTTP_201_CREATED, responses=error_responses(404))
async def create_project_note(
    data: ProjectNoteCreate, session: SessionDep, user: CurrentUser
) -> ProjectNoteRead:
    return ProjectNoteRead.model_validate(await service.create_note(session, data, user))


@router.patch("/{note_id}", responses=error_responses(404))
async def update_project_note(
    note_id: uuid.UUID, data: ProjectNoteUpdate, session: SessionDep, _user: CurrentUser
) -> ProjectNoteRead:
    """Edits, pins or archives a note (archived ones stay, only hidden)."""
    return ProjectNoteRead.model_validate(await service.update_note(session, note_id, data))
