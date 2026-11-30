"""Let someone sign in: only people with an account here get in with Google (idempotent).

Usage: uv run python -m kapok.add_user <email> "<name>" [--admin]
In production: see deploy/README.md.
"""

import argparse
import asyncio

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.auth.service import end_sessions_of
from kapok.db.session import get_engine, get_sessionmaker
from kapok.users.models import User, UserRole


async def add_user(session: AsyncSession, email: str, name: str, *, admin: bool) -> str:
    """Adds the person, or lets them back in; returns what happened."""
    existing = await session.scalar(select(User).where(func.lower(User.email) == email.lower()))
    if existing is not None and not existing.active:
        existing.active = True
        # A browser still signed in from before gets no way back in without Google.
        await end_sessions_of(session, existing)
        await session.commit()
        return f"Reactivated {existing.email} ({existing.role.value})"
    if existing is not None:
        return f"{existing.email} already exists ({existing.role.value})"
    role = UserRole.ADMIN if admin else UserRole.MEMBER
    session.add(User(email=email, name=name, role=role))
    await session.commit()
    return f"Created {email} ({role.value})"


async def run(email: str, name: str, *, admin: bool) -> None:
    async with get_sessionmaker()() as session:
        print(await add_user(session, email, name, admin=admin))
    await get_engine().dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Let someone sign in with Google.")
    parser.add_argument("email")
    parser.add_argument("name")
    parser.add_argument("--admin", action="store_true", help="may see internal costs")
    args = parser.parse_args()
    # psycopg's async mode can't use Windows' default ProactorEventLoop.
    asyncio.run(
        run(args.email.strip(), args.name.strip(), admin=args.admin),
        loop_factory=asyncio.SelectorEventLoop,
    )


if __name__ == "__main__":
    main()
