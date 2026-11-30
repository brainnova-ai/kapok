"""The OAuth endpoints (oauth/service.py). Registration and the token endpoint are for
Claude's servers and Claude Code: unauthenticated, OAuth's own error format, not in the
OpenAPI spec. The two for the authorization page need the person signed in."""

from typing import Annotated, Any, cast
from urllib.parse import urlsplit

from fastapi import APIRouter, Query, Request, status
from fastapi.responses import JSONResponse

from kapok.db.session import SessionDep
from kapok.errors import error_responses
from kapok.oauth import service
from kapok.oauth.schemas import (
    AuthorizationAnswer,
    AuthorizationDecision,
    AuthorizationInfo,
    AuthorizationRequestIn,
)
from kapok.users.deps import CurrentUser

router = APIRouter(prefix="/oauth", tags=["oauth"])
# At the host's root, where OAuth clients look (RFC 8414, RFC 9728).
well_known = APIRouter(prefix="/.well-known", include_in_schema=False)

NO_STORE = {"Cache-Control": "no-store", "Pragma": "no-cache"}


def _oauth_error(error: service.OAuthError) -> JSONResponse:
    return JSONResponse(
        {"error": error.error, "error_description": error.description},
        status_code=error.status_code,
        headers=NO_STORE,
    )


@router.post("/register", include_in_schema=False, status_code=status.HTTP_201_CREATED)
async def register_oauth_client(request: Request, session: SessionDep) -> JSONResponse:
    try:
        data: object = await request.json()
    except ValueError:
        data = None
    if not isinstance(data, dict):
        return _oauth_error(service.OAuthError("invalid_client_metadata", "Send a JSON object."))
    try:
        client = await service.register_client(session, cast(dict[str, Any], data))
    except service.OAuthError as error:
        return _oauth_error(error)
    return JSONResponse(client, status_code=status.HTTP_201_CREATED, headers=NO_STORE)


@router.post("/token", include_in_schema=False)
async def issue_oauth_token(request: Request, session: SessionDep) -> JSONResponse:
    form = {key: value for key, value in (await request.form()).items() if isinstance(value, str)}
    try:
        tokens = await service.token(session, form)
    except service.OAuthError as error:
        return _oauth_error(error)
    return JSONResponse(tokens, headers=NO_STORE)


def _request(data: AuthorizationRequestIn) -> service.AuthorizationRequest:
    return service.AuthorizationRequest(
        **data.model_dump(include=set(AuthorizationRequestIn.model_fields))
    )


@router.get("/authorize", responses=error_responses(401, 422))
async def check_authorization_request(
    data: Annotated[AuthorizationRequestIn, Query()], session: SessionDep, _user: CurrentUser
) -> AuthorizationInfo:
    """Who asks for access (the authorization page). 422 `oauth_client_unknown`,
    `oauth_redirect_invalid` or `oauth_request_invalid` for a request the page must not
    send back to the app."""
    client = await service.check_request(session, _request(data))
    host = urlsplit(data.redirect_uri).hostname or ""
    return AuthorizationInfo(client_name=client.name, redirect_host=host)


@router.post("/authorize", responses=error_responses(401, 403, 422))
async def decide_authorization(
    data: AuthorizationDecision, session: SessionDep, user: CurrentUser
) -> AuthorizationAnswer:
    """Allows or refuses; the browser then goes to `redirect_to` (back to the app, with a
    code or `access_denied`)."""
    url = await service.decide(session, _request(data), user, allow=data.allow)
    return AuthorizationAnswer(redirect_to=url)


@well_known.get("/oauth-protected-resource")
@well_known.get("/oauth-protected-resource/api/mcp")
@well_known.get("/oauth-protected-resource/api/mcp/")
async def protected_resource(request: Request) -> JSONResponse:
    suffix = request.url.path.removeprefix("/.well-known/oauth-protected-resource")
    return JSONResponse(service.protected_resource_metadata(suffix))


@well_known.get("/oauth-authorization-server")
async def authorization_server() -> JSONResponse:
    return JSONResponse(service.authorization_server_metadata())
