import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from kapok.db.base import Base, IdMixin, TimestampMixin

EMAIL_MAX = 320


class CalendarConnection(IdMixin, TimestampMixin, Base):
    """Someone's Google Calendar, connected so their absences show there as "Abwesend"
    (out of office). Holds Google's refresh token, encrypted (crypto.py)."""

    __tablename__ = "calendar_connections"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), unique=True)
    # The Google account it was connected with (the person's own, see service.py).
    google_email: Mapped[str] = mapped_column(String(EMAIL_MAX))
    refresh_token: Mapped[str] = mapped_column(Text)
    # Why the last update of the calendar failed (an error code), until one works again.
    error: Mapped[str | None] = mapped_column(String(50))
    error_at: Mapped[datetime | None]


class AbsenceCalendarEvent(IdMixin, TimestampMixin, Base):
    """An event kapok put into someone's calendar for an absence: one per stretch of
    whole days and one per day off for only some hours. Kept to change and remove them
    when the absence changes."""

    __tablename__ = "absence_calendar_events"

    absence_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("absences.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    # Google's event id, chosen by kapok (see service.event_id).
    event_id: Mapped[str] = mapped_column(String(100))
