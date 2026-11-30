import uuid

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.auth.service import end_sessions_of
from kapok.errors import api_error
from kapok.users.models import User, UserRole
from kapok.users.schemas import MeUpdate, UserCreate, UserUpdate

EMAIL_TAKEN = "users_email_taken"
WRONG_DOMAIN = "users_email_domain"
NOT_FOUND = "users_not_found"
CHANGES_SELF = "users_change_self"
GITHUB_LOGIN_TAKEN = "users_github_login_taken"


async def list_users(session: AsyncSession, *, include_inactive: bool = False) -> list[User]:
    query = select(User).order_by(func.lower(User.name))
    if not include_inactive:
        query = query.where(User.active)
    return list(await session.scalars(query))


async def update_me(session: AsyncSession, user: User, data: MeUpdate) -> User:
    if data.locale is not None:
        user.locale = data.locale
    if data.notifications_off is not None:
        user.notifications_off = sorted(set(data.notifications_off))
    if data.email_mentions is not None:
        user.email_mentions = data.email_mentions
    if data.email_digest is not None:
        user.email_digest = data.email_digest
    if data.digest_at is not None:
        user.digest_at = data.digest_at
    if data.keyboard_shortcuts is not None:
        user.keyboard_shortcuts = data.keyboard_shortcuts
    if "github_login" in data.model_fields_set:
        taken = data.github_login is not None and await session.scalar(
            select(User.id).where(User.github_login == data.github_login, User.id != user.id)
        )
        if taken:
            raise api_error(status.HTTP_409_CONFLICT, GITHUB_LOGIN_TAKEN)
        user.github_login = data.github_login
    await session.commit()
    await session.refresh(user)
    return user


async def create_user(session: AsyncSession, data: UserCreate, *, domain: str | None) -> User:
    """Lets someone sign in: only Google accounts of the team's Workspace (`domain`; any
    address without one, as in local development) can, and an address can be added once
    (someone who left is let back in with `update_user`)."""
    if domain is not None and data.email.rpartition("@")[2] != domain.lower():
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, WRONG_DOMAIN)
    taken = await session.scalar(select(User.id).where(func.lower(User.email) == data.email))
    if taken is not None:
        raise api_error(status.HTTP_409_CONFLICT, EMAIL_TAKEN)
    user = User(email=data.email, name=data.name, role=data.role)
    session.add(user)
    try:
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        raise api_error(status.HTTP_409_CONFLICT, EMAIL_TAKEN) from error
    await session.refresh(user)
    return user


async def update_user(
    session: AsyncSession, actor: User, user_id: uuid.UUID, data: UserUpdate
) -> User:
    """Name, role and access of someone (an admin's job). Nobody changes their own role or
    access, so there is always an admin left."""
    user = await session.get(User, user_id)
    if user is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    changes_access = (data.role is not None and data.role != user.role) or (
        data.active is not None and data.active != user.active
    )
    if user.id == actor.id and changes_access:
        raise api_error(status.HTTP_409_CONFLICT, CHANGES_SELF)
    if data.name is not None:
        user.name = data.name
    if data.role is not None:
        user.role = data.role
    if data.active is not None and data.active != user.active:
        user.active = data.active
        # Leaving ends every session at once; coming back starts without any old browser.
        await end_sessions_of(session, user)
    await session.commit()
    await session.refresh(user)
    return user


async def resolve_owner(
    session: AsyncSession,
    actor: User,
    user_id: uuid.UUID | None,
    *,
    forbidden: str,
    invalid: str,
) -> uuid.UUID:
    """Who a new record belongs to: you by default; someone else needs an admin and an
    active person (403 `forbidden`, 422 `invalid`, the caller's error codes)."""
    if user_id is None or user_id == actor.id:
        return actor.id
    check_owner_or_admin(actor, user_id, forbidden=forbidden)
    owner = await session.get(User, user_id)
    if owner is None or not owner.active:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, invalid)
    return owner.id


def check_owner_or_admin(actor: User, owner_id: uuid.UUID, *, forbidden: str) -> None:
    """Changing someone's existing record: your own, or anyone's as an admin (also when
    that person has left meanwhile)."""
    if owner_id != actor.id and actor.role != UserRole.ADMIN:
        raise api_error(status.HTTP_403_FORBIDDEN, forbidden)
