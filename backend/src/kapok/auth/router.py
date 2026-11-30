import base64
import logging
import secrets
from typing import Annotated
from urllib.parse import parse_qsl, urlencode, urlsplit

from fastapi import APIRouter, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from kapok.auth import cookies, google, service
from kapok.auth.service import SignInError
from kapok.config import get_settings
from kapok.db.session import SessionDep
from kapok.errors import error_responses

router = APIRouter(prefix="/auth", tags=["auth"])

logger = logging.getLogger(__name__)

# How long someone may take at Google's account picker.
SIGN_IN_SECONDS = 10 * 60
CALLBACK_PATH = "/api/auth/callback"


def redirect_uri() -> str:
    return get_settings().public_url.rstrip("/") + CALLBACK_PATH


def safe_next(path: str) -> str:
    """A path in this app to return to; anything else (another site) becomes `/`. Control
    characters and backslashes are refused too: browsers and `urlsplit` drop or turn them
    into slashes, so `/%09/evil.com` (a tab) would become `//evil.com`."""
    if (
        path.startswith("/")
        and not path.startswith("//")
        and "\\" not in path
        and all(char.isprintable() for char in path)
    ):
        return path
    return "/"


def with_sign_in_error(path: str, code: str) -> str:
    """`path` with `?sign_in_error=<code>` added, so the page there shows why."""
    url = urlsplit(path)
    query = urlencode([*parse_qsl(url.query), ("sign_in_error", code)])
    # Only a path of this app (safe_next), but whatever comes out must stay one too.
    return safe_next(url._replace(query=query).geturl())


class SignIn(BaseModel):
    """A sign-in in progress, kept in a cookie while the browser is at Google."""

    state: str
    nonce: str
    verifier: str
    next: str

    def encode(self) -> str:
        return base64.urlsafe_b64encode(self.model_dump_json().encode()).decode()

    @classmethod
    def decode(cls, value: str | None) -> SignIn | None:
        if value is None:
            return None
        try:
            return cls.model_validate_json(base64.urlsafe_b64decode(value))
        except ValueError:  # also pydantic's ValidationError
            return None


# Not in the OpenAPI spec: the browser navigates here, the generated client never calls it.
@router.get("/login", include_in_schema=False)
async def start_sign_in(next_path: Annotated[str, Query(alias="next")] = "/") -> Response:
    """Sends the browser to Google; it comes back to the callback."""
    settings = get_settings()
    next_path = safe_next(next_path)
    # Without a domain no account would be accepted (required in production, config.py).
    if settings.google_client_id is None or settings.google_domain is None:
        url = with_sign_in_error(next_path, service.FAILED)
        return RedirectResponse(url, status.HTTP_303_SEE_OTHER)
    sign_in = SignIn(
        state=secrets.token_urlsafe(32),
        nonce=secrets.token_urlsafe(32),
        verifier=secrets.token_urlsafe(64),
        next=next_path,
    )
    url = google.authorize_url(
        client_id=settings.google_client_id,
        redirect_uri=redirect_uri(),
        state=sign_in.state,
        nonce=sign_in.nonce,
        verifier=sign_in.verifier,
        domain=settings.google_domain,
    )
    response = RedirectResponse(url, status.HTTP_303_SEE_OTHER)
    cookies.set_cookie(response, cookies.SIGN_IN, sign_in.encode(), max_age=SIGN_IN_SECONDS)
    return response


@router.get("/callback", include_in_schema=False)
async def finish_sign_in(
    request: Request,
    session: SessionDep,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
) -> Response:
    """Where Google sends the browser back: starts a session for the person and returns
    to where they were. If that doesn't work, that page shows why
    (`?sign_in_error=<code>`)."""
    sign_in = SignIn.decode(cookies.read_cookie(request, cookies.SIGN_IN))
    try:
        if error is not None:
            raise SignInError(service.CANCELLED if error == "access_denied" else service.FAILED)
        if (
            sign_in is None
            or code is None
            or state is None
            # Bytes: compare_digest raises on non-ASCII strings.
            or not secrets.compare_digest(state.encode(), sign_in.state.encode())
        ):
            raise SignInError(service.FAILED)
        domain = get_settings().google_domain
        if domain is None:
            raise SignInError(service.FAILED)
        user = await service.user_for_account(session, await account_for(code, sign_in), domain)
        # Whoever this browser was signed in as before is signed out, also on the server.
        if (previous := cookies.read_cookie(request, cookies.SESSION)) is not None:
            await service.end_session(session, previous)
        secret = await service.start_session(session, user)
    except SignInError as refused:
        url = with_sign_in_error(sign_in.next if sign_in else "/", refused.code)
        response = RedirectResponse(url, status.HTTP_303_SEE_OTHER)
    else:
        response = RedirectResponse(sign_in.next, status.HTTP_303_SEE_OTHER)
        cookies.set_session_cookie(response, secret)
    cookies.clear_cookie(response, cookies.SIGN_IN)
    return response


async def account_for(code: str, sign_in: SignIn) -> google.GoogleAccount:
    settings = get_settings()
    if settings.google_client_id is None or settings.google_client_secret is None:
        raise SignInError(service.FAILED)
    try:
        id_token = await google.exchange_code(
            code=code,
            verifier=sign_in.verifier,
            client_id=settings.google_client_id,
            client_secret=settings.google_client_secret,
            redirect_uri=redirect_uri(),
        )
        return await google.verify_id_token(
            id_token, client_id=settings.google_client_id, nonce=sign_in.nonce
        )
    except google.GoogleError:
        logger.exception("Google sign-in failed")
        raise SignInError(service.FAILED) from None


# Not CurrentUser: signing out also works once the session ran out. Other sites' pages
# can't send it (auth/origin.py).
@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT, responses=error_responses(403))
async def sign_out(request: Request, session: SessionDep) -> Response:
    """Ends this browser's session (also when it already ran out)."""
    if (secret := cookies.read_cookie(request, cookies.SESSION)) is not None:
        await service.end_session(session, secret)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    cookies.clear_cookie(response, cookies.SESSION)
    return response
