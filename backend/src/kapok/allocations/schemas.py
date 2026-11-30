import uuid
from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from kapok.allocations.models import MINUTES_PER_WEEK_MAX
from kapok.projects.schemas import ProjectRef
from kapok.users.schemas import UserRef

MinutesPerWeek = Annotated[int, Field(ge=1, le=MINUTES_PER_WEEK_MAX)]
AllocationNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class AllocationCreate(BaseModel):
    """Time the project needs per week from `starts_on` to `ends_on` (both included).
    Without `user_id` it's someone's, not decided yet whose; with one, an active person's.
    The project can't be a template or archived."""

    project_id: uuid.UUID
    user_id: uuid.UUID | None = None
    minutes_per_week: MinutesPerWeek
    starts_on: date
    ends_on: date
    note: AllocationNote = ""


class AllocationUpdate(BaseModel):
    """Only the fields that are sent are changed (`user_id: null` makes it someone's);
    the project stays. `archived: true` deletes it, `archived: false` restores it."""

    user_id: uuid.UUID | None = None
    minutes_per_week: MinutesPerWeek | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    note: AllocationNote | None = None
    archived: bool | None = None


class AllocationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    project: ProjectRef
    # Empty: someone, not decided yet who.
    user: UserRef | None
    minutes_per_week: int
    starts_on: date
    ends_on: date
    note: str
    archived_at: datetime | None
    created_at: datetime
