import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict

from kapok.customers.schemas import RateCents
from kapok.users.schemas import UserRef


class CostRateCreate(BaseModel):
    user_id: uuid.UUID
    valid_from: date
    hourly_cost_cents: RateCents


class CostRateUpdate(BaseModel):
    """Only the fields that are sent are changed; `archived: true` removes the version,
    so the one before applies again. An archived version takes changes only together with
    `archived: false`."""

    hourly_cost_cents: RateCents | None = None
    archived: bool | None = None


class CostRateRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user: UserRef
    valid_from: date
    hourly_cost_cents: int
    archived_at: datetime | None
    created_at: datetime
