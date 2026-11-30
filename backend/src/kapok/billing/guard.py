"""Locked (invoiced) months, enforced in one place: after each flush, before it can commit.

Every write to a time entry ends in a flush, whether it comes from a service or straight
from the ORM; so does moving a project (or a task) to another customer, which takes its
time along. The hook below collects the customer months such a flush touches, before and
after, and refuses (409) when any of them is locked; the flush is rolled back and the
request with it. Bulk `update()`/`delete()` statements skip the flush and this check, so
time entries, `Project.customer_id` and `Task.project_id` only change through the ORM.

Concurrency (READ COMMITTED): locking a month takes its customer row exclusively before
checking and inserting (billing.service); the check here takes the touched customer rows
shared (in id order, so writers can't deadlock each other) before reading the locks. So
the second of the two waits for the first to commit, then sees its result. Time entry
writes also take their projects' rows shared, so they and a project moving to another
customer wait for each other too, and the later one sees where the project's time went.
"""

import uuid
from collections.abc import Collection, Iterable
from datetime import date
from typing import cast

from fastapi import status
from sqlalchemy import ColumnElement, Date, event, func, select
from sqlalchemy.orm import Session, UOWTransaction
from sqlalchemy.orm.attributes import get_history

from kapok.billing.service import (
    ENTRY_LOCKED,
    PROJECT_MONTH_LOCKED,
    CustomerMonth,
    locked_months_query,
    month_of,
)
from kapok.customers.models import Customer
from kapok.errors import api_error
from kapok.projects.models import Project
from kapok.tasks.models import Task
from kapok.time_entries.models import TimeEntry


def install() -> None:
    """Registers the check for every session (once; repeated calls do nothing)."""
    if not event.contains(Session, "after_flush", _check_flush):
        event.listen(Session, "after_flush", _check_flush)


def _before[T](obj: object, attribute: str, current: T) -> T:
    """The value before this flush: `current`, unless the flush changes it. (The columns
    asked for here have `active_history`, so a changed one always knows its old value.)"""
    old = get_history(obj, attribute).deleted
    return cast(T, old[0]) if old else current


def _check_flush(session: Session, _flush_context: UOWTransaction) -> None:
    # The rows are written now, but `new`, `dirty`, `deleted` and the attribute history
    # still describe the flush.
    entry_days: set[tuple[uuid.UUID, date]] = set()  # (task, work date), before and after
    # (old, new) customer; None for a template, which has none (and no time entries).
    moved_projects: dict[uuid.UUID, tuple[uuid.UUID | None, uuid.UUID | None]] = {}
    moved_tasks: dict[uuid.UUID, tuple[uuid.UUID, uuid.UUID]] = {}  # (old, new) project
    changed = [obj for obj in session.dirty if session.is_modified(obj)]
    for obj in (*session.new, *changed, *session.deleted):
        if isinstance(obj, TimeEntry):
            # Any change counts, not only a move: the entry is part of the invoice.
            entry_days.add((obj.task_id, obj.work_date))
            entry_days.add(
                (_before(obj, "task_id", obj.task_id), _before(obj, "work_date", obj.work_date))
            )
        elif isinstance(obj, Project):
            if (old := _before(obj, "customer_id", obj.customer_id)) != obj.customer_id:
                moved_projects[obj.id] = (old, obj.customer_id)
        elif (
            isinstance(obj, Task)
            and (old := _before(obj, "project_id", obj.project_id)) != obj.project_id
        ):
            moved_tasks[obj.id] = (old, obj.project_id)
    if not (entry_days or moved_projects or moved_tasks):
        return

    task_projects: dict[uuid.UUID, uuid.UUID] = {}
    if entry_days:
        task_ids = {task_id for task_id, _ in entry_days}
        rows = session.execute(select(Task.id, Task.project_id).where(Task.id.in_(task_ids)))
        task_projects = dict(rows.all())
    project_customers = _lock_projects(
        session, {*task_projects.values(), *(p for pair in moved_tasks.values() for p in pair)}
    )

    entry_months = {
        (customer_id, month_of(day))
        for task_id, day in entry_days
        if (customer_id := project_customers[task_projects[task_id]]) is not None
    }
    for task_id, projects in moved_tasks.items():
        customers = [project_customers[project_id] for project_id in projects]
        entry_months |= _times(customers, _months(session, TimeEntry.task_id == task_id))
    project_months: set[CustomerMonth] = set()
    for project_id, customers in moved_projects.items():
        project_months |= _times(customers, _months(session, Task.project_id == project_id))

    touched = entry_months | project_months
    if not touched:
        return
    session.execute(
        select(Customer.id)
        .where(Customer.id.in_({customer_id for customer_id, _ in touched}))
        .order_by(Customer.id)
        .with_for_update(read=True)
    )
    rows = session.execute(locked_months_query(touched))
    locked = {(customer_id, month) for customer_id, month in rows}
    if locked & project_months:
        raise api_error(status.HTTP_409_CONFLICT, PROJECT_MONTH_LOCKED)
    if locked:
        raise api_error(status.HTTP_409_CONFLICT, ENTRY_LOCKED)


def _lock_projects(
    session: Session, project_ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, uuid.UUID | None]:
    """The projects' customers (None for a template), with their rows held shared until the
    commit (in id order). A project that moves to another customer meanwhile is waited for,
    then read as moved."""
    if not project_ids:
        return {}
    rows = session.execute(
        select(Project.id, Project.customer_id)
        .where(Project.id.in_(project_ids))
        .order_by(Project.id)
        .with_for_update(read=True)
    )
    return dict(rows.all())


def _months(session: Session, entries: ColumnElement[bool]) -> set[date]:
    """The months with time entries that match (archived ones too: in a locked month they
    can't be restored either, so they stay as they are)."""
    month = func.date_trunc("month", TimeEntry.work_date).cast(Date)
    query = (
        select(month)
        .distinct()
        .select_from(TimeEntry)
        .join(Task, TimeEntry.task_id == Task.id)
        .where(entries)
    )
    return set(session.scalars(query))


def _times(customers: Iterable[uuid.UUID | None], months: Collection[date]) -> set[CustomerMonth]:
    """Each customer's months; a template has no customer, so nothing of it can be locked."""
    return {
        (customer_id, month)
        for customer_id in customers
        if customer_id is not None
        for month in months
    }
