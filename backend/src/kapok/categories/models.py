from datetime import datetime

from sqlalchemy import Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from kapok.db.base import Base, IdMixin, TimestampMixin

NAME_MAX = 60


class Category(IdMixin, TimestampMixin, Base):
    """What kind of work a task is (Sales, R&D …), apart from whether it's billable. Admins
    keep the list; each task has at most one. Only for the team's own reports, never shown
    to customers. Archived ones stay on their tasks but can't be chosen anymore."""

    __tablename__ = "categories"

    name: Mapped[str] = mapped_column(String(NAME_MAX))
    archived_at: Mapped[datetime | None]

    __table_args__ = (Index("uq_categories_name_lower", func.lower(name), unique=True),)
