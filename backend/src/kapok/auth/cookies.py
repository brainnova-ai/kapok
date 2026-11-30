"""The two cookies of signing in: the session, and the sign-in in progress (state,
nonce and PKCE verifier, between leaving for Google and coming back)."""

from fastapi import Request, Response

from kapok.auth.service import LIFETIME
from kapok.config import get_settings

SESSION = "session"
SIGN_IN = "sign_in"


def _secure() -> bool:
    return get_settings().public_url.startswith("https://")


def _name(cookie: str) -> str:
    # With HTTPS, `__Host-` makes browsers refuse the cookie unless this host set it, so
    # no other subdomain of the same site can plant one.
    return f"__Host-{cookie}" if _secure() else cookie


def read_cookie(request: Request, cookie: str) -> str | None:
    return request.cookies.get(_name(cookie))


def set_cookie(response: Response, cookie: str, value: str, *, max_age: int) -> None:
    # Lax: sent when Google redirects back (a top-level GET), never with requests that
    # other sites make in the background.
    response.set_cookie(
        _name(cookie),
        value,
        max_age=max_age,
        path="/",
        secure=_secure(),
        httponly=True,
        samesite="lax",
    )


def set_session_cookie(response: Response, secret: str) -> None:
    set_cookie(response, SESSION, secret, max_age=int(LIFETIME.total_seconds()))


def clear_cookie(response: Response, cookie: str) -> None:
    response.delete_cookie(_name(cookie), path="/", secure=_secure(), httponly=True, samesite="lax")
