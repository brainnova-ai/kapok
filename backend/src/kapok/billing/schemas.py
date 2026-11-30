import uuid
from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from kapok.projects.schemas import CustomerRef
from kapok.users.schemas import UserRef

BilledNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class BilledPeriodCreate(BaseModel):
    """Locks a customer's month (`month`: any day of it). Admins only."""

    customer_id: uuid.UUID
    month: date
    invoiced_on: date
    note: BilledNote = ""


class BilledPeriodUpdate(BaseModel):
    """Only the fields that are sent are changed; `archived: true` unlocks the month."""

    invoiced_on: date | None = None
    note: BilledNote | None = None
    archived: bool | None = None


class BilledPeriodRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    customer: CustomerRef
    # The month's first day.
    month: date
    invoiced_on: date
    note: str
    created_by: UserRef
    archived_at: datetime | None
    created_at: datetime
