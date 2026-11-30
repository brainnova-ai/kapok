import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from kapok.github.models import GithubLinkKind, GithubLinkState


class GithubLinkRead(BaseModel):
    """A pull request, branch or commit on GitHub that names the task."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: GithubLinkKind
    # "owner/name".
    repo: str
    # The pull request's number, the branch's name, the commit's SHA.
    ref: str
    title: str
    url: str
    state: GithubLinkState | None
    # GitHub login (or a commit author's name).
    author: str | None
    happened_at: datetime
