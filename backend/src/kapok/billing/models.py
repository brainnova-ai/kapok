import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from kapok.customers.models import Customer
from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.users.models import User


class BilledPeriod(IdMixin, TimestampMixin, Base):
    """A customer's month that has been invoiced: its time entries are locked. Unlocking
    archives the row, so the history stays."""

    __tablename__ = "billed_periods"

    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id"), index=True)
    # The month's first day.
    month: Mapped[date]
    invoiced_on: Mapped[date]
    # E.g. the invoice number.
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    archived_at: Mapped[datetime | None]

    customer: Mapped[Customer] = relationship(lazy="raise_on_sql")
    created_by: Mapped[User] = relationship(lazy="raise_on_sql")

    __table_args__ = (
        CheckConstraint("extract(day FROM month) = 1", name="month_first_day"),
        # One lock per customer and month at a time.
        Index(
            "uq_billed_periods_customer_id_month",
            "customer_id",
            "month",
            unique=True,
            postgresql_where=text("archived_at IS NULL"),
        ),
    )
