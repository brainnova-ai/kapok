from collections.abc import AsyncIterator

import httpx2
import psycopg
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from kapok.db.session import get_session
from kapok.main import create_app

pytestmark = pytest.mark.anyio


async def test_health_returns_ok(client: httpx2.AsyncClient) -> None:
    response = await client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_health_fails_when_the_database_is_unreachable() -> None:
    async def refuse() -> psycopg.AsyncConnection[tuple[object, ...]]:
        raise psycopg.OperationalError("connection refused")

    engine = create_async_engine("postgresql+psycopg://", async_creator=refuse, poolclass=NullPool)

    async def unreachable_session() -> AsyncIterator[AsyncSession]:
        async with AsyncSession(engine) as session:
            yield session

    app = create_app()
    app.dependency_overrides[get_session] = unreachable_session
    transport = httpx2.ASGITransport(app=app)
    async with httpx2.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/health")

    assert response.status_code == 503
    assert response.json() == {"detail": {"code": "health_database_unavailable"}}
    await engine.dispose()
