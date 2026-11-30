import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, false, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin

if TYPE_CHECKING:  # files/models imports projects, which import this module
    from kapok.files.models import StoredFile


class Customer(IdMixin, TimestampMixin, Base):
    __tablename__ = "customers"

    name: Mapped[str] = mapped_column(String(200))
    # EUR cents; projects inherit this unless they set their own rate.
    default_hourly_rate_cents: Mapped[int | None]
    # Their website ("acme.de"); its icon becomes the logo (favicon.py).
    website: Mapped[str | None] = mapped_column(String(500))
    # A small picture next to the name: an image in the file storage (files/).
    logo_file_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("files.id"))
    # The logo is the website's icon (fetched again when the website changes), not one
    # uploaded by hand (which stays).
    logo_from_website: Mapped[bool] = mapped_column(default=False, server_default=false())
    archived_at: Mapped[datetime | None]

    # So a new logo's row is written before the customer that points at it.
    logo_file: Mapped[StoredFile | None] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        CheckConstraint("default_hourly_rate_cents >= 0", name="rate_not_negative"),
        # "ACME" and "acme" are the same customer.
        Index("uq_customers_name_lower", func.lower(name), unique=True),
    )

    @property
    def logo_url(self) -> str | None:
        return f"/api/files/{self.logo_file_id}" if self.logo_file_id else None
