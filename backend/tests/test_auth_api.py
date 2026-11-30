"""Signing in with Google, with Google's side faked: the token exchange returns an ID
token signed by a test key, which the real verification checks."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx2
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import Headers

from kapok.add_user import add_user
from kapok.auth import google
from kapok.auth import service as auth
from kapok.auth.models import UserSession
from kapok.auth.origin import is_foreign_change
from kapok.config import get_settings
from kapok.users.deps import get_current_user
from kapok.users.models import User

pytestmark = pytest.mark.anyio

CLIENT_ID = "client-id.apps.googleusercontent.com"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture(autouse=True)
def real_sign_in(app: FastAPI, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Requests run as whoever signed in (no dev user), Google's keys are the test key."""
    app.dependency_overrides.pop(get_current_user)
    monkeypatch.setenv("ENV", "test")
    monkeypatch.setenv("PUBLIC_URL", "http://test")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CLIENT_ID)
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "secret")
    monkeypatch.setenv("GOOGLE_DOMAIN", "example.com")

    async def signing_key(_id_token: str) -> Any:
        return KEY.public_key()

    monkeypatch.setattr(google, "signing_key", signing_key)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def id_token(**claims: Any) -> str:
    now = datetime.now(UTC)
    payload = {
        "iss": "https://accounts.google.com",
        "aud": CLIENT_ID,
        "sub": "1234567890",
        "email": "tester@example.com",
        "email_verified": True,
        "hd": "example.com",
        "picture": "https://lh3.googleusercontent.com/a/tester",
        "iat": now,
        "exp": now + timedelta(hours=1),
        **claims,
    }
    return jwt.encode({k: v for k, v in payload.items() if v is not None}, KEY, algorithm="RS256")


async def sign_in(
    client: httpx2.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    next_path: str = "/",
    **claims: Any,
) -> httpx2.Response:
    """Goes through the whole sign-in; returns the callback's response."""
    start = await client.get("/api/auth/login", params={"next": next_path})
    assert start.status_code == 303
    url = urlsplit(start.headers["location"])
    assert f"{url.scheme}://{url.netloc}{url.path}" == google.AUTHORIZE_URL
    query = {key: values[0] for key, values in parse_qs(url.query).items()}
    assert query["redirect_uri"] == "http://test/api/auth/callback"
    assert query["hd"] == "example.com"
    assert query["code_challenge_method"] == "S256"

    async def exchange_code(**kwargs: str) -> str:
        assert kwargs["code"] == "the-code"
        assert google.code_challenge(kwargs["verifier"]) == query["code_challenge"]
        return id_token(**{"nonce": query["nonce"], **claims})

    monkeypatch.setattr(google, "exchange_code", exchange_code)
    return await client.get(
        "/api/auth/callback", params={"code": "the-code", "state": query["state"]}
    )


def refused_with(response: httpx2.Response) -> str | None:
    assert response.status_code == 303
    assert "session" not in response.cookies
    return parse_qs(urlsplit(response.headers["location"]).query)["sign_in_error"][0]


async def test_signing_in_starts_a_session(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, session: AsyncSession, user: User
) -> None:
    assert (await client.get("/api/users/me")).json() == {"detail": {"code": "auth_required"}}

    done = await sign_in(client, monkeypatch, "/tasks/WEB-1?tab=time")

    assert done.status_code == 303
    assert done.headers["location"] == "/tasks/WEB-1?tab=time"
    me = await client.get("/api/users/me")
    assert me.status_code == 200, me.text
    assert me.json()["email"] == user.email
    assert me.json()["avatar_url"] == "https://lh3.googleusercontent.com/a/tester"
    stored = await session.scalar(select(UserSession.token_hash))
    assert stored is not None
    assert done.cookies["session"] not in stored


async def test_the_email_is_matched_ignoring_case(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    await sign_in(client, monkeypatch, email="Tester@Example.com")
    assert (await client.get("/api/users/me")).json()["id"] == str(user.id)


OTHER_SITES = [
    "//evil.example/",
    "/\\evil.example",
    "https://evil.example",
    # Browsers and urlsplit drop the tab, which would leave //evil.example.
    "/\t/evil.example",
]


@pytest.mark.parametrize("next_path", OTHER_SITES)
async def test_only_returns_to_pages_of_the_app(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User, next_path: str
) -> None:
    done = await sign_in(client, monkeypatch, next_path)
    assert done.headers["location"] == "/"


@pytest.mark.parametrize("next_path", OTHER_SITES)
async def test_a_refused_sign_in_only_returns_to_pages_of_the_app(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User, next_path: str
) -> None:
    done = await sign_in(client, monkeypatch, next_path, hd="gmail.com")
    assert done.headers["location"] == "/?sign_in_error=auth_domain"


@pytest.mark.parametrize(
    ("claims", "code"),
    [
        ({"hd": "gmail.com"}, "auth_domain"),
        ({"hd": None}, "auth_domain"),
        ({"email_verified": False}, "auth_domain"),
        ({"email": "stranger@example.com"}, "auth_unknown_user"),
        ({"aud": "someone-elses-app"}, "auth_failed"),
        ({"iss": "https://evil.example"}, "auth_failed"),
        ({"nonce": "another-sign-in"}, "auth_failed"),
        ({"exp": datetime.now(UTC) - timedelta(hours=1)}, "auth_failed"),
    ],
)
async def test_refuses_accounts_google_doesnt_vouch_for(
    client: httpx2.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    user: User,
    claims: dict[str, Any],
    code: str,
) -> None:
    assert refused_with(await sign_in(client, monkeypatch, **claims)) == code
    assert (await client.get("/api/users/me")).status_code == 401


async def test_a_refused_sign_in_returns_to_the_page(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    done = await sign_in(client, monkeypatch, "/tasks/WEB-1?tab=time#c1", hd="gmail.com")
    assert done.headers["location"] == "/tasks/WEB-1?tab=time&sign_in_error=auth_domain#c1"


async def test_signing_in_again_ends_the_previous_session(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, session: AsyncSession, user: User
) -> None:
    await sign_in(client, monkeypatch)
    previous = client.cookies["session"]
    await sign_in(client, monkeypatch)

    assert len((await session.scalars(select(UserSession))).all()) == 1
    client.cookies.clear()
    client.cookies.set("session", previous)
    assert (await client.get("/api/users/me")).status_code == 401


async def test_using_the_session_renews_the_cookie_once_a_day(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, session: AsyncSession, user: User
) -> None:
    secret = (await sign_in(client, monkeypatch)).cookies["session"]
    # Just signed in: nothing to renew yet.
    assert "set-cookie" not in (await client.get("/api/users/me")).headers

    stored = await session.scalar(select(UserSession))
    assert stored is not None
    stored.expires_at = datetime.now(UTC) + timedelta(days=2)
    await session.commit()
    me = await client.get("/api/users/me")
    assert me.cookies["session"] == secret
    assert f"Max-Age={int(auth.LIFETIME.total_seconds())}" in me.headers["set-cookie"]
    assert "set-cookie" not in (await client.get("/api/users/me")).headers


async def test_refuses_people_who_left(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, session: AsyncSession, user: User
) -> None:
    await sign_in(client, monkeypatch)
    user.active = False
    await session.commit()

    assert (await client.get("/api/users/me")).status_code == 401
    assert refused_with(await sign_in(client, monkeypatch)) == "auth_unknown_user"


async def test_refuses_a_callback_from_another_sign_in(
    client: httpx2.AsyncClient, user: User
) -> None:
    await client.get("/api/auth/login")
    callback = await client.get("/api/auth/callback", params={"code": "c", "state": "forged"})
    assert refused_with(callback) == "auth_failed"
    # Without the cookie of a started sign-in.
    client.cookies.clear()
    callback = await client.get("/api/auth/callback", params={"code": "c", "state": "forged"})
    assert refused_with(callback) == "auth_failed"


async def test_refuses_a_state_that_isnt_ascii(client: httpx2.AsyncClient, user: User) -> None:
    await client.get("/api/auth/login")
    callback = await client.get("/api/auth/callback", params={"code": "c", "state": "ä"})
    assert refused_with(callback) == "auth_failed"


async def test_cancelling_at_google(client: httpx2.AsyncClient) -> None:
    await client.get("/api/auth/login")
    callback = await client.get("/api/auth/callback", params={"error": "access_denied"})
    assert refused_with(callback) == "auth_cancelled"


async def test_signing_out_ends_the_session(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, session: AsyncSession, user: User
) -> None:
    await sign_in(client, monkeypatch)
    secret = client.cookies["session"]

    assert (await client.post("/api/auth/logout")).status_code == 204

    assert await session.scalar(select(UserSession)) is None
    client.cookies.set("session", secret)
    assert (await client.get("/api/users/me")).status_code == 401


async def test_other_sites_cant_sign_you_out(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    await sign_in(client, monkeypatch)
    foreign = await client.post("/api/auth/logout", headers={"origin": "https://www.example.com"})
    assert foreign.status_code == 403
    assert (await client.get("/api/users/me")).status_code == 200


async def test_other_sites_cant_change_anything(
    client: httpx2.AsyncClient, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    await sign_in(client, monkeypatch)
    foreign = {"origin": "https://www.example.com"}

    refused = await client.post("/api/customers", json={"name": "ACME"}, headers=foreign)
    assert refused.status_code == 403
    assert refused.json() == {"detail": {"code": "auth_origin_invalid"}}
    # Reading is harmless; the app's own pages and requests without an Origin may change.
    assert (await client.get("/api/customers", headers=foreign)).status_code == 200
    own = await client.post(
        "/api/customers", json={"name": "ACME"}, headers={"origin": "http://test"}
    )
    assert own.status_code == 201, own.text
    assert (await client.post("/api/customers", json={"name": "Beta"})).status_code == 201


async def test_a_session_runs_out_unless_used(session: AsyncSession, user: User) -> None:
    secret = await auth.start_session(session, user)
    stored = await session.scalar(select(UserSession))
    assert stored is not None

    stored.expires_at = datetime.now(UTC) + timedelta(days=2)
    await session.commit()
    assert await auth.user_for_session(session, secret) == (user, True)
    assert stored.expires_at > datetime.now(UTC) + auth.LIFETIME - timedelta(minutes=1)
    assert await auth.user_for_session(session, secret) == (user, False)

    stored.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await session.commit()
    assert await auth.user_for_session(session, secret) is None
    # The next sign-in clears it out.
    await auth.start_session(session, user)
    assert len((await session.scalars(select(UserSession))).all()) == 1


async def test_letting_someone_back_in_signs_out_their_old_browsers(
    session: AsyncSession, user: User
) -> None:
    secret = await auth.start_session(session, user)
    user.active = False
    await session.commit()

    message = await add_user(session, "Tester@example.com", "Tester", admin=False)

    assert message == "Reactivated tester@example.com (admin)"
    assert user.active
    assert await auth.user_for_session(session, secret) is None


@pytest.mark.parametrize(
    ("method", "path", "origin", "refused"),
    [
        ("POST", "/api/customers", "https://www.example.com", True),
        ("PATCH", "/api/tasks/x", "https://kapok.example.com.evil.example", True),
        ("POST", "/api/customers", "https://kapok.example.com", False),
        ("POST", "/api/customers", None, False),
        ("GET", "/api/customers", "https://www.example.com", False),
        # Claude's endpoint checks its own hosts; pages outside /api are no API.
        ("POST", "/api/mcp/", "https://claude.ai", False),
        ("POST", "/somewhere", "https://www.example.com", False),
    ],
)
async def test_which_changes_count_as_foreign(
    method: str, path: str, origin: str | None, refused: bool
) -> None:
    headers = {"host": "kapok.example.com"} | ({"origin": origin} if origin else {})
    assert is_foreign_change(method, path, Headers(headers)) is refused
