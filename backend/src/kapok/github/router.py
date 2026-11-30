import json
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Header, Request, status

from kapok.config import get_settings
from kapok.db.session import SessionDep
from kapok.errors import api_error
from kapok.github import issues, service
from kapok.github.schemas import GithubLinkRead
from kapok.users.deps import CurrentUser

SIGNATURE_INVALID = "github_signature_invalid"
NOT_SET_UP = "github_not_set_up"

# The webhook: GitHub calls it, no session, signed with the shared secret.
webhook_router = APIRouter(prefix="/github", tags=["github"])
router = APIRouter(prefix="/github", tags=["github"])


@webhook_router.post("/webhook", status_code=status.HTTP_204_NO_CONTENT, include_in_schema=False)
async def receive_github_webhook(
    request: Request,
    session: SessionDep,
    x_github_event: Annotated[str, Header()] = "",
    x_hub_signature_256: Annotated[str | None, Header()] = None,
) -> None:
    """The organization's webhook (pull requests, pushes and issues). 404 `github_not_set_up`
    without GITHUB_WEBHOOK_SECRET, 401 `github_signature_invalid` for a delivery GitHub
    didn't sign with it."""
    secret = get_settings().github_webhook_secret
    if secret is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_SET_UP)
    body = await request.body()
    if not service.valid_signature(secret, body, x_hub_signature_256):
        raise api_error(status.HTTP_401_UNAUTHORIZED, SIGNATURE_INVALID)
    payload: dict[str, Any] = json.loads(body)
    if x_github_event == "issues":
        await issues.handle_issue(session, payload)
    else:
        await service.handle_event(session, x_github_event, payload)


@router.get("/links")
async def list_github_links(
    task_id: uuid.UUID, session: SessionDep, _user: CurrentUser
) -> list[GithubLinkRead]:
    """The issue the task came from and the pull requests, branches and commits on GitHub
    that name it, in that order, each newest first."""
    links = await service.list_links(session, task_id)
    return [GithubLinkRead.model_validate(link) for link in links]
