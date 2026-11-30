"""Create the local dev user and a few fake teammates (idempotent).

Usage: uv run python -m kapok.seed
"""

import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.config import get_settings
from kapok.db.session import get_engine, get_sessionmaker
from kapok.users.models import User, UserRole

# Fake teammates so assignee pickers and filters have more than one person locally.
# example.com is reserved for examples, so these addresses can never reach anyone.
TEAMMATES = [
    ("mia.muster@example.com", "Mia Muster"),
    ("jonas.beispiel@example.com", "Jonas Beispiel"),
    ("lea.probst@example.com", "Lea Probst"),
]


async def _ensure_user(session: AsyncSession, email: str, name: str, role: UserRole) -> None:
    if await session.scalar(select(User).where(User.email == email)) is None:
        session.add(User(email=email, name=name, role=role))
        print(f"Created {email}")
    else:
        print(f"{email} already exists")


async def seed() -> None:
    settings = get_settings()
    if settings.env != "local" or settings.dev_user_email is None:
        raise SystemExit("Seeding only runs with ENV=local and DEV_USER_EMAIL set.")

    async with get_sessionmaker()() as session:
        await _ensure_user(session, settings.dev_user_email, settings.dev_user_name, UserRole.ADMIN)
        for email, name in TEAMMATES:
            await _ensure_user(session, email, name, UserRole.MEMBER)
        await session.commit()

    await get_engine().dispose()


if __name__ == "__main__":
    # psycopg's async mode can't use Windows' default ProactorEventLoop.
    asyncio.run(seed(), loop_factory=asyncio.SelectorEventLoop)
