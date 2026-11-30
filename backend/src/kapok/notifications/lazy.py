"""Notifications that come from the state of things rather than from someone's doing:
tasks due soon or overdue, budgets running out, conflicts in the coming week's plan.
Nothing sends them when it happens; they're added when someone's notifications are read
(the list or the unread count), each once: partial unique indexes and
`on_conflict_do_nothing` keep a second read from adding them again. Who gets which is
decided by the rules right below."""

import logging
from collections.abc import Sequence
from datetime import date, timedelta
from time import monotonic
from typing import Any

from sqlalchemy import ColumnElement, exists, or_, select, true
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from kapok.dates import month_bounds
from kapok.notifications.kinds import NotificationKind
from kapok.notifications.models import Notification
from kapok.projects.budget import BudgetPeriod
from kapok.projects.models import Project, not_template
from kapok.tasks.models import OPEN_STATUSES, Task, task_assignees
from kapok.tasks.totals import project_budget_used_minutes
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User, UserRole
from kapok.workload import service as workload
from kapok.workload.conflicts import CellLoad

log = logging.getLogger(__name__)

# --- the rules: who hears about what --------------------------------------------------

# Reminders, for your own open tasks: due today or tomorrow, and overdue since up to this
# many days; older ones are on My Work ("Überfällig"), and a first look at the bell isn't
# flooded with them.
OVERDUE_DAYS = 7

# Budgets: the highest of these (in %) a budget has reached, once per project and budget
# (a monthly one each month). A changed budget can reach them again.
BUDGET_THRESHOLDS = (100, 80)
# Someone works on a project while assigned to one of its open tasks, or for this many
# days after logging time on it.
BUDGET_WORKED_DAYS = 28


def budget_recipient(user: User, today: date) -> ColumnElement[bool]:
    """Whether `user` hears about a project's budget (a condition on Project): an admin
    always, anyone else while they work on the project."""
    if user.role == UserRole.ADMIN:
        return true()
    assigned = exists().where(
        task_assignees.c.user_id == user.id,
        task_assignees.c.task_id == Task.id,
        Task.project_id == Project.id,
        Task.status.in_(OPEN_STATUSES),
        Task.archived_at.is_(None),
    )
    logged = exists().where(
        TimeEntry.user_id == user.id,
        TimeEntry.archived_at.is_(None),
        TimeEntry.work_date >= today - timedelta(days=BUDGET_WORKED_DAYS),
        TimeEntry.task_id == Task.id,
        Task.project_id == Project.id,
    )
    return or_(assigned, logged)


def budget_threshold(used: int, budget: int) -> int | None:
    """The highest threshold the used minutes have reached, if any (80: from 80 % on, as
    the budget bar turns orange; 100: used up)."""
    return next((percent for percent in BUDGET_THRESHOLDS if used * 100 >= budget * percent), None)


# The plan's conflicts are about one week: the coming one from the Friday before it (the
# week's plan is settled by then) until its Wednesday (later it isn't worth telling).
FRIDAY = 4
WEDNESDAY = 2


def plan_week(today: date) -> date | None:
    """The week (its Monday) the plan's conflicts are about on `today`: from Friday on the
    next one, until Wednesday the current one; none on Thursday."""
    monday = today - timedelta(days=today.weekday())
    if today.weekday() >= FRIDAY:
        return monday + timedelta(weeks=1)
    if today.weekday() <= WEDNESDAY:
        return monday
    return None


def plan_conflicts_for(user: User, cells: Sequence[CellLoad]) -> dict[str, int | None] | None:
    """What `user` hears about the week's conflicts (`cells`): their own week, if it's
    planned above their capacity, and for an admin how many conflicts there are in all
    (work nobody has included), in one notification. Nothing if neither applies."""
    own = next((cell for cell in cells if cell.person_id == user.id), None)
    count = len(cells) if user.role == UserRole.ADMIN and cells else None
    if own is None and count is None:
        return None
    return {
        "planned_minutes": own.minutes if own else None,
        "capacity_minutes": own.capacity if own else None,
        "conflict_count": count,
    }


# The week's conflicts are worked out at most this often (in this process), once for
# everyone: the notifications are read all the time, and the plan takes a while. Someone
# who has a notification for the week already doesn't need them.
PLAN_CHECK_SECONDS = 60 * 60
# By week and today: when they were worked out, and the conflicts.
_week_conflicts: dict[tuple[date, date], tuple[float, list[CellLoad]]] = {}


# --- adding them ----------------------------------------------------------------------


async def ensure_notifications(session: AsyncSession, user: User, today: date) -> None:
    """Adds the user's notifications that are due and still missing. Commits only when
    something is new, so reading the list can't set off live updates in a loop."""
    if not user.active:
        return
    added = [
        await _add_reminders(session, user, today),
        await _add_budgets(session, user, today),
        await _add_plan_conflicts(session, user, today),
    ]
    if any(added):
        await session.commit()


async def _insert(
    session: AsyncSession, kind: NotificationKind, key: Sequence[str], rows: list[dict[str, Any]]
) -> bool:
    """Adds the rows the kind's unique index (on `key`) doesn't have yet; whether any."""
    if not rows:
        return False
    result = await session.execute(
        insert(Notification)
        .values([{**row, "kind": kind} for row in rows])
        .on_conflict_do_nothing(index_elements=key, index_where=Notification.kind == kind)
        .returning(Notification.id)
    )
    return result.first() is not None


async def _add_reminders(session: AsyncSession, user: User, today: date) -> bool:
    """Reminders for the user's open tasks: "due soon" (due today or tomorrow) and
    "overdue" (due in the last OVERDUE_DAYS days), once per due date and kind; never for
    templates."""
    windows = {
        NotificationKind.DUE_SOON: (today, today + timedelta(days=1)),
        NotificationKind.OVERDUE: (today - timedelta(days=OVERDUE_DAYS), today - timedelta(days=1)),
    }
    assigned = select(task_assignees.c.task_id).where(task_assignees.c.user_id == user.id)
    added = False
    for kind, (first, last) in windows.items():
        if kind in user.notifications_off:
            continue
        found = await session.execute(
            select(Task.id, Task.project_id, Task.due_date)
            .join(Task.project)
            .where(
                Task.id.in_(assigned),
                Task.status.in_(OPEN_STATUSES),
                Task.archived_at.is_(None),
                Project.archived_at.is_(None),
                ~Project.is_template,
                Task.due_date.between(first, last),
            )
        )
        rows: list[dict[str, Any]] = [
            {"user_id": user.id, "project_id": project_id, "task_id": task_id, "due_date": day}
            for task_id, project_id, day in found
        ]
        added = await _insert(session, kind, ["user_id", "task_id", "due_date"], rows) or added
    return added


async def _add_budgets(session: AsyncSession, user: User, today: date) -> bool:
    """For each project whose budget the user hears about: the highest threshold its usage
    has reached (as the budget bar counts it), once per budget and month. Never for
    templates or archived projects, nor for a budget of 0."""
    if NotificationKind.BUDGET in user.notifications_off:
        return False
    month, _ = month_bounds(today)
    projects = await session.execute(
        select(
            Project.id,
            Project.budget_minutes,
            Project.budget_period,
            project_budget_used_minutes(today),
        ).where(
            Project.budget_minutes > 0,
            Project.archived_at.is_(None),
            not_template(),
            budget_recipient(user, today),
        )
    )
    rows: list[dict[str, Any]] = [
        {
            "user_id": user.id,
            "project_id": project_id,
            "threshold": threshold,
            "budget_minutes": budget,
            "period": month if period == BudgetPeriod.MONTHLY else None,
        }
        for project_id, budget, period, used in projects
        if budget is not None and (threshold := budget_threshold(used, budget)) is not None
    ]
    key = ["user_id", "project_id", "threshold", "budget_minutes", "period"]
    return await _insert(session, NotificationKind.BUDGET, key, rows)


async def _add_plan_conflicts(session: AsyncSession, user: User, today: date) -> bool:
    """The week's conflicts as far as the user hears about them (plan_conflicts_for), once
    per week, in the days plan_week names. If they can't be worked out, the other
    notifications still come; it's tried again on the next read."""
    week = plan_week(today)
    if week is None or NotificationKind.PLAN_CONFLICTS in user.notifications_off:
        return False
    has_one = await session.scalar(
        select(
            exists().where(
                Notification.user_id == user.id,
                Notification.kind == NotificationKind.PLAN_CONFLICTS,
                Notification.period == week,
            )
        )
    )
    if has_one:
        return False
    try:
        # A failed query only takes back what's in here, not the other notifications.
        async with session.begin_nested():
            cells = await _cached_week_conflicts(session, week, today)
    except Exception:
        log.exception("Couldn't work out the conflicts of the week of %s", week)
        return False
    told = plan_conflicts_for(user, cells)
    if told is None:
        return False
    row = {"user_id": user.id, "period": week, **told}
    return await _insert(session, NotificationKind.PLAN_CONFLICTS, ["user_id", "period"], [row])


async def _cached_week_conflicts(session: AsyncSession, week: date, today: date) -> list[CellLoad]:
    """The week's conflicts, worked out at most once per PLAN_CHECK_SECONDS."""
    now = monotonic()
    cached = _week_conflicts.get((week, today))
    if cached is not None and now - cached[0] < PLAN_CHECK_SECONDS:
        return cached[1]
    cells = await workload.get_week_conflicts(session, week=week, today=today)
    _week_conflicts.clear()  # other weeks and days are gone by
    _week_conflicts[(week, today)] = (now, cells)
    return cells
