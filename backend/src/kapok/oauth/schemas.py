from typing import Annotated

from pydantic import BaseModel, StringConstraints

Param = Annotated[str, StringConstraints(max_length=2000)]


class AuthorizationRequestIn(BaseModel):
    """The OAuth parameters Claude sent to the authorization page, passed on unchanged."""

    client_id: Param
    redirect_uri: Param
    response_type: Param
    code_challenge: Param
    code_challenge_method: Param
    state: Param | None = None
    scope: Param | None = None
    resource: Param | None = None


class AuthorizationInfo(BaseModel):
    """What the page shows: who asks, and where the answer goes."""

    client_name: str
    redirect_host: str


class AuthorizationDecision(AuthorizationRequestIn):
    allow: bool


class AuthorizationAnswer(BaseModel):
    """Where the browser goes next: back to the app."""

    redirect_to: str
