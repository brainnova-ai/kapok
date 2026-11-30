from collections.abc import Iterator

import pytest
from fastapi import HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.config import get_settings
from kapok.users.deps import get_current_user
from kapok.users.models import User, UserRole

pytestmark = pytest.mark.anyio

DEV_EMAIL = "dev@example.com"


def request() -> Request:
    """A request without a session cookie."""
    return Request({"type": "http", "method": "GET", "path": "/api/users/me", "headers": []})


@pytest.fixture(autouse=True)
def dev_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("ENV", "local")
    monkeypatch.setenv("DEV_USER_EMAIL", DEV_EMAIL)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


async def test_returns_seeded_dev_user(session: AsyncSession) -> None:
    session.add(User(email=DEV_EMAIL, name="Dev", role=UserRole.ADMIN))
    await session.commit()

    user = await get_current_user(request(), Response(), session)

    assert user.email == DEV_EMAIL
    assert user.role is UserRole.ADMIN


async def test_rejects_when_dev_user_missing(session: AsyncSession) -> None:
    with pytest.raises(HTTPException) as exc:
        await get_current_user(request(), Response(), session)

    assert exc.value.status_code == 401


async def test_rejects_inactive_dev_user(session: AsyncSession) -> None:
    session.add(User(email=DEV_EMAIL, name="Dev", active=False))
    await session.commit()

    with pytest.raises(HTTPException):
        await get_current_user(request(), Response(), session)


async def test_empty_dev_user_asks_to_sign_in(
    session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    # `DEV_USER_EMAIL=` in .env, to try the real sign-in locally.
    monkeypatch.setenv("DEV_USER_EMAIL", "")
    get_settings.cache_clear()

    with pytest.raises(HTTPException) as exc:
        await get_current_user(request(), Response(), session)

    assert exc.value.status_code == 401
    assert exc.value.detail == {"code": "auth_required"}


async def test_never_returns_dev_user_outside_local(
    session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    session.add(User(email=DEV_EMAIL, name="Dev"))
    await session.commit()
    monkeypatch.setenv("ENV", "test")
    get_settings.cache_clear()

    with pytest.raises(HTTPException) as exc:
        await get_current_user(request(), Response(), session)

    assert exc.value.status_code == 401


async def test_database_generates_uuidv7_and_timestamps(session: AsyncSession) -> None:
    user = User(email="new@example.com", name="New")
    session.add(user)
    await session.commit()
    await session.refresh(user)

    assert user.id.version == 7
    assert user.created_at.tzinfo is not None
