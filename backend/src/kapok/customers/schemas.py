import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

CustomerName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
RateCents = Annotated[int, Field(ge=0, le=100_000_00)]  # max 100.000 €/h, catches typos
# "acme.de" or "https://www.acme.de"; "" removes it.
Website = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class CustomerCreate(BaseModel):
    """With a website, its icon becomes the logo (if one can be found)."""

    name: CustomerName
    default_hourly_rate_cents: RateCents | None = None
    website: Website | None = None
    # An uploaded image (POST /api/files) as the logo instead of the website's icon.
    logo_file_id: uuid.UUID | None = None


class CustomerUpdate(BaseModel):
    """Only the fields that are sent are changed. A new website brings its icon as the
    logo, unless the logo was uploaded. `logo_file_id`: an uploaded image (POST
    /api/files) as the logo, null removes it; 422 `customer_logo_invalid` for anything
    but an image of your own that's in no text or task."""

    name: CustomerName | None = None
    default_hourly_rate_cents: RateCents | None = None
    website: Website | None = None
    logo_file_id: uuid.UUID | None = None
    archived: bool | None = None


class CustomerRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    default_hourly_rate_cents: int | None
    website: str | None
    # The logo as an address in the app ("/api/files/…"), if there is one.
    logo_url: str | None
    # Whether it's the website's icon (else uploaded by hand).
    logo_from_website: bool
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime
