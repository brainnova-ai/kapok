from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy import select

from kapok.auth import cookies
from kapok.auth import service as auth
from kapok.config import get_settings
from kapok.db.session import SessionDep
from kapok.errors import api_error
from kapok.users.models import User, UserRole

ADMIN_ONLY = "admin_required"
NOT_SIGNED_IN = "auth_required"


async def get_current_user(request: Request, response: Response, session: SessionDep) -> User:
    """The user a request runs as: whoever this browser signed in as (auth/).

    Locally (ENV=local), a request without a session runs as the seeded dev user, so
    development doesn't need Google. Every endpoint gets its user from here.
    """
    secret = cookies.read_cookie(request, cookies.SESSION)
    if secret is not None and (found := await auth.user_for_session(session, secret)):
        user, extended = found
        # The cookie's end moves with the session's (lost on endpoints that return a
        # Response themselves; the next day's request sends it).
        if extended:
            cookies.set_session_cookie(response, secret)
        return user

    settings = get_settings()
    if settings.env != "local" or settings.dev_user_email is None:
        raise api_error(status.HTTP_401_UNAUTHORIZED, NOT_SIGNED_IN)

    user = await session.scalar(select(User).where(User.email == settings.dev_user_email))
    if user is None or not user.active:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "Dev user missing; run `python -m kapok.seed`"
        )
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


async def require_admin(user: CurrentUser) -> User:
    """The current user if they are an admin, a 403 otherwise (routes using it document
    that with `responses=error_responses(403)`)."""
    if user.role != UserRole.ADMIN:
        raise api_error(status.HTTP_403_FORBIDDEN, ADMIN_ONLY)
    return user


AdminUser = Annotated[User, Depends(require_admin)]
