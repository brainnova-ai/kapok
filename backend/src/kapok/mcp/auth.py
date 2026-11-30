"""Who may use the MCP endpoint: whoever sends a personal access token that still works
(`Authorization: Bearer bnpm_…`, see tokens/). Anything else gets a 401 before the MCP
server sees the request. The middleware puts the person's id into the request's state,
where the tools find it (server.py), so the token is checked once per request."""

import uuid
from collections.abc import Mapping
from typing import cast

from mcp.server.mcpserver import Context
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from kapok.mcp.server import SessionFactory
from kapok.oauth.service import issuer
from kapok.tokens import service as tokens
from kapok.users.models import User


def bearer_token(headers: Mapping[str, str] | None) -> str | None:
    """The token of an `Authorization: Bearer …` header, if there is one."""
    value = (headers or {}).get("authorization", "")
    scheme, _, token = value.partition(" ")
    return token.strip() or None if scheme.lower() == "bearer" else None


# The request state's key for the id of the person whose token RequireToken accepted.
USER_ID = "mcp_user_id"


async def caller_from_request(ctx: Context, session: AsyncSession) -> User | None:
    """The person whose token RequireToken accepted for this request (the tools'
    CallerResolver)."""
    state = getattr(ctx.request_context.request, "scope", {}).get("state", {})
    user_id = cast(uuid.UUID | None, state.get(USER_ID))
    return None if user_id is None else await session.get(User, user_id)


class RequireToken:
    """ASGI middleware: lets a request through only with a token of an active person."""

    def __init__(self, app: ASGIApp, open_session: SessionFactory) -> None:
        self.app = app
        self.open_session = open_session

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {
            name.decode("latin-1").lower(): value.decode("latin-1")
            for name, value in scope["headers"]
        }
        token = bearer_token(headers)
        user = None
        if token is not None:
            async with self.open_session() as session:
                user = await tokens.user_for_token(session, token)
        if user is None:
            # Where Claude finds out how to sign in (oauth/, RFC 9728), for the address
            # as it was called.
            suffix = "/api/mcp" if scope.get("state", {}).get(WITHOUT_SLASH) else "/api/mcp/"
            metadata = f"{issuer()}/.well-known/oauth-protected-resource{suffix}"
            response = JSONResponse(
                {"detail": {"code": "token_invalid"}},
                status_code=401,
                headers={"WWW-Authenticate": f'Bearer resource_metadata="{metadata}"'},
            )
            await response(scope, receive, send)
            return
        scope["state"] = {**scope.get("state", {}), USER_ID: user.id}
        await self.app(scope, receive, send)


# The request state's key: the endpoint was called without its trailing slash.
WITHOUT_SLASH = "mcp_without_slash"


class McpWithoutSlash:
    """ASGI middleware: `/api/mcp` is served like `/api/mcp/` instead of being redirected,
    so a client given the address without the slash keeps working and its sign-in
    metadata names that address (RequireToken)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["path"] == "/api/mcp":
            scope = {
                **scope,
                "path": "/api/mcp/",
                "raw_path": b"/api/mcp/",
                "state": {**scope.get("state", {}), WITHOUT_SLASH: True},
            }
        await self.app(scope, receive, send)
