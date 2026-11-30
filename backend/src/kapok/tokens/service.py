import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.errors import api_error
from kapok.tokens.models import ApiToken
from kapok.tokens.schemas import ApiTokenCreate, ApiTokenUpdate
from kapok.users.models import User

NOT_FOUND = "token_not_found"
REVOKED = "token_revoked"
PREFIX = "bnpm_"
# `last_used_at` is written at most this often, so every Claude request isn't also a write.
USE_PRECISION = timedelta(minutes=1)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def list_tokens(session: AsyncSession, user: User) -> list[ApiToken]:
    """Your tokens that still work, newest first."""
    return list(
        await session.scalars(
            select(ApiToken)
            .where(ApiToken.user_id == user.id, ApiToken.archived_at.is_(None))
            .order_by(ApiToken.created_at.desc())
        )
    )


async def create_token(
    session: AsyncSession, data: ApiTokenCreate, user: User
) -> tuple[ApiToken, str]:
    """A new token for you; returns it with its secret, which only the caller sees."""
    secret = PREFIX + secrets.token_urlsafe(32)
    token = ApiToken(user_id=user.id, name=data.name, token_hash=token_hash(secret))
    session.add(token)
    await session.commit()
    return token, secret


async def update_token(
    session: AsyncSession, token_id: uuid.UUID, data: ApiTokenUpdate, user: User
) -> ApiToken:
    """Revokes one of your tokens. Someone else's is not found."""
    token = await session.get(ApiToken, token_id)
    if token is None or token.user_id != user.id:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    if not data.archived:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, REVOKED)
    token.archived_at = token.archived_at or datetime.now(UTC)
    await session.commit()
    return token


async def user_for_token(session: AsyncSession, secret: str) -> User | None:
    """The active person a token that still works belongs to, or None. Notes the use. A
    signed-in connection's access token works until it runs out (oauth/)."""
    now = datetime.now(UTC)
    found = await session.execute(
        select(ApiToken, User)
        .join(User, User.id == ApiToken.user_id)
        .where(
            ApiToken.token_hash == token_hash(secret),
            ApiToken.archived_at.is_(None),
            or_(ApiToken.expires_at.is_(None), ApiToken.expires_at > now),
            User.active,
        )
    )
    row = found.first()
    if row is None:
        return None
    token, user = row
    if token.last_used_at is None or now - token.last_used_at >= USE_PRECISION:
        token.last_used_at = now
        await session.commit()
    return user
