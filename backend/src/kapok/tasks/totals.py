"""Estimated, logged and budget minutes per project and task, as correlated subqueries on
Project and Task."""

from datetime import date, timedelta
from typing import Any

from sqlalchemy import (
    BigInteger,
    ColumnElement,
    Date,
    ScalarSelect,
    and_,
    cast,
    func,
    literal,
    or_,
    select,
)
from sqlalchemy.orm import aliased

from kapok.config import get_settings
from kapok.dates import month_bounds
from kapok.projects.budget import RATE_DAYS, BudgetPeriod
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.time_entries.models import TimeEntry


def project_estimate_minutes(*, billable: bool | None = None) -> ScalarSelect[int | None]:
    """Sum of the non-archived tasks' estimates (Task.estimate_total_minutes): a parent's
    covers its subtasks', so theirs only count under a parent without one (or an archived
    one); empty if nothing is estimated. With `billable`, only the estimates of tasks that
    are (or aren't) billable, each by its own flag (the project's when it has none)."""
    parent = aliased(Task)
    query = (
        select(func.sum(Task.estimate_minutes))
        .outerjoin(parent, Task.parent_id == parent.id)
        .where(
            Task.project_id == Project.id,
            Task.archived_at.is_(None),
            or_(parent.estimate_minutes.is_(None), parent.archived_at.is_not(None)),
        )
    )
    if billable is not None:
        query = query.where(func.coalesce(Task.billable, Project.billable_default).is_(billable))
    return query.correlate(Project).scalar_subquery()


def task_logged_minutes(*, subtasks: bool) -> ScalarSelect[int]:
    """Finished, non-archived time on the task (and its non-archived subtasks).
    Running timers have no duration yet, so SUM skips them."""
    entry_task = aliased(Task)
    on_task = entry_task.id == Task.id
    if subtasks:
        on_task = or_(on_task, (entry_task.parent_id == Task.id) & entry_task.archived_at.is_(None))
    return (
        select(func.coalesce(func.sum(TimeEntry.duration_minutes), 0))
        .join(entry_task, TimeEntry.task_id == entry_task.id)
        .where(TimeEntry.archived_at.is_(None), on_task)
        .correlate(Task)
        .scalar_subquery()
    )


def project_logged_minutes() -> ScalarSelect[int]:
    """All finished time ever logged on the project (also on archived tasks)."""
    return (
        select(func.coalesce(func.sum(TimeEntry.duration_minutes), 0))
        .join(Task, TimeEntry.task_id == Task.id)
        .where(TimeEntry.archived_at.is_(None), Task.project_id == Project.id)
        .correlate(Project)
        .scalar_subquery()
    )


def task_estimate_total_minutes() -> ColumnElement[int | None]:
    """The task's estimate, which covers its subtasks'; without one, its non-archived
    subtasks' added up (Task.estimate_total_minutes); empty if none has one."""
    subtask = aliased(Task)
    subtasks = (
        select(func.sum(subtask.estimate_minutes))
        .where(subtask.parent_id == Task.id, subtask.archived_at.is_(None))
        .correlate(Task)
        .scalar_subquery()
    )
    return func.coalesce(Task.estimate_minutes, subtasks)


def entry_value_cents() -> ColumnElement[Any]:
    """What an entry is billed at: its hours rounded to two decimals times its saved rate,
    in whole cents (both rounded half up). The frontend's CSV and hours report use the
    same rule (entryAmountCents), so their lines add up to these totals. Bigint, since
    minutes times cents overflows a 32-bit integer quickly. Sum it over billable entries."""
    hundredths = (cast(TimeEntry.duration_minutes, BigInteger) * 100 + 30) // 60
    return (hundredths * TimeEntry.hourly_rate_cents + 50) // 100


def _in_budget(month: date) -> ColumnElement[bool]:
    """A total budget counts all time; a monthly one only the given day's month."""
    start, end = month_bounds(month)
    return or_(
        Project.budget_period == BudgetPeriod.TOTAL,
        and_(TimeEntry.work_date >= start, TimeEntry.work_date < end),
    )


def project_budget_used_minutes(month: date) -> ScalarSelect[int]:
    """Finished time against the budget (billable or not, also on archived tasks)."""
    return (
        select(func.coalesce(func.sum(TimeEntry.duration_minutes), 0))
        .join(Task, TimeEntry.task_id == Task.id)
        .where(TimeEntry.archived_at.is_(None), Task.project_id == Project.id, _in_budget(month))
        .correlate(Project)
        .scalar_subquery()
    )


def project_budget_recent_minutes(today: date) -> ScalarSelect[int]:
    """The same time, logged in the budget forecast's window, whatever the budget's period:
    the RATE_DAYS days before today, or since a younger project's creation day (as
    `rate_window_start`, so time dated before the project existed doesn't speed it up)."""
    created = cast(func.timezone(get_settings().time_zone, Project.created_at), Date)
    start = func.greatest(literal(today - timedelta(days=RATE_DAYS), Date), created)
    return (
        select(func.coalesce(func.sum(TimeEntry.duration_minutes), 0))
        .join(Task, TimeEntry.task_id == Task.id)
        .where(
            TimeEntry.archived_at.is_(None),
            Task.project_id == Project.id,
            TimeEntry.work_date >= start,
            TimeEntry.work_date < today,
        )
        .correlate(Project)
        .scalar_subquery()
    )


def project_budget_used_value_cents(month: date) -> ScalarSelect[int]:
    """The billable value of that time, in whole cents (per entry, like the reports)."""
    value = cast(
        func.coalesce(func.sum(entry_value_cents()).filter(TimeEntry.billable), 0),
        BigInteger,
    )
    return (
        select(value)
        .join(Task, TimeEntry.task_id == Task.id)
        .where(TimeEntry.archived_at.is_(None), Task.project_id == Project.id, _in_budget(month))
        .correlate(Project)
        .scalar_subquery()
    )
