from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager

import httpx2
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.auth.service import start_session, user_for_session
from kapok.config import get_settings
from kapok.users.models import User, UserRole

pytestmark = pytest.mark.anyio

type ActAs = Callable[[User], AbstractContextManager[None]]


async def test_me_defaults_to_german(client: httpx2.AsyncClient, user: User) -> None:
    response = await client.get("/api/users/me")

    assert response.status_code == 200
    assert response.json()["id"] == str(user.id)
    assert response.json()["locale"] == "de"


async def test_locale_can_be_changed(client: httpx2.AsyncClient) -> None:
    response = await client.patch("/api/users/me", json={"locale": "en"})

    assert response.json()["locale"] == "en"
    assert (await client.get("/api/users/me")).json()["locale"] == "en"


async def test_unknown_locale_is_rejected(client: httpx2.AsyncClient) -> None:
    response = await client.patch("/api/users/me", json={"locale": "fr"})

    assert response.status_code == 422


async def test_list_shows_active_users_by_name(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    session.add_all(
        [
            User(email="anna@example.com", name="anna"),
            User(email="ben@example.com", name="Ben", active=False),
        ]
    )
    await session.commit()

    response = await client.get("/api/users")

    assert [u["name"] for u in response.json()] == ["anna", "Tester"]


async def test_keyboard_shortcuts_are_off_until_turned_on(client: httpx2.AsyncClient) -> None:
    assert (await client.get("/api/users/me")).json()["keyboard_shortcuts"] is False

    response = await client.patch("/api/users/me", json={"keyboard_shortcuts": True})
    assert response.status_code == 200, response.text
    assert (await client.get("/api/users/me")).json()["keyboard_shortcuts"] is True
    # Changing the language leaves the shortcuts as they are.
    await client.patch("/api/users/me", json={"locale": "en"})
    assert (await client.get("/api/users/me")).json()["keyboard_shortcuts"] is True


async def test_list_can_include_people_who_have_left(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    session.add(User(email="ben@example.com", name="Ben", active=False))
    await session.commit()

    response = await client.get("/api/users", params={"include_inactive": True})

    assert [(u["name"], u["active"]) for u in response.json()] == [
        ("Ben", False),
        ("Tester", True),
    ]


@pytest.fixture(autouse=True)
def team_domain(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """The team's Google Workspace: only its addresses can be added."""
    monkeypatch.setenv("GOOGLE_DOMAIN", "example.com")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
async def anna(session: AsyncSession) -> User:
    anna = User(email="anna@example.com", name="Anna")  # a member
    session.add(anna)
    await session.commit()
    return anna


async def test_admins_add_people_who_may_sign_in(
    client: httpx2.AsyncClient, session: AsyncSession
) -> None:
    response = await client.post(
        "/api/users", json={"email": " Ben.Neu@Example.com ", "name": " Ben Neu "}
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["email"], body["name"], body["role"], body["active"]) == (
        "ben.neu@example.com",
        "Ben Neu",
        "member",
        True,
    )
    stored = await session.scalar(select(User).where(User.email == "ben.neu@example.com"))
    assert stored is not None


async def test_an_address_is_added_once(client: httpx2.AsyncClient, anna: User) -> None:
    response = await client.post(
        "/api/users", json={"email": "ANNA@example.com", "name": "Anna 2", "role": "admin"}
    )

    assert (response.status_code, response.json()["detail"]["code"]) == (
        409,
        "users_email_taken",
    )


@pytest.mark.parametrize("email", ["ben@gmail.com", "ben@example.com.evil.example", "ben"])
async def test_only_the_teams_google_accounts(
    client: httpx2.AsyncClient, session: AsyncSession, email: str
) -> None:
    response = await client.post("/api/users", json={"email": email, "name": "Ben"})

    assert response.status_code == 422
    count = await session.scalar(select(func.count()).select_from(User))
    assert count == 1  # only the test's own user


async def test_any_address_without_a_domain(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Local development: no Google sign-in, so no Workspace to check against.
    monkeypatch.setenv("GOOGLE_DOMAIN", "")  # empty counts as not set, over any .env
    get_settings.cache_clear()

    response = await client.post("/api/users", json={"email": "ben@gmail.com", "name": "Ben"})

    assert response.status_code == 201, response.text


async def test_members_cant_manage_people(
    client: httpx2.AsyncClient, user: User, anna: User, act_as: ActAs
) -> None:
    with act_as(anna):
        responses = [
            await client.post("/api/users", json={"email": "ben@example.com", "name": "Ben"}),
            await client.patch(f"/api/users/{user.id}", json={"role": "member"}),
        ]

    assert [(r.status_code, r.json()["detail"]["code"]) for r in responses] == [
        (403, "admin_required")
    ] * 2


async def test_admins_change_names_and_roles(client: httpx2.AsyncClient, anna: User) -> None:
    response = await client.patch(
        f"/api/users/{anna.id}", json={"name": "Anna Schmidt", "role": "admin"}
    )

    assert response.status_code == 200, response.text
    assert (response.json()["name"], response.json()["role"]) == ("Anna Schmidt", "admin")


async def test_deactivating_signs_out_and_keeps_out(
    client: httpx2.AsyncClient, session: AsyncSession, anna: User
) -> None:
    secret = await start_session(session, anna)
    await session.commit()

    response = await client.patch(f"/api/users/{anna.id}", json={"active": False})

    assert response.status_code == 200, response.text
    assert response.json()["active"] is False
    assert await user_for_session(session, secret) is None
    # Their name stays in the list of everyone (past hours, comments), not among the active.
    active = (await client.get("/api/users")).json()
    assert "Anna" not in [u["name"] for u in active]

    # Back again: active, with no old browser signed in.
    response = await client.patch(f"/api/users/{anna.id}", json={"active": True})
    assert response.json()["active"] is True
    assert await user_for_session(session, secret) is None


@pytest.mark.parametrize("change", [{"role": "member"}, {"active": False}])
async def test_nobody_changes_their_own_role_or_access(
    client: httpx2.AsyncClient, user: User, change: dict[str, object]
) -> None:
    response = await client.patch(f"/api/users/{user.id}", json=change)

    assert (response.status_code, response.json()["detail"]["code"]) == (
        409,
        "users_change_self",
    )
    assert user.role is UserRole.ADMIN
    assert user.active


async def test_own_name_and_unchanged_fields_are_fine(
    client: httpx2.AsyncClient, user: User
) -> None:
    response = await client.patch(
        f"/api/users/{user.id}", json={"name": "Tester Two", "role": "admin", "active": True}
    )

    assert response.status_code == 200, response.text
    assert response.json()["name"] == "Tester Two"


async def test_unknown_person(client: httpx2.AsyncClient) -> None:
    response = await client.patch(
        "/api/users/0190a0b0-0000-7000-8000-000000000000", json={"name": "Niemand"}
    )

    assert (response.status_code, response.json()["detail"]["code"]) == (
        404,
        "users_not_found",
    )
