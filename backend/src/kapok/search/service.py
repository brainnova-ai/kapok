"""Search across tasks (key, title, description, comments), projects and customers.

Postgres full-text search with prefix terms, so results show up while typing. The
expressions come from db/search.py, the same ones the GIN indexes are built on.
"""

import re
import uuid
from datetime import date, timedelta

from sqlalchemy import ColumnElement, Select, String, UnaryExpression, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from kapok.comments.models import Comment
from kapok.customers.models import Customer
from kapok.dates import local_today
from kapok.db.search import SIMPLE, comment_document, plain_text, task_document, text_vector
from kapok.projects.models import Project, not_template
from kapok.projects.schemas import CustomerRef, ProjectRef
from kapok.search.schemas import ProjectHit, SearchResults, TaskHit, TaskMatch
from kapok.tasks.models import OPEN_STATUSES, Task, task_assignees
from kapok.tasks.schemas import TaskRef
from kapok.tasks.service import TASK_KEY
from kapok.time_entries.models import TimeEntry

# Plain text around the match, without highlight markers. The empty markers need quotes:
# unquoted, Postgres reads ",StopSel=" as the StartSel and keeps the default "</b>".
SNIPPET = 'MaxWords=14,MinWords=6,StartSel="",StopSel=""'
OTHER_HITS = 5  # projects and customers each
# Tasks the searcher logged time on in this many days come first among equal matches.
RECENT_DAYS = 60


def prefix_query(text: str) -> str | None:
    """Every word as a required prefix term: "rech kun" → "rech:* & kun:*". Only letters
    and digits pass, so typed input can't break the tsquery syntax."""
    words = re.findall(r"[^\W_]+", text.lower())
    return " & ".join(f"{word}:*" for word in words) or None


def _escape_like(text: str) -> str:
    return re.sub(r"([\\%_])", r"\\\1", text)


def _active[*Ts](query: Select[*Ts]) -> Select[*Ts]:
    """Tasks that aren't archived, in projects that are neither archived nor templates,
    with their project and parent."""
    return (
        query.join(Task.project)
        .options(joinedload(Task.project), joinedload(Task.parent))
        .where(
            Task.archived_at.is_(None),
            Project.archived_at.is_(None),
            not_template(),
        )
    )


def _recently_booked(user_id: uuid.UUID | None) -> list[UnaryExpression[date]]:
    """Ordering: the last day `user_id` logged time on the task within RECENT_DAYS, latest
    first, tasks without any last."""
    if user_id is None:
        return []
    last_day = (
        select(func.max(TimeEntry.work_date))
        .where(
            TimeEntry.task_id == Task.id,
            TimeEntry.user_id == user_id,
            TimeEntry.archived_at.is_(None),
            TimeEntry.work_date >= local_today() - timedelta(days=RECENT_DAYS),
        )
        .correlate(Task)
        .scalar_subquery()
    )
    return [last_day.desc().nulls_last()]


async def search(
    session: AsyncSession,
    text: str,
    *,
    limit: int,
    assignee_id: uuid.UUID | None = None,
    open_only: bool = False,
    booked_by: uuid.UUID | None = None,
) -> SearchResults:
    """`assignee_id` keeps only the tasks assigned to that person, `open_only` only the
    unfinished ones. Among tasks matching the same way (title or not), those `booked_by`
    logged time on lately come first, most recent first: "Meeting" finds your meeting
    task first."""
    text = text.strip()
    hits: list[TaskHit] = []
    seen: set[uuid.UUID] = set()
    only: list[ColumnElement[bool]] = []
    if assignee_id is not None:
        only.append(
            Task.id.in_(
                select(task_assignees.c.task_id).where(task_assignees.c.user_id == assignee_id)
            )
        )
    if open_only:
        only.append(Task.status.in_(OPEN_STATUSES))

    def add(task: Task, matched: TaskMatch, snippet: str | None = None) -> None:
        if task.id in seen or len(hits) >= limit:
            return
        seen.add(task.id)
        hits.append(
            TaskHit(
                task=TaskRef.model_validate(task),
                parent=TaskRef.model_validate(task.parent) if task.parent else None,
                project=ProjectRef.model_validate(task.project),
                status=task.status,
                matched=matched,
                snippet=snippet,
            )
        )

    # A key (ACME-4): that task first, then those whose number goes on (ACME-40, ...).
    if key := TASK_KEY.match(text):
        for task in await session.scalars(
            _active(select(Task))
            .where(
                Project.key == key.group(1).upper(),
                cast(Task.number, String).like(f"{key.group(2)}%"),
                *only,
            )
            .order_by(Task.number)
            .limit(limit)
        ):
            add(task, "key")

    if (terms := prefix_query(text)) is not None:
        query = func.to_tsquery(SIMPLE, terms)
        title = text_vector(Task.title)
        document = task_document(Task.title, Task.description_md)
        rows = await session.execute(
            _active(
                select(
                    Task,
                    title.op("@@")(query).label("in_title"),
                    func.ts_headline(SIMPLE, plain_text(Task.description_md), query, SNIPPET),
                )
            )
            .where(document.op("@@")(query), *only)
            .order_by(
                title.op("@@")(query).desc(),
                *_recently_booked(booked_by),
                func.ts_rank(document, query).desc(),
                Task.updated_at.desc(),
            )
            .limit(limit)
        )
        for task, in_title, snippet in rows:
            if in_title:
                add(task, "title")
            else:
                add(task, "description", snippet)

        # Comments on tasks (not the project chat), newest first: one snippet per task.
        comments = await session.execute(
            select(
                Comment.task_id,
                func.ts_headline(SIMPLE, plain_text(Comment.body_md), query, SNIPPET),
            )
            .join(Task, Comment.task_id == Task.id)
            .join(Project, Task.project_id == Project.id)
            .where(
                comment_document(Comment.body_md).op("@@")(query),
                Comment.archived_at.is_(None),
                Task.archived_at.is_(None),
                Project.archived_at.is_(None),
                not_template(),
                *only,
            )
            .order_by(Comment.created_at.desc())
            .limit(limit * 3)
        )
        snippets: dict[uuid.UUID, str] = {}
        for task_id, snippet in comments:
            if task_id is not None and task_id not in seen:
                snippets.setdefault(task_id, snippet)
        if snippets:
            found = await session.scalars(
                select(Task)
                .options(joinedload(Task.project), joinedload(Task.parent))
                .where(Task.id.in_(snippets))
            )
            tasks = {task.id: task for task in found}
            for task_id, snippet in snippets.items():
                add(tasks[task_id], "comment", snippet)

    escaped = _escape_like(text)
    projects = await session.scalars(
        select(Project)
        .options(joinedload(Project.customer))
        .where(
            Project.archived_at.is_(None),
            not_template(),  # templates have no customer to show
            Project.name.ilike(f"%{escaped}%", escape="\\")
            | Project.key.ilike(f"{escaped}%", escape="\\"),
        )
        .order_by(func.lower(Project.name))
        .limit(OTHER_HITS)
    )
    customers = await session.scalars(
        select(Customer)
        .where(
            Customer.archived_at.is_(None),
            Customer.name.ilike(f"%{escaped}%", escape="\\"),
        )
        .order_by(func.lower(Customer.name))
        .limit(OTHER_HITS)
    )
    return SearchResults(
        tasks=hits,
        projects=[
            ProjectHit(
                id=project.id,
                key=project.key,
                name=project.name,
                color=project.color,
                is_template=False,
                customer=CustomerRef.model_validate(project.customer),
            )
            for project in projects
        ],
        customers=[CustomerRef.model_validate(customer) for customer in customers],
    )
