"""Signing in from Claude (claude.ai, Claude Desktop, Claude Code) instead of copying a
token: kapok is the OAuth 2.1 authorization server for its own MCP endpoint, as the MCP
authorization spec has it. Claude registers itself (RFC 7591), sends the person here to
allow access (they sign in with Google as usual), and trades the code for tokens with
PKCE (S256). The tokens are personal access tokens (tokens/): an access token for an hour
and a refresh token that changes on every use, so each connection shows in "Claude-
Zugang" and can be revoked there.

Only Claude's redirect addresses are accepted, so no other app can be given access this
way."""

import base64
import hashlib
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, cast
from urllib.parse import urlencode, urlsplit

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.config import get_settings
from kapok.errors import api_error
from kapok.oauth.models import OAuthClient, OAuthCode
from kapok.tokens.models import ApiToken
from kapok.tokens.service import PREFIX, token_hash
from kapok.users.models import User

# Where Claude's apps receive the code: claude.ai and Desktop/mobile share these; Claude
# Code listens on the person's own machine, on any port (RFC 8252: the port is ignored).
HOSTED_REDIRECTS = frozenset(
    {"https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"}
)
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1"})
LOOPBACK_PATH = "/callback"

SCOPE = "kapok"
CODE_LIFETIME = timedelta(minutes=5)
ACCESS_LIFETIME = timedelta(hours=1)
MCP_PATH = "/api/mcp"
REFRESH_PREFIX = "bnpmr_"

# Codes the page shows (errors.ts), for requests that can't go back to the app.
CLIENT_UNKNOWN = "oauth_client_unknown"
REDIRECT_INVALID = "oauth_redirect_invalid"
REQUEST_INVALID = "oauth_request_invalid"


def issuer() -> str:
    return get_settings().public_url.rstrip("/")


def mcp_resource() -> str:
    """The MCP endpoint's canonical address (RFC 8707): what tokens are issued for."""
    return issuer() + MCP_PATH


def resource_matches(resource: str | None) -> bool:
    """Whether a `resource` names this endpoint (with or without the trailing slash, in
    any letter case of scheme and host). Claude always sends it; others may not."""
    if resource is None:
        return True
    given, wanted = urlsplit(resource.rstrip("/")), urlsplit(mcp_resource())
    return (
        given.scheme.lower() == wanted.scheme
        and given.netloc.lower() == wanted.netloc.lower()
        and given.path == wanted.path
        and not given.query
        and not given.fragment
    )


def redirect_allowed(uri: str) -> bool:
    """One of Claude's redirect addresses (see HOSTED_REDIRECTS)."""
    if uri in HOSTED_REDIRECTS:
        return True
    url = urlsplit(uri)
    return (
        url.scheme == "http"
        and url.hostname in LOOPBACK_HOSTS
        and url.path == LOOPBACK_PATH
        and not url.query
        and not url.fragment
        and url.username is None
    )


def redirect_matches(registered: list[str], uri: str) -> bool:
    """Whether `uri` is one the app registered: exactly, or a loopback one on another port."""
    if not redirect_allowed(uri):
        return False
    if uri in registered:
        return True
    given = urlsplit(uri)
    return given.hostname in LOOPBACK_HOSTS and any(
        (url := urlsplit(known)).hostname == given.hostname and url.path == given.path
        for known in registered
        if urlsplit(known).scheme == "http"
    )


@dataclass
class OAuthError(Exception):
    """An error as OAuth answers it (RFC 6749 5.2): `{"error": ..., "error_description":
    ...}`, not the app's own format, because OAuth clients read it."""

    error: str
    description: str
    status_code: int = status.HTTP_400_BAD_REQUEST


# --- Registration -----------------------------------------------------------------------


async def register_client(session: AsyncSession, data: dict[str, Any]) -> dict[str, Any]:
    """RFC 7591 for public clients: the app's name and redirect addresses, all of them
    Claude's."""
    given: object = data.get("redirect_uris")
    redirect_uris = (
        [uri for uri in cast(list[object], given) if isinstance(uri, str)]
        if isinstance(given, list)
        else []
    )
    if (
        not redirect_uris
        or len(redirect_uris) != len(cast(list[object], given))
        or len(redirect_uris) > 10
        or not all(redirect_allowed(uri) for uri in redirect_uris)
    ):
        raise OAuthError("invalid_redirect_uri", "Only Claude's redirect addresses are allowed.")
    method = data.get("token_endpoint_auth_method", "none")
    if method != "none":
        raise OAuthError(
            "invalid_client_metadata", "Only public clients (token_endpoint_auth_method none)."
        )
    name = str(data.get("client_name") or "Claude").strip()[:100] or "Claude"
    client = OAuthClient(
        client_id="kapok_" + secrets.token_urlsafe(24),
        name=name,
        redirect_uris=list(dict.fromkeys(redirect_uris)),
    )
    session.add(client)
    await session.commit()
    return {
        "client_id": client.client_id,
        "client_id_issued_at": int(datetime.now(UTC).timestamp()),
        "client_name": client.name,
        "redirect_uris": client.redirect_uris,
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
    }


async def _client(session: AsyncSession, client_id: str) -> OAuthClient | None:
    return await session.scalar(select(OAuthClient).where(OAuthClient.client_id == client_id))


# --- Asking the person ------------------------------------------------------------------


@dataclass(frozen=True)
class AuthorizationRequest:
    """What Claude sent to the authorization page (the page passes it on unchanged)."""

    client_id: str
    redirect_uri: str
    response_type: str
    code_challenge: str
    code_challenge_method: str
    state: str | None = None
    scope: str | None = None
    resource: str | None = None


async def check_request(session: AsyncSession, request: AuthorizationRequest) -> OAuthClient:
    """The app asking, if the request is one to show. One that can't go back to the app
    safely (unknown app or address) or isn't valid is refused with a code the page shows
    (422): it must not send the browser anywhere."""
    client = await _client(session, request.client_id)
    if client is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, CLIENT_UNKNOWN)
    if not redirect_matches(client.redirect_uris, request.redirect_uri):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, REDIRECT_INVALID)
    if (
        request.response_type != "code"
        or request.code_challenge_method != "S256"
        or not 43 <= len(request.code_challenge) <= 128
        or not resource_matches(request.resource)
    ):
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, REQUEST_INVALID)
    return client


def _back_to_app(request: AuthorizationRequest, **params: str) -> str:
    """The app's redirect address with the answer, its `state` and who answered (RFC 9207)."""
    query = {**params, "iss": issuer()}
    if request.state is not None:
        query["state"] = request.state
    separator = "&" if urlsplit(request.redirect_uri).query else "?"
    return request.redirect_uri + separator + urlencode(query)


async def decide(
    session: AsyncSession, request: AuthorizationRequest, user: User, *, allow: bool
) -> str:
    """The person's answer: where the browser goes next, back to the app, with a code
    (allowed) or `access_denied`."""
    client = await check_request(session, request)
    if not allow:
        return _back_to_app(request, error="access_denied")
    code = secrets.token_urlsafe(32)
    session.add(
        OAuthCode(
            code_hash=token_hash(code),
            client_id=client.id,
            user_id=user.id,
            redirect_uri=request.redirect_uri,
            code_challenge=request.code_challenge,
            expires_at=datetime.now(UTC) + CODE_LIFETIME,
        )
    )
    await session.commit()
    return _back_to_app(request, code=code)


# --- Tokens -----------------------------------------------------------------------------


def _s256(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _token_response(access: str, refresh: str) -> dict[str, Any]:
    return {
        "access_token": access,
        "token_type": "Bearer",
        "expires_in": int(ACCESS_LIFETIME.total_seconds()),
        "refresh_token": refresh,
        "scope": SCOPE,
    }


def _new_secrets(token: ApiToken) -> tuple[str, str]:
    access = PREFIX + secrets.token_urlsafe(32)
    refresh = REFRESH_PREFIX + secrets.token_urlsafe(32)
    token.token_hash = token_hash(access)
    token.refresh_hash = token_hash(refresh)
    token.expires_at = datetime.now(UTC) + ACCESS_LIFETIME
    return access, refresh


async def exchange_code(session: AsyncSession, form: dict[str, str]) -> dict[str, Any]:
    """`grant_type=authorization_code`: the code (once, in time), the same app and
    redirect address, and the PKCE verifier. Gives a new connection's tokens."""
    client = await _client(session, form.get("client_id", ""))
    if client is None:
        raise OAuthError("invalid_client", "Unknown client.", status.HTTP_401_UNAUTHORIZED)
    code = await session.scalar(
        select(OAuthCode)
        .where(OAuthCode.code_hash == token_hash(form.get("code", "")))
        .with_for_update()
    )
    now = datetime.now(UTC)
    verifier = form.get("code_verifier", "")
    if (
        code is None
        or code.client_id != client.id
        or code.used_at is not None
        or code.expires_at <= now
        or code.redirect_uri != form.get("redirect_uri")
        or not 43 <= len(verifier) <= 128
        or not secrets.compare_digest(_s256(verifier), code.code_challenge)
    ):
        raise OAuthError("invalid_grant", "The code is invalid, used or expired.")
    if not resource_matches(form.get("resource")):
        raise OAuthError("invalid_target", "Tokens are only for this MCP endpoint.")
    user = await session.get(User, code.user_id)
    if user is None or not user.active:
        raise OAuthError("invalid_grant", "The person can't use kapok anymore.")
    code.used_at = now
    token = ApiToken(user_id=user.id, name=client.name, oauth_client_id=client.id)
    access, refresh = _new_secrets(token)
    session.add(token)
    await session.commit()
    return _token_response(access, refresh)


async def refresh(session: AsyncSession, form: dict[str, str]) -> dict[str, Any]:
    """`grant_type=refresh_token`: new tokens for a connection that still works; the
    refresh token used is spent (rotation, as for public clients)."""
    client = await _client(session, form.get("client_id", ""))
    if client is None:
        raise OAuthError("invalid_client", "Unknown client.", status.HTTP_401_UNAUTHORIZED)
    if not resource_matches(form.get("resource")):
        raise OAuthError("invalid_target", "Tokens are only for this MCP endpoint.")
    found = await session.execute(
        select(ApiToken, User)
        .join(User, User.id == ApiToken.user_id)
        .where(
            ApiToken.refresh_hash == token_hash(form.get("refresh_token", "")),
            ApiToken.oauth_client_id == client.id,
            ApiToken.archived_at.is_(None),
            User.active,
        )
        .with_for_update(of=ApiToken)
    )
    row = found.first()
    if row is None:
        raise OAuthError("invalid_grant", "The refresh token is invalid or revoked.")
    token = row[0]
    access, new_refresh = _new_secrets(token)
    await session.commit()
    return _token_response(access, new_refresh)


async def token(session: AsyncSession, form: dict[str, str]) -> dict[str, Any]:
    grant = form.get("grant_type")
    if grant == "authorization_code":
        return await exchange_code(session, form)
    if grant == "refresh_token":
        return await refresh(session, form)
    raise OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.")


# --- Discovery --------------------------------------------------------------------------


def protected_resource_metadata(path_suffix: str) -> dict[str, Any]:
    """RFC 9728, for the endpoint at `path_suffix` (`/api/mcp` or `/api/mcp/`; the root
    document stands for the latter). `resource` is the address as Claude was given it."""
    resource = issuer() + (path_suffix or MCP_PATH + "/")
    return {
        "resource": resource,
        "authorization_servers": [issuer()],
        "scopes_supported": [SCOPE],
        "bearer_methods_supported": ["header"],
        "resource_name": "kapok",
    }


def authorization_server_metadata() -> dict[str, Any]:
    """RFC 8414."""
    base = issuer()
    return {
        "issuer": base,
        # A page of the app: it signs the person in if needed and asks them.
        "authorization_endpoint": base + "/oauth/authorize",
        "token_endpoint": base + "/api/oauth/token",
        "registration_endpoint": base + "/api/oauth/register",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "scopes_supported": [SCOPE],
        "authorization_response_iss_parameter_supported": True,
    }
