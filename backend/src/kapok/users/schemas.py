import uuid
from datetime import time
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, StringConstraints

from kapok.notifications.kinds import NotificationKind
from kapok.users.models import UserLocale, UserRole

UserName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
# Stored in lower case: Google sign-in matches it regardless of case.
UserEmail = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, to_lower=True, max_length=320, pattern=r"^[^@\s]+@[^@\s]+$"
    ),
]

# A clock time to the minute, without a time zone (the team's).
ClockTime = Annotated[
    time, AfterValidator(lambda value: value.replace(second=0, microsecond=0, tzinfo=None))
]

# GitHub's rules for user names (letters, digits, single hyphens, at most 39), stored in
# lower case since GitHub ignores case.
GithubLogin = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        to_lower=True,
        max_length=39,
        pattern=r"^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$",
    ),
]


class UserRef(BaseModel):
    """A user as shown next to other data (assignees, authors)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    avatar_url: str | None


class UserRead(UserRef):
    email: str
    role: UserRole
    active: bool
    locale: UserLocale
    keyboard_shortcuts: bool


class MeRead(UserRead):
    """You, with your own settings (other people's aren't shared)."""

    notifications_off: list[NotificationKind]
    email_mentions: bool
    email_digest: bool
    # When the digest comes on workdays.
    digest_at: time
    github_login: str | None


class MeUpdate(BaseModel):
    """Only the fields that are sent are changed. `notifications_off` replaces the set of
    notification kinds you don't want; 409 `users_github_login_taken` when someone else
    has that GitHub name."""

    locale: UserLocale | None = None
    notifications_off: list[NotificationKind] | None = None
    email_mentions: bool | None = None
    email_digest: bool | None = None
    digest_at: ClockTime | None = None
    keyboard_shortcuts: bool | None = None
    # Your GitHub user name; null removes it.
    github_login: GithubLogin | None = None


class UserCreate(BaseModel):
    """Someone who may sign in with their Google account from now on."""

    email: UserEmail
    name: UserName
    role: UserRole = UserRole.MEMBER


class UserUpdate(BaseModel):
    """Only the fields that are sent are changed. `active: false` signs the person out
    everywhere and keeps them from signing in; their hours, tasks and comments stay."""

    name: UserName | None = None
    role: UserRole | None = None
    active: bool | None = None
