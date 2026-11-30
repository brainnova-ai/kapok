"""GitHub issues → tasks: every issue opened in a repository a project lists
(`projects.github_repos`) becomes a task there, linked to the issue (only the link, no
comments). Closing the issue finishes the task (Done, or Closed for "not planned");
reopening it opens the task again (In progress when time is on it, else Not started).

Changes are made in the name of the kapok user with the GitHub name of whoever did it on
GitHub; for someone without one (a customer, say), the project's first owner. Without
either, nothing happens. Marked "via GitHub" in the history."""

from typing import Any

from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from kapok.changes import GITHUB, made_via
from kapok.github.models import GithubLink, GithubLinkKind, GithubLinkState
from kapok.github.service import (
    LinkData,
    payload_part,
    payload_text,
    save_link,
    user_by_login,
    when,
)
from kapok.projects.models import Project
from kapok.tasks import service as tasks
from kapok.tasks.models import OPEN_STATUSES, TITLE_MAX, Task, TaskStatus
from kapok.tasks.schemas import TaskCreate, TaskUpdate
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User

ACTIONS = {"opened", "edited", "closed", "reopened"}
# The issue's text goes into the description, cut well below its limit.
BODY_MAX = 90_000


async def handle_issue(session: AsyncSession, payload: dict[str, Any]) -> None:
    """One `issues` delivery."""
    action = payload.get("action")
    if action not in ACTIONS:
        return
    issue = payload_part(payload, "issue")
    # As GitHub spells it, for the description; matched in lower case.
    repo_name = payload_text(payload_part(payload, "repository"), "full_name") or ""
    repo = repo_name.lower()
    number = issue.get("number")
    if not repo or not isinstance(number, int):
        return
    project = await _project_for(session, repo)
    if project is None:
        return
    with made_via(GITHUB):
        if action == "opened":
            await _open(session, project, repo_name, issue)
            return
        task = await _task_of(session, repo, number)
        if task is None:
            return
        await _update_link(session, task, repo_name, issue)
        actor = await _actor(
            session, project, payload_text(payload_part(payload, "sender"), "login")
        )
        if actor is None:
            await session.commit()
            return
        if action == "closed" and task.status in OPEN_STATUSES:
            not_planned = issue.get("state_reason") == "not_planned"
            status = TaskStatus.CLOSED if not_planned else TaskStatus.DONE
            await tasks.update_task(session, task.id, TaskUpdate(status=status), actor)
        elif action == "reopened" and task.status not in OPEN_STATUSES:
            status = (
                TaskStatus.IN_PROGRESS if await _has_time(session, task) else TaskStatus.NOT_STARTED
            )
            await tasks.update_task(session, task.id, TaskUpdate(status=status), actor)
        else:
            await session.commit()


async def _project_for(session: AsyncSession, repo: str) -> Project | None:
    """The project (not archived) that lists the repository, with its owners."""
    return await session.scalar(
        select(Project)
        .where(
            Project.github_repos.contains([repo]),
            Project.archived_at.is_(None),
            ~Project.is_template,
        )
        .options(selectinload(Project.owners))
    )


async def _actor(session: AsyncSession, project: Project, login: str | None) -> User | None:
    """Who a change is made by: the GitHub user's kapok user, else the project's first
    active owner (owners are in name order)."""
    user = await user_by_login(session, login)
    if user is not None:
        return user
    return next((owner for owner in project.owners if owner.active), None)


async def _task_of(session: AsyncSession, repo: str, number: int) -> Task | None:
    """The task the issue became, if it still exists unarchived (`repo` in lower case;
    links keep GitHub's spelling)."""
    return await session.scalar(
        select(Task)
        .join(GithubLink, GithubLink.task_id == Task.id)
        .where(
            GithubLink.kind == GithubLinkKind.ISSUE,
            func.lower(GithubLink.repo) == repo,
            GithubLink.ref == str(number),
            Task.archived_at.is_(None),
        )
    )


def _link_data(repo: str, issue: dict[str, Any]) -> LinkData:
    return LinkData(
        kind=GithubLinkKind.ISSUE,
        repo=repo,
        ref=str(issue.get("number")),
        title=payload_text(issue, "title") or "",
        url=payload_text(issue, "html_url") or "",
        state=GithubLinkState.CLOSED if issue.get("state") == "closed" else GithubLinkState.OPEN,
        author=payload_text(payload_part(issue, "user"), "login"),
        happened_at=when(payload_text(issue, "updated_at")),
    )


async def _update_link(session: AsyncSession, task: Task, repo: str, issue: dict[str, Any]) -> None:
    await save_link(session, [task.id], _link_data(repo, issue))


async def _open(
    session: AsyncSession, project: Project, repo_name: str, issue: dict[str, Any]
) -> None:
    """A new task for a new issue: once, even when GitHub delivers it again. `repo_name`
    as GitHub spells it."""
    repo = repo_name.lower()
    number = issue.get("number")
    if await _task_of(session, repo, number if isinstance(number, int) else -1) is not None:
        return
    author = payload_text(payload_part(issue, "user"), "login")
    creator = await _actor(session, project, author)
    if creator is None:
        return
    data = _link_data(repo_name, issue)
    body = (payload_text(issue, "body") or "")[:BODY_MAX].strip()
    source = f"GitHub-Issue: [{repo_name}#{data.ref}]({data.url})"
    task = await tasks.add_task(
        session,
        TaskCreate(
            project_id=project.id,
            title=(data.title or f"{repo_name}#{data.ref}")[:TITLE_MAX],
            description_md=f"{body}\n\n---\n\n{source}" if body else source,
        ),
        creator,
    )
    await save_link(session, [task.id], data)
    await session.commit()


async def _has_time(session: AsyncSession, task: Task) -> bool:
    found = await session.scalar(
        select(exists().where(TimeEntry.task_id == task.id, TimeEntry.archived_at.is_(None)))
    )
    return bool(found)
