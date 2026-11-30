from datetime import datetime, time
from enum import StrEnum

from sqlalchemy import Enum, String, false, true
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.notifications.kinds import NotificationKind

# The morning digest's time unless someone picks another (mail/).
DIGEST_AT = time(7, 30)


class UserRole(StrEnum):
    ADMIN = "admin"
    MEMBER = "member"


class UserLocale(StrEnum):
    DE = "de"
    EN = "en"


def enum_values(enum: type[StrEnum]) -> list[str]:
    """Store enum values ("admin"), not member names ("ADMIN"), in Postgres."""
    return [member.value for member in enum]


class User(IdMixin, TimestampMixin, Base):
    __tablename__ = "users"

    email: Mapped[str] = mapped_column(String(320), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    avatar_url: Mapped[str | None] = mapped_column(String(2048))
    role: Mapped[UserRole] = mapped_column(
        Enum(UserRole, name="user_role", values_callable=enum_values),
        default=UserRole.MEMBER,
        server_default=UserRole.MEMBER.value,
    )
    active: Mapped[bool] = mapped_column(default=True, server_default=true())
    # UI language; dates and amounts stay de-DE either way.
    locale: Mapped[UserLocale] = mapped_column(
        Enum(UserLocale, name="user_locale", values_callable=enum_values),
        default=UserLocale.DE,
        server_default=UserLocale.DE.value,
    )
    # Notification kinds this person doesn't want; everything else reaches them.
    notifications_off: Mapped[list[NotificationKind]] = mapped_column(
        ARRAY(Enum(NotificationKind, name="notification_kind", values_callable=enum_values)),
        default=list,
        server_default="{}",
    )
    # Email (mail/): mentions as they happen, and the morning digest of everything else.
    # Both follow notifications_off: a kind switched off never comes by email either.
    email_mentions: Mapped[bool] = mapped_column(default=True, server_default=true())
    email_digest: Mapped[bool] = mapped_column(default=True, server_default=true())
    # When the digest comes on workdays, in the team's time zone.
    digest_at: Mapped[time] = mapped_column(default=DIGEST_AT, server_default="07:30")
    # When the last digest went out (or was due and had nothing in it); the next one
    # covers what came since.
    digest_sent_at: Mapped[datetime | None]
    # Single-key shortcuts (c, t, j/k, ...); off until the person turns them on.
    keyboard_shortcuts: Mapped[bool] = mapped_column(default=False, server_default=false())
    # Their GitHub user name, in lower case: what they do on GitHub (github/) changes task
    # statuses in their name.
    github_login: Mapped[str | None] = mapped_column(String(39), unique=True)
