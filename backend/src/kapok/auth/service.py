import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.auth.google import GoogleAccount
from kapok.auth.models import UserSession
from kapok.tokens.service import token_hash
from kapok.users.models import User

# Error codes of a sign-in that didn't work; the callback sends them to the UI.
CANCELLED = "auth_cancelled"
FAILED = "auth_failed"
WRONG_DOMAIN = "auth_domain"
UNKNOWN_USER = "auth_unknown_user"

# How long a session lasts without being used.
LIFETIME = timedelta(days=30)
# `expires_at` moves forward at most this often, so not every request is also a write.
EXTEND_PRECISION = timedelta(days=1)


class SignInError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


async def user_for_account(session: AsyncSession, account: GoogleAccount, domain: str) -> User:
    """The active person a Google account of the team's Workspace belongs to. Only people
    an admin added (the People page, or `python -m kapok.add_user`) get in."""
    if not account.email_verified or account.domain != domain:
        raise SignInError(WRONG_DOMAIN)
    user = await session.scalar(select(User).where(func.lower(User.email) == account.email.lower()))
    if user is None or not user.active:
        raise SignInError(UNKNOWN_USER)
    if account.picture is not None and user.avatar_url != account.picture:
        user.avatar_url = account.picture
    return user


async def start_session(session: AsyncSession, user: User) -> str:
    """A new session for `user`; returns its secret for the cookie. Clears out the
    sessions that ran out on the way."""
    now = datetime.now(UTC)
    await session.execute(delete(UserSession).where(UserSession.expires_at <= now))
    secret = secrets.token_urlsafe(32)
    session.add(
        UserSession(user_id=user.id, token_hash=token_hash(secret), expires_at=now + LIFETIME)
    )
    await session.commit()
    return secret


async def user_for_session(session: AsyncSession, secret: str) -> tuple[User, bool] | None:
    """The active person a session that hasn't run out belongs to, and whether its end
    moved forward (then the cookie's should too); None without one."""
    now = datetime.now(UTC)
    found = await session.execute(
        select(UserSession, User)
        .join(User, User.id == UserSession.user_id)
        .where(
            UserSession.token_hash == token_hash(secret),
            UserSession.expires_at > now,
            User.active,
        )
    )
    row = found.first()
    if row is None:
        return None
    user_session, user = row
    if now + LIFETIME - user_session.expires_at < EXTEND_PRECISION:
        return user, False
    user_session.expires_at = now + LIFETIME
    await session.commit()
    return user, True


async def end_sessions_of(session: AsyncSession, user: User) -> None:
    """Signs `user` out everywhere (when they're let back in, no old browser should be)."""
    await session.execute(delete(UserSession).where(UserSession.user_id == user.id))


async def end_session(session: AsyncSession, secret: str) -> None:
    await session.execute(delete(UserSession).where(UserSession.token_hash == token_hash(secret)))
    await session.commit()
