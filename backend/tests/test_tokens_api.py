from typing import Any

import httpx2
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.tokens import service
from kapok.tokens.models import ApiToken
from kapok.users.models import User

pytestmark = pytest.mark.anyio

Json = dict[str, Any]


async def create(client: httpx2.AsyncClient, name: str = "Laptop") -> Json:
    response = await client.post("/api/tokens", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


async def test_a_token_is_shown_once_and_stored_as_a_hash(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    created = await create(client, "  Claude Code  ")
    assert created["name"] == "Claude Code"
    assert created["token"].startswith("bnpm_")

    [listed] = (await client.get("/api/tokens")).json()
    assert listed["id"] == created["id"]
    assert "token" not in listed
    stored = await session.scalar(select(ApiToken.token_hash))
    assert stored == service.token_hash(created["token"])
    assert created["token"] not in stored


async def test_a_token_finds_its_active_owner_until_revoked(
    client: httpx2.AsyncClient, session: AsyncSession, user: User
) -> None:
    created = await create(client)
    assert await service.user_for_token(session, created["token"]) == user
    assert await service.user_for_token(session, "bnpm_wrong") is None
    [listed] = (await client.get("/api/tokens")).json()
    assert listed["last_used_at"] is not None

    user.active = False
    await session.commit()
    assert await service.user_for_token(session, created["token"]) is None
    user.active = True
    await session.commit()

    response = await client.patch(f"/api/tokens/{created['id']}", json={"archived": True})
    assert response.status_code == 200
    assert await service.user_for_token(session, created["token"]) is None
    assert (await client.get("/api/tokens")).json() == []
    # Revoked is for good.
    response = await client.patch(f"/api/tokens/{created['id']}", json={"archived": False})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "token_revoked"


async def test_only_your_own_tokens(
    client: httpx2.AsyncClient, session: AsyncSession, act_as: Any
) -> None:
    anna = User(email="anna@example.com", name="Anna")
    session.add(anna)
    await session.commit()
    with act_as(anna):
        annas = await create(client, "Annas")
    assert (await client.get("/api/tokens")).json() == []
    response = await client.patch(f"/api/tokens/{annas['id']}", json={"archived": True})
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "token_not_found"
