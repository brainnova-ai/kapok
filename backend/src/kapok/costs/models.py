import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.users.models import User


class CostRate(IdMixin, TimestampMixin, Base):
    """What an hour of someone's time costs us internally, from `valid_from` on (EUR
    cents). Admins only. A new version starts on its date; earlier hours keep the old one."""

    __tablename__ = "cost_rates"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    valid_from: Mapped[date]
    hourly_cost_cents: Mapped[int]
    archived_at: Mapped[datetime | None]

    user: Mapped[User] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        CheckConstraint("hourly_cost_cents >= 0", name="cost_not_negative"),
        # One version per person and day (archived ones aside). Lookups by person skip
        # archived versions too, so this also serves them: user_id needs no index of its own.
        Index(
            "uq_cost_rates_user_id_valid_from",
            "user_id",
            "valid_from",
            unique=True,
            postgresql_where=text("archived_at IS NULL"),
        ),
    )
