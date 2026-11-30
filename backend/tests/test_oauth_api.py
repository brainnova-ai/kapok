"""Signing in from Claude: discovery, registration, the authorization page's endpoints,
the token endpoint (PKCE, refresh rotation) and using the tokens on the MCP endpoint."""

import base64
import hashlib
import secrets
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx2
import pytest
from fastapi import FastAPI

pytestmark = [pytest.mark.anyio, pytest.mark.fresh_app]  # starts Claude's endpoint

Json = dict[str, Any]

CLAUDE_AI = "https://claude.ai/api/mcp/auth_callback"
RESOURCE = "http://localhost:5173/api/mcp"
MCP_LIST: Json = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
MCP_HEADERS = {"Accept": "application/json, text/event-stream"}


def pkce() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode()).digest()
    return verifier, base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


@pytest.fixture
async def mcp(app: FastAPI) -> AsyncIterator[httpx2.AsyncClient]:
    """A client for the MCP endpoint and the unauthenticated OAuth endpoints, like Claude's
    servers (no session)."""
    transport = httpx2.ASGITransport(app=app)
    async with (
        app.state.mcp.session_manager.run(),
        httpx2.AsyncClient(transport=transport, base_url="http://localhost") as client,
    ):
        yield client


async def register(mcp: httpx2.AsyncClient, *redirects: str) -> Json:
    response = await mcp.post(
        "/api/oauth/register",
        json={
            "client_name": "Claude",
            "redirect_uris": list(redirects or [CLAUDE_AI]),
            "grant_types": ["authorization_code", "refresh_token"],
            "token_endpoint_auth_method": "none",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def authorization(client: Json, challenge: str, **extra: str) -> Json:
    return {
        "client_id": client["client_id"],
        "redirect_uri": CLAUDE_AI,
        "response_type": "code",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": "xyz",
        "scope": "kapok",
        "resource": RESOURCE,
        **extra,
    }


async def allow(client: httpx2.AsyncClient, request: Json) -> dict[str, list[str]]:
    """The person allows on the authorization page; the answer's query."""
    response = await client.post("/api/oauth/authorize", json={**request, "allow": True})
    assert response.status_code == 200, response.text
    url = urlsplit(str(response.json()["redirect_to"]))
    assert f"{url.scheme}://{url.netloc}{url.path}" == request["redirect_uri"]
    return parse_qs(url.query)


async def token(mcp: httpx2.AsyncClient, **form: str) -> httpx2.Response:
    return await mcp.post("/api/oauth/token", data={"resource": RESOURCE, **form})


async def test_claude_finds_out_how_to_sign_in(mcp: httpx2.AsyncClient) -> None:
    response = await mcp.post("/api/mcp/", json=MCP_LIST, headers=MCP_HEADERS)
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == (
        'Bearer resource_metadata="http://localhost:5173/.well-known/'
        'oauth-protected-resource/api/mcp/"'
    )
    # The address without its slash works too, and its metadata names that address.
    response = await mcp.post("/api/mcp", json=MCP_LIST, headers=MCP_HEADERS)
    assert response.status_code == 401
    assert 'oauth-protected-resource/api/mcp"' in response.headers["www-authenticate"]

    with_slash = (await mcp.get("/.well-known/oauth-protected-resource/api/mcp/")).json()
    assert with_slash["resource"] == "http://localhost:5173/api/mcp/"
    assert with_slash["authorization_servers"] == ["http://localhost:5173"]
    without = (await mcp.get("/.well-known/oauth-protected-resource/api/mcp")).json()
    assert without["resource"] == RESOURCE
    root = (await mcp.get("/.well-known/oauth-protected-resource")).json()
    assert root["resource"] == "http://localhost:5173/api/mcp/"

    server = (await mcp.get("/.well-known/oauth-authorization-server")).json()
    assert server["issuer"] == "http://localhost:5173"
    assert server["authorization_endpoint"] == "http://localhost:5173/oauth/authorize"
    assert server["token_endpoint"] == "http://localhost:5173/api/oauth/token"
    assert server["code_challenge_methods_supported"] == ["S256"]
    assert server["token_endpoint_auth_methods_supported"] == ["none"]


async def test_only_claudes_redirects_can_register(mcp: httpx2.AsyncClient) -> None:
    for redirects in (
        ["https://evil.example/callback"],
        ["http://claude.ai/api/mcp/auth_callback"],
        ["http://localhost:3118/other"],
        [],
    ):
        response = await mcp.post(
            "/api/oauth/register", json={"client_name": "X", "redirect_uris": redirects}
        )
        assert response.status_code == 400, redirects
        assert response.json()["error"] == "invalid_redirect_uri"
    client = await register(mcp, CLAUDE_AI, "http://localhost/callback")
    assert client["token_endpoint_auth_method"] == "none"
    assert client["client_id"].startswith("kapok_")


async def test_signing_in_from_claude(client: httpx2.AsyncClient, mcp: httpx2.AsyncClient) -> None:
    registered = await register(mcp)
    verifier, challenge = pkce()
    request = authorization(registered, challenge)

    info = await client.get("/api/oauth/authorize", params=request)
    assert info.json() == {"client_name": "Claude", "redirect_host": "claude.ai"}
    answer = await allow(client, request)
    assert answer["state"] == ["xyz"]
    assert answer["iss"] == ["http://localhost:5173"]
    code = answer["code"][0]

    # The wrong verifier is refused, and doesn't spend the code.
    wrong = await token(
        mcp,
        grant_type="authorization_code",
        code=code,
        client_id=registered["client_id"],
        redirect_uri=CLAUDE_AI,
        code_verifier=pkce()[0],
    )
    assert (wrong.status_code, wrong.json()["error"]) == (400, "invalid_grant")

    issued = await token(
        mcp,
        grant_type="authorization_code",
        code=code,
        client_id=registered["client_id"],
        redirect_uri=CLAUDE_AI,
        code_verifier=verifier,
    )
    assert issued.status_code == 200, issued.text
    tokens = issued.json()
    assert tokens["token_type"] == "Bearer"
    assert tokens["expires_in"] == 3600
    assert issued.headers["cache-control"] == "no-store"

    # A code works once.
    again = await token(
        mcp,
        grant_type="authorization_code",
        code=code,
        client_id=registered["client_id"],
        redirect_uri=CLAUDE_AI,
        code_verifier=verifier,
    )
    assert again.json()["error"] == "invalid_grant"

    working = {**MCP_HEADERS, "Authorization": f"Bearer {tokens['access_token']}"}
    response = await mcp.post("/api/mcp/", json=MCP_LIST, headers=working)
    assert response.status_code == 200, response.text
    assert "log_time" in response.text

    # The connection is one of the person's tokens.
    listed = (await client.get("/api/tokens")).json()
    assert [entry["name"] for entry in listed] == ["Claude"]

    # Refreshing gives new tokens; the old ones stop working.
    refreshed = await token(
        mcp,
        grant_type="refresh_token",
        refresh_token=tokens["refresh_token"],
        client_id=registered["client_id"],
    )
    assert refreshed.status_code == 200, refreshed.text
    new = refreshed.json()
    assert new["refresh_token"] != tokens["refresh_token"]
    assert (await mcp.post("/api/mcp/", json=MCP_LIST, headers=working)).status_code == 401
    reused = await token(
        mcp,
        grant_type="refresh_token",
        refresh_token=tokens["refresh_token"],
        client_id=registered["client_id"],
    )
    assert reused.json()["error"] == "invalid_grant"
    fresh = {**MCP_HEADERS, "Authorization": f"Bearer {new['access_token']}"}
    assert (await mcp.post("/api/mcp/", json=MCP_LIST, headers=fresh)).status_code == 200

    # Revoking in "Claude-Zugang" ends the connection.
    await client.patch(f"/api/tokens/{listed[0]['id']}", json={"archived": True})
    assert (await mcp.post("/api/mcp/", json=MCP_LIST, headers=fresh)).status_code == 401
    revoked = await token(
        mcp,
        grant_type="refresh_token",
        refresh_token=new["refresh_token"],
        client_id=registered["client_id"],
    )
    assert revoked.json()["error"] == "invalid_grant"


async def test_refusing_goes_back_without_a_code(
    client: httpx2.AsyncClient, mcp: httpx2.AsyncClient
) -> None:
    registered = await register(mcp)
    request = authorization(registered, pkce()[1])
    response = await client.post("/api/oauth/authorize", json={**request, "allow": False})
    query = parse_qs(urlsplit(str(response.json()["redirect_to"])).query)
    assert query == {"error": ["access_denied"], "state": ["xyz"], "iss": ["http://localhost:5173"]}


async def test_requests_the_page_must_not_answer(
    client: httpx2.AsyncClient, mcp: httpx2.AsyncClient
) -> None:
    registered = await register(mcp, CLAUDE_AI, "http://localhost/callback")
    challenge = pkce()[1]

    async def code_of(**extra: str) -> tuple[int, str]:
        response = await client.get(
            "/api/oauth/authorize", params=authorization(registered, challenge, **extra)
        )
        return response.status_code, response.json().get("detail", {}).get("code", "")

    assert await code_of(client_id="kapok_unknown") == (422, "oauth_client_unknown")
    assert await code_of(redirect_uri="https://evil.example/cb") == (422, "oauth_redirect_invalid")
    assert await code_of(code_challenge_method="plain") == (422, "oauth_request_invalid")
    assert await code_of(resource="https://other.example/mcp") == (422, "oauth_request_invalid")
    # Claude Code listens on a port of its own choosing.
    assert (await code_of(redirect_uri="http://localhost:53682/callback"))[0] == 200
    assert (await code_of(resource="HTTP://LOCALHOST:5173/api/mcp/"))[0] == 200


async def test_tokens_only_for_this_endpoint(
    client: httpx2.AsyncClient, mcp: httpx2.AsyncClient
) -> None:
    registered = await register(mcp)
    verifier, challenge = pkce()
    code = (await allow(client, authorization(registered, challenge)))["code"][0]
    response = await mcp.post(
        "/api/oauth/token",
        data={
            "grant_type": "authorization_code",
            "code": code,
            "client_id": registered["client_id"],
            "redirect_uri": CLAUDE_AI,
            "code_verifier": verifier,
            "resource": "https://other.example/mcp",
        },
    )
    assert (response.status_code, response.json()["error"]) == (400, "invalid_target")
    unknown = await mcp.post("/api/oauth/token", data={"grant_type": "password"})
    assert unknown.json()["error"] == "unsupported_grant_type"


async def test_the_token_endpoint_takes_other_origins(mcp: httpx2.AsyncClient) -> None:
    """Claude's servers aren't the app's pages: no same-origin rule (auth/origin.py)."""
    response = await mcp.post(
        "/api/oauth/token",
        data={"grant_type": "refresh_token", "refresh_token": "x", "client_id": "y"},
        headers={"Origin": "https://claude.ai"},
    )
    assert response.status_code == 401
    assert response.json()["error"] == "invalid_client"
