import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from kapok.db.base import Base, IdMixin, TimestampMixin
from kapok.users.models import enum_values

TITLE_MAX = 500


class GithubLinkKind(StrEnum):
    PULL_REQUEST = "pull_request"
    # An issue that became the task (issues.py).
    ISSUE = "issue"
    BRANCH = "branch"
    COMMIT = "commit"


class GithubLinkState(StrEnum):
    """A pull request's or issue's state (a draft is open but not ready), or that a branch
    was deleted. Commits and live branches have none."""

    OPEN = "open"
    DRAFT = "draft"
    MERGED = "merged"
    CLOSED = "closed"
    DELETED = "deleted"


class GithubLink(IdMixin, TimestampMixin, Base):
    """A pull request, branch or commit on GitHub that names a task by its key (github/),
    as the webhook last reported it. Kept when the key disappears from it again."""

    __tablename__ = "github_links"

    task_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[GithubLinkKind] = mapped_column(
        Enum(GithubLinkKind, name="github_link_kind", values_callable=enum_values)
    )
    # "owner/name".
    repo: Mapped[str] = mapped_column(String(200))
    # Which one in the repo: the pull request's or issue's number, the branch's name, the
    # commit's SHA.
    ref: Mapped[str] = mapped_column(String(255))
    # The pull request's or issue's title, the commit message's first line, the branch's
    # name.
    title: Mapped[str] = mapped_column(String(TITLE_MAX))
    url: Mapped[str] = mapped_column(String(2048))
    state: Mapped[GithubLinkState | None] = mapped_column(
        Enum(GithubLinkState, name="github_link_state", values_callable=enum_values)
    )
    # Who opened the pull request, pushed the branch or wrote the commit (GitHub login,
    # or the commit author's name when GitHub knows no account for it).
    author: Mapped[str | None] = mapped_column(String(100))
    # When it last changed on GitHub (a commit: when it was written).
    happened_at: Mapped[datetime]

    __table_args__ = (UniqueConstraint("task_id", "kind", "repo", "ref"),)
