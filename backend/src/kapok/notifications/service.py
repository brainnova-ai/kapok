import re
import uuid
from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime

from fastapi import status
from sqlalchemy import Select, and_, exists, func, or_, select, union, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import contains_eager, joinedload

from kapok.comments.models import Comment, ReactionEmoji
from kapok.dates import local_date, month_bounds
from kapok.db.search import MARKDOWN_TO_PLAIN
from kapok.errors import api_error
from kapok.notifications.kinds import NotificationKind
from kapok.notifications.models import Notification
from kapok.notifications.schemas import (
    NotificationBudget,
    NotificationComment,
    NotificationPlan,
    NotificationRead,
)
from kapok.projects.budget import BudgetPeriod, budget_forecast
from kapok.projects.models import Project, project_owners
from kapok.projects.schemas import ProjectRef
from kapok.tasks.models import OPEN_STATUSES, Task, TaskStatus, task_assignees
from kapok.tasks.schemas import TaskRef
from kapok.tasks.totals import project_budget_recent_minutes, project_budget_used_minutes
from kapok.users.models import User
from kapok.users.schemas import UserRef

NOT_FOUND = "notification_not_found"
LIST_LIMIT = 50  # one page of the bell's list
LIST_LIMIT_MAX = 500
EXCERPT_LENGTH = 140
REMINDERS = (NotificationKind.DUE_SOON, NotificationKind.OVERDUE)

# Comment previews as plain text, like the search's snippets (mentions read as "@Anna").
PLAIN_TEXT = [(re.compile(pattern), replacement) for pattern, replacement in MARKDOWN_TO_PLAIN]


async def notify(
    session: AsyncSession,
    kind: NotificationKind,
    recipients: Iterable[uuid.UUID],
    *,
    actor: User,
    project_id: uuid.UUID,
    task_id: uuid.UUID | None = None,
    comment_id: uuid.UUID | None = None,
    status: TaskStatus | None = None,
    reaction: ReactionEmoji | None = None,
) -> None:
    """Adds a notification for each recipient, except the actor (nobody is told about
    their own doing), inactive people and those who switched this kind off. Nothing in a
    template notifies: templates aren't worked on. The caller commits."""
    ids = set(recipients) - {actor.id}
    if not ids:
        return
    if await session.scalar(select(Project.is_template).where(Project.id == project_id)):
        return
    wanted = await session.scalars(
        select(User.id).where(
            User.id.in_(ids), User.active, ~User.notifications_off.contains([kind])
        )
    )
    session.add_all(
        Notification(
            user_id=user_id,
            kind=kind,
            actor_id=actor.id,
            project_id=project_id,
            task_id=task_id,
            comment_id=comment_id,
            status=status,
            reaction=reaction,
        )
        for user_id in wanted
    )


async def involved(session: AsyncSession, task_id: uuid.UUID) -> set[uuid.UUID]:
    """Everyone involved in a task, who hears about its status changes and new comments:
    its assignees, whoever created it, and whoever commented on it."""
    people = union(
        select(task_assignees.c.user_id).where(task_assignees.c.task_id == task_id),
        select(Task.created_by_id).where(Task.id == task_id),
        select(Comment.author_id).where(Comment.task_id == task_id, Comment.archived_at.is_(None)),
    )
    return {user_id for user_id in await session.scalars(people) if user_id is not None}


async def chat_involved(session: AsyncSession, project_id: uuid.UUID) -> set[uuid.UUID]:
    """Who hears about new messages in a project's chat: its owners, everyone else only
    when mentioned. Having written in it doesn't count: old chats (some imported) made
    people hear about projects they were long done with."""
    owners = select(project_owners.c.user_id).where(project_owners.c.project_id == project_id)
    return set(await session.scalars(owners))


def _with_details(query: Select[Notification]) -> Select[Notification]:
    """Everything NotificationRead needs, so nothing lazy-loads later. For queries from
    `_visible`: the project, task and comment come from its joins (joined again, the query
    took Postgres longer to plan than to run)."""
    return query.options(
        joinedload(Notification.actor),
        contains_eager(Notification.project),
        contains_eager(Notification.task).joinedload(Task.project),
        contains_eager(Notification.comment),
    )


def _visible(user: User, today: date) -> Select[Notification]:
    """The user's notifications whose task, project and comment still exist unarchived. A
    reminder shows only while it still applies: the task is open, the user still assigned,
    and its due date the one the reminder was about (a new date gets its own reminder). So
    does a budget notification: the project still has that budget, and a monthly one is
    still in that month."""
    still_assigned = exists().where(
        task_assignees.c.task_id == Notification.task_id,
        task_assignees.c.user_id == Notification.user_id,
    )
    reminder_applies = and_(
        Task.status.in_(OPEN_STATUSES), Task.due_date == Notification.due_date, still_assigned
    )
    month, _ = month_bounds(today)
    budget_applies = and_(
        Project.budget_minutes == Notification.budget_minutes,
        or_(
            and_(Project.budget_period == BudgetPeriod.TOTAL, Notification.period.is_(None)),
            and_(Project.budget_period == BudgetPeriod.MONTHLY, Notification.period == month),
        ),
    )
    return (
        select(Notification)
        .outerjoin(Notification.project)  # none for the plan's conflicts
        .outerjoin(Notification.task)
        .outerjoin(Notification.comment)
        .where(
            Notification.user_id == user.id,
            Project.archived_at.is_(None),
            Task.archived_at.is_(None),
            Comment.archived_at.is_(None),
            or_(Notification.kind.not_in(REMINDERS), reminder_applies),
            or_(Notification.kind != NotificationKind.BUDGET, budget_applies),
        )
    )


async def list_notifications(
    session: AsyncSession,
    user: User,
    today: date,
    *,
    unread_only: bool = False,
    limit: int = LIST_LIMIT,
) -> list[Notification]:
    """The latest `limit` notifications, newest first."""
    query = (
        _with_details(_visible(user, today))
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .limit(limit)
    )
    if unread_only:
        query = query.where(Notification.read_at.is_(None))
    return list(await session.scalars(query))


async def count_unread(session: AsyncSession, user: User, today: date) -> int:
    count = await session.scalar(
        _visible(user, today)
        .where(Notification.read_at.is_(None))
        .with_only_columns(func.count())
        .order_by(None)
    )
    return count or 0


async def unread_since(
    session: AsyncSession, user: User, today: date, since: datetime, *, limit: int
) -> list[Notification]:
    """The morning digest's news (mail/): unread notifications since `since`, newest
    first, without reminders (the digest lists the due tasks itself) and without mentions
    that went out by email already."""
    query = (
        _with_details(_visible(user, today))
        .where(
            Notification.read_at.is_(None),
            Notification.created_at >= since,
            Notification.kind.not_in(REMINDERS),
            Notification.emailed_at.is_(None),
        )
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .limit(limit)
    )
    return list(await session.scalars(query))


async def update_notification(
    session: AsyncSession, notification_id: uuid.UUID, user: User, today: date, *, read: bool
) -> Notification:
    notification = await session.scalar(
        select(Notification).where(
            Notification.id == notification_id, Notification.user_id == user.id
        )
    )
    if notification is None:
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    notification.read_at = (notification.read_at or datetime.now(UTC)) if read else None
    await session.commit()
    updated = await session.scalar(
        _with_details(_visible(user, today))
        .where(Notification.id == notification_id)
        .execution_options(populate_existing=True)
    )
    if updated is None:  # archived meanwhile, or it no longer applies
        raise api_error(status.HTTP_404_NOT_FOUND, NOT_FOUND)
    return updated


async def read_notifications(
    session: AsyncSession,
    user: User,
    *,
    task_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None,
) -> None:
    """Marks the user's notifications as read: all, those on one task (not its due-date
    reminders, which stay until dealt with), or those in one project's own chat."""
    query = update(Notification).where(
        Notification.user_id == user.id, Notification.read_at.is_(None)
    )
    if task_id is not None:
        query = query.where(
            Notification.task_id == task_id,
            Notification.kind.not_in(REMINDERS),
        )
    elif project_id is not None:
        query = query.where(
            Notification.project_id == project_id,
            Notification.task_id.is_(None),
            Notification.comment_id.is_not(None),  # not those about its budget
        )
    await session.execute(query.values(read_at=datetime.now(UTC)))
    await session.commit()


def excerpt(body_md: str) -> str:
    """The start of a comment as plain text (mentions as "@Name", links as their text, no
    Markdown marks), whitespace collapsed, cut at a word."""
    text = body_md
    for pattern, replacement in PLAIN_TEXT:
        text = pattern.sub(replacement, text)
    text = " ".join(text.split())
    if len(text) <= EXCERPT_LENGTH:
        return text
    return text[:EXCERPT_LENGTH].rsplit(" ", 1)[0] + " …"


async def to_reads(
    session: AsyncSession, notifications: Sequence[Notification], today: date
) -> list[NotificationRead]:
    """The notifications as the API shows them. Budget forecasts are worked out now, from
    the projects' current pace (projects/budget.py), not stored."""
    budget_projects = {
        notification.project_id
        for notification in notifications
        if notification.kind == NotificationKind.BUDGET and notification.project_id is not None
    }
    usage: dict[uuid.UUID, tuple[int, int]] = {}
    if budget_projects:
        rows = await session.execute(
            select(
                Project.id,
                project_budget_used_minutes(today),
                project_budget_recent_minutes(today),
            ).where(Project.id.in_(budget_projects))
        )
        usage = {project_id: (used, recent) for project_id, used, recent in rows}
    return [_to_read(notification, usage, today) for notification in notifications]


def _budget(
    notification: Notification, usage: dict[uuid.UUID, tuple[int, int]], today: date
) -> NotificationBudget | None:
    """A budget notification's numbers. It shows only while its project has that budget
    (see _visible), so the forecast is the project's."""
    project = notification.project
    if (
        notification.kind != NotificationKind.BUDGET
        or project is None
        or notification.threshold is None
        or notification.budget_minutes is None
    ):
        return None
    used, recent = usage.get(project.id, (0, 0))
    forecast = budget_forecast(
        notification.budget_minutes,
        project.budget_period,
        used=used,
        recent=recent,
        today=today,
        created=local_date(project.created_at),
    )
    return NotificationBudget(
        threshold=notification.threshold,
        budget_minutes=notification.budget_minutes,
        month=notification.period,
        runs_out_on=forecast.runs_out_on,
        forecast_minutes=forecast.forecast_minutes,
    )


def _plan(notification: Notification) -> NotificationPlan | None:
    if notification.kind != NotificationKind.PLAN_CONFLICTS or notification.period is None:
        return None
    return NotificationPlan(
        week=notification.period,
        planned_minutes=notification.planned_minutes,
        capacity_minutes=notification.capacity_minutes,
        conflict_count=notification.conflict_count,
    )


def _to_read(
    notification: Notification, usage: dict[uuid.UUID, tuple[int, int]], today: date
) -> NotificationRead:
    comment = notification.comment
    project = notification.project
    return NotificationRead(
        id=notification.id,
        kind=notification.kind,
        actor=UserRef.model_validate(notification.actor) if notification.actor else None,
        project=ProjectRef.model_validate(project) if project else None,
        task=TaskRef.model_validate(notification.task) if notification.task else None,
        comment=NotificationComment(id=comment.id, excerpt=excerpt(comment.body_md))
        if comment
        else None,
        status=notification.status,
        reaction=notification.reaction,
        due_date=notification.due_date,
        budget=_budget(notification, usage, today),
        plan=_plan(notification),
        read_at=notification.read_at,
        created_at=notification.created_at,
    )
