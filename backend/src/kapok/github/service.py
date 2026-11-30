"""GitHub's webhook (the organization's; deploy/README.md, "GitHub"): pull requests,
branches and commits that name a task by its key (e.g. INT-23) are linked to it. Issues
become tasks in issues.py.

A key in a pull request's title or its branch's name says the pull request does the
task: opening it starts the task (Not started → In progress, like time on it), merging
it finishes it (Done). A key only in the description or a commit message just links. A
status changes only in the name of the kapok user with the GitHub name of whoever did it
on GitHub (`users.github_login`), marked "via GitHub" in the history; anyone else's pull
requests are linked, nothing more."""

import hashlib
import hmac
import logging
import re
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast

from sqlalchemy import select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.changes import GITHUB, made_via
from kapok.github.models import TITLE_MAX, GithubLink, GithubLinkKind, GithubLinkState
from kapok.projects.models import Project
from kapok.tasks import service as tasks
from kapok.tasks.models import OPEN_STATUSES, Task, TaskStatus
from kapok.tasks.schemas import TaskUpdate
from kapok.users.models import User

# A task key anywhere in a text, in any case ("feat/int-23-github" names INT-23): a
# project key (a letter, then 1 to 9 letters or digits) and a number, not inside a longer
# word or number. Keys of projects that don't exist are ignored.
KEY = re.compile(r"(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,6})(?![0-9])")
BRANCH_PREFIX = "refs/heads/"
PR_ACTIONS = {
    "opened",
    "reopened",
    "edited",
    "synchronize",
    "ready_for_review",
    "converted_to_draft",
    "closed",
}
START_ACTIONS = {"opened", "reopened", "ready_for_review"}

log = logging.getLogger(__name__)


def valid_signature(secret: str, body: bytes, signature: str | None) -> bool:
    """Whether GitHub signed `body` with the webhook's secret (X-Hub-Signature-256)."""
    if signature is None or not signature.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.removeprefix("sha256="))


def keys_in(*texts: str | None) -> set[tuple[str, int]]:
    """The task keys named in the texts, as (project key, number)."""
    return {
        (match.group(1).upper(), int(match.group(2)))
        for text in texts
        if text
        for match in KEY.finditer(text)
    }


async def _tasks_for(session: AsyncSession, keys: set[tuple[str, int]]) -> dict[str, Task]:
    """The tasks (not archived, not in templates) of the keys that exist, by key."""
    if not keys:
        return {}
    found = await session.scalars(
        select(Task)
        .join(Project, Project.id == Task.project_id)
        .where(
            tuple_(Project.key, Task.number).in_(list(keys)),
            Task.archived_at.is_(None),
            ~Project.is_template,
        )
        .options(joinedload(Task.project))
    )
    return {task.key: task for task in found}


@dataclass(frozen=True)
class LinkData:
    kind: GithubLinkKind
    repo: str
    ref: str
    title: str
    url: str
    state: GithubLinkState | None
    author: str | None
    happened_at: datetime


async def save_link(session: AsyncSession, task_ids: Iterable[uuid.UUID], data: LinkData) -> None:
    """Adds or updates the link of each task; the caller commits."""
    rows = [
        {
            "task_id": task_id,
            "kind": data.kind,
            "repo": data.repo,
            "ref": data.ref,
            "title": data.title[:TITLE_MAX],
            "url": data.url,
            "state": data.state,
            "author": data.author,
            "happened_at": data.happened_at,
        }
        for task_id in task_ids
    ]
    if not rows:
        return
    statement = insert(GithubLink).values(rows)
    await session.execute(
        statement.on_conflict_do_update(
            index_elements=["task_id", "kind", "repo", "ref"],
            set_={
                "title": statement.excluded.title,
                "url": statement.excluded.url,
                "state": statement.excluded.state,
                "author": statement.excluded.author,
                "happened_at": statement.excluded.happened_at,
                "updated_at": datetime.now(UTC),
            },
        )
    )


async def user_by_login(session: AsyncSession, login: str | None) -> User | None:
    if not login:
        return None
    return await session.scalar(select(User).where(User.github_login == login.lower(), User.active))


def when(value: str | None) -> datetime:
    return datetime.fromisoformat(value) if value else datetime.now(UTC)


def payload_part(payload: dict[str, Any], key: str) -> dict[str, Any]:
    """A nested object of the payload; empty when it's missing."""
    value = payload.get(key)
    return cast(dict[str, Any], value) if isinstance(value, dict) else {}


def payload_text(payload: dict[str, Any], key: str) -> str | None:
    value = payload.get(key)
    return value if isinstance(value, str) and value else None


# --- events ---------------------------------------------------------------------------


async def handle_event(session: AsyncSession, event: str, payload: dict[str, Any]) -> None:
    """One webhook delivery: `event` is GitHub's X-GitHub-Event. Others are ignored."""
    if event == "pull_request" and payload.get("action") in PR_ACTIONS:
        await _pull_request(session, payload)
    elif event == "push":
        await _push(session, payload)


def _pr_state(pull: dict[str, Any]) -> GithubLinkState:
    if pull.get("merged"):
        return GithubLinkState.MERGED
    if pull.get("state") == "closed":
        return GithubLinkState.CLOSED
    return GithubLinkState.DRAFT if pull.get("draft") else GithubLinkState.OPEN


async def _pull_request(session: AsyncSession, payload: dict[str, Any]) -> None:
    pull = payload_part(payload, "pull_request")
    title = payload_text(pull, "title") or ""
    branch = payload_text(payload_part(pull, "head"), "ref") or ""
    doing = keys_in(title, branch)  # the pull request does these tasks
    found = await _tasks_for(session, doing | keys_in(payload_text(pull, "body")))
    if not found:
        return
    state = _pr_state(pull)
    await save_link(
        session,
        (task.id for task in found.values()),
        LinkData(
            kind=GithubLinkKind.PULL_REQUEST,
            repo=payload_text(payload_part(payload, "repository"), "full_name") or "",
            ref=str(pull.get("number")),
            title=title,
            url=payload_text(pull, "html_url") or "",
            state=state,
            author=payload_text(payload_part(pull, "user"), "login"),
            happened_at=when(payload_text(pull, "updated_at")),
        ),
    )
    await session.commit()

    actor = await user_by_login(session, payload_text(payload_part(payload, "sender"), "login"))
    action = payload.get("action")
    if actor is None:
        return
    for task in found.values():
        if (task.project.key, task.number) not in doing:
            continue
        with made_via(GITHUB):
            if action in START_ACTIONS and state in (GithubLinkState.OPEN, GithubLinkState.DRAFT):
                await tasks.mark_started(session, task.id, actor)
                await session.commit()
            elif state == GithubLinkState.MERGED and task.status in OPEN_STATUSES:
                await tasks.update_task(session, task.id, TaskUpdate(status=TaskStatus.DONE), actor)


async def _push(session: AsyncSession, payload: dict[str, Any]) -> None:
    """A branch named after tasks, and the commits naming tasks in their messages."""
    ref = payload_text(payload, "ref") or ""
    if not ref.startswith(BRANCH_PREFIX):
        return  # a tag
    repo = payload_part(payload, "repository")
    repo_name = payload_text(repo, "full_name") or ""
    branch = ref.removeprefix(BRANCH_PREFIX)
    pusher = payload_text(payload_part(payload, "sender"), "login")
    by_branch = await _tasks_for(session, keys_in(branch))
    await save_link(
        session,
        (task.id for task in by_branch.values()),
        LinkData(
            kind=GithubLinkKind.BRANCH,
            repo=repo_name,
            ref=branch,
            title=branch,
            url=f"{payload_text(repo, 'html_url')}/tree/{branch}",
            state=GithubLinkState.DELETED if payload.get("deleted") else None,
            author=pusher,
            happened_at=datetime.now(UTC),
        ),
    )
    commits = payload.get("commits")
    for item in cast(list[Any], commits) if isinstance(commits, list) else []:
        commit = cast(dict[str, Any], item) if isinstance(item, dict) else {}
        message = payload_text(commit, "message") or ""
        found = await _tasks_for(session, keys_in(message))
        author = payload_part(commit, "author")
        await save_link(
            session,
            (task.id for task in found.values()),
            LinkData(
                kind=GithubLinkKind.COMMIT,
                repo=repo_name,
                ref=payload_text(commit, "id") or "",
                title=message.split("\n", 1)[0],
                url=payload_text(commit, "url") or "",
                state=None,
                author=payload_text(author, "username") or payload_text(author, "name"),
                happened_at=when(payload_text(commit, "timestamp")),
            ),
        )
    await session.commit()


# --- reading ----------------------------------------------------------------------------

KIND_ORDER = {
    GithubLinkKind.ISSUE: 0,
    GithubLinkKind.PULL_REQUEST: 1,
    GithubLinkKind.BRANCH: 2,
    GithubLinkKind.COMMIT: 3,
}


async def list_links(session: AsyncSession, task_id: uuid.UUID) -> list[GithubLink]:
    """A task's links: the issue it came from, pull requests, branches, then commits,
    newest first."""
    links = await session.scalars(
        select(GithubLink)
        .where(GithubLink.task_id == task_id)
        .order_by(GithubLink.happened_at.desc(), GithubLink.id.desc())
        # The webhook writes them without the ORM: never an older copy of this session's.
        .execution_options(populate_existing=True)
    )
    return sorted(links, key=lambda link: KIND_ORDER[link.kind])
