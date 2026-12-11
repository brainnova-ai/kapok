import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from statistics import median
from typing import Any

from sqlalchemy import (
    BigInteger,
    ColumnExpressionArgument,
    Date,
    Row,
    Select,
    case,
    cast,
    exists,
    func,
    literal,
    select,
    true,
    type_coerce,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, joinedload, selectinload

from kapok.activity.models import ActivityEvent, ActivityKind
from kapok.config import get_settings
from kapok.costs.service import entry_cost_cents, entry_cost_rate
from kapok.customers.models import Customer
from kapok.dates import local_today, month_bounds
from kapok.projects.budget import BudgetPeriod
from kapok.projects.models import Project, not_template
from kapok.projects.schemas import CustomerRef, ProjectRef
from kapok.reports.schemas import (
    CustomerTime,
    EstimateAccuracy,
    EstimateAccuracyReport,
    PausedCustomer,
    PausedTask,
    ProjectEstimate,
    ProjectEstimateAccuracy,
    ProjectTime,
    TaskPersonTime,
    TaskTime,
    TimeReport,
    TimeTotals,
    UserEstimateAccuracy,
    UserTime,
    UserWeekTime,
)
from kapok.tasks.models import Task, TaskStatus, task_assignees
from kapok.tasks.schemas import TaskRef
from kapok.tasks.totals import (
    entry_value_cents,
    project_budget_used_minutes,
    project_estimate_minutes,
    project_logged_minutes,
    task_estimate_total_minutes,
    task_logged_minutes,
)
from kapok.time_entries.models import TimeEntry
from kapok.time_entries.schemas import TimeEntryTaskRef
from kapok.users.models import User
from kapok.users.schemas import UserRef


def _sum(
    value: ColumnExpressionArgument[Any], where: ColumnExpressionArgument[bool] | None = None
) -> Any:
    total = func.sum(value) if where is None else func.sum(value).filter(where)
    return func.coalesce(total, 0)


_minutes = TimeEntry.duration_minutes
_unrated = TimeEntry.billable & TimeEntry.hourly_rate_cents.is_(None)
_TOTALS = (
    _sum(_minutes).label("total_minutes"),
    _sum(_minutes, TimeEntry.billable).label("billable_minutes"),
    cast(_sum(entry_value_cents(), TimeEntry.billable), BigInteger).label("billable_value_cents"),
    _sum(_minutes, _unrated).label("unrated_billable_minutes"),
)
# Internal costs (admins only): all time, billable or not. Both read the entry's cost
# rate from the joined lookup (see time_report), so it runs once per entry.
_cost_rate = entry_cost_rate()
_hourly_cost = _cost_rate.c.hourly_cost_cents
_COSTS = (
    cast(_sum(entry_cost_cents(_hourly_cost)), BigInteger).label("cost_cents"),
    _sum(_minutes, _hourly_cost.is_(None)).label("uncosted_minutes"),
)


def _totals(row: Row[Any], *, with_costs: bool) -> dict[str, Any]:
    return {
        "total_minutes": row.total_minutes,
        "billable_minutes": row.billable_minutes,
        "billable_value_cents": row.billable_value_cents,
        "unrated_billable_minutes": row.unrated_billable_minutes,
        "cost_cents": row.cost_cents if with_costs else None,
        "uncosted_minutes": row.uncosted_minutes if with_costs else None,
    }


def _summed_totals(rows: Sequence[Row[Any]], *, with_costs: bool) -> dict[str, Any]:
    """`_totals` of several rows added up."""
    totals = [_totals(row, with_costs=with_costs) for row in rows]
    return {
        key: None if first is None else sum(row[key] for row in totals)
        for key, first in totals[0].items()
    }


@dataclass(frozen=True)
class EntryFilters:
    """The entries the time reports count: stopped, non-archived ones in the date range
    (both days included) of the given people, projects, customers and task categories
    (empty: all)."""

    date_from: date
    date_to: date
    user_ids: Sequence[uuid.UUID] = ()
    project_ids: Sequence[uuid.UUID] = ()
    customer_ids: Sequence[uuid.UUID] = ()
    # The tasks' categories (empty: all, with or without one).
    category_ids: Sequence[uuid.UUID] = ()

    def select(self, *columns: Any) -> Select[*tuple[Any, ...]]:
        """`columns` of the matching entries, joined with their task, project, customer
        and person."""
        query = (
            select(*columns)
            .select_from(TimeEntry)
            .join(TimeEntry.task)
            .join(Task.project)
            .join(Project.customer)
            .join(TimeEntry.user)
            .where(
                not_template(),
                TimeEntry.archived_at.is_(None),
                TimeEntry.duration_minutes.is_not(None),
                TimeEntry.work_date >= self.date_from,
                TimeEntry.work_date <= self.date_to,
            )
        )
        if self.user_ids:
            query = query.where(TimeEntry.user_id.in_(self.user_ids))
        if self.project_ids:
            query = query.where(Task.project_id.in_(self.project_ids))
        if self.customer_ids:
            query = query.where(Project.customer_id.in_(self.customer_ids))
        if self.category_ids:
            query = query.where(Task.category_id.in_(self.category_ids))
        return query


def _totals_by(
    filters: EntryFilters, *group_cols: Any, with_costs: bool
) -> Select[*tuple[Any, ...]]:
    """The totals (and costs) of the matching entries, per `group_cols`."""
    query = filters.select(*group_cols, *_TOTALS)
    if with_costs:
        # LEFT: entries without a cost rate still count.
        query = query.add_columns(*_COSTS).outerjoin(_cost_rate, true())
    return query.group_by(*group_cols)


async def time_report(
    session: AsyncSession, filters: EntryFilters, *, with_costs: bool = False
) -> TimeReport:
    """`with_costs` adds the internal costs (admins only)."""
    totals = (await session.execute(_totals_by(filters, with_costs=with_costs))).one()

    customer_cols = (Customer.id, Customer.name)
    customers = await session.execute(
        _totals_by(filters, *customer_cols, with_costs=with_costs).order_by(
            func.lower(Customer.name)
        )
    )

    project_cols = (
        Project.id,
        Project.key,
        Project.name,
        Project.color,
        Project.budget_minutes,
        Project.budget_period,
        Customer.id.label("customer_id"),
        Customer.name.label("customer_name"),
    )
    projects = list(
        await session.execute(
            _totals_by(filters, *project_cols, with_costs=with_costs).order_by(
                func.lower(Customer.name), func.lower(Project.name)
            )
        )
    )
    # A monthly budget shows the range's last month, but never one still to come:
    # "this year" means this month, not December.
    budget_day = min(filters.date_to, local_today())
    lifetime = await _project_lifetime(session, [row.id for row in projects], month=budget_day)
    report_month, _ = month_bounds(budget_day)

    user_cols = (User.id, User.name, User.avatar_url)
    users = await session.execute(
        _totals_by(filters, *user_cols, with_costs=with_costs).order_by(func.lower(User.name))
    )

    week = cast(func.date_trunc("week", TimeEntry.work_date), TimeEntry.work_date.type)
    weeks = await session.execute(
        filters.select(TimeEntry.user_id, week.label("week_start"), *_TOTALS[:2])
        .group_by(TimeEntry.user_id, week)
        .order_by(week)
    )

    return TimeReport(
        totals=TimeTotals(**_totals(totals, with_costs=with_costs)),
        by_customer=[
            CustomerTime(
                customer=CustomerRef(id=row.id, name=row.name),
                **_totals(row, with_costs=with_costs),
            )
            for row in customers
        ],
        by_project=[
            ProjectTime(
                project=ProjectRef(
                    id=row.id, key=row.key, name=row.name, color=row.color, is_template=False
                ),
                customer=CustomerRef(id=row.customer_id, name=row.customer_name),
                budget_minutes=row.budget_minutes,
                budget_period=row.budget_period,
                budget_used_minutes=lifetime[row.id].budget_used_minutes,
                budget_month=report_month if row.budget_period == BudgetPeriod.MONTHLY else None,
                logged_minutes=lifetime[row.id].logged_minutes,
                estimate_minutes=lifetime[row.id].estimate_minutes,
                **_totals(row, with_costs=with_costs),
            )
            for row in projects
        ],
        by_user=[
            UserTime(
                user=UserRef(id=row.id, name=row.name, avatar_url=row.avatar_url),
                **_totals(row, with_costs=with_costs),
            )
            for row in users
        ],
        by_user_week=[
            UserWeekTime(
                user_id=row.user_id,
                week_start=row.week_start,
                total_minutes=row.total_minutes,
                billable_minutes=row.billable_minutes,
            )
            for row in weeks
        ],
        estimates=await _estimates(
            session, project_ids=filters.project_ids, customer_ids=filters.customer_ids
        ),
    )


async def task_time_report(
    session: AsyncSession, filters: EntryFilters, *, with_costs: bool = False
) -> list[TaskTime]:
    """The tasks worked on in the date range, most time first; the same entries as
    time_report. `with_costs` adds the internal costs (admins only)."""
    parent = aliased(Task)
    task_cols = (
        Task.id,
        Task.number,
        Task.title,
        Task.status,
        parent.id.label("parent_id"),
        parent.number.label("parent_number"),
        parent.title.label("parent_title"),
        Project.id.label("project_id"),
        Project.key,
        Project.name,
        Project.color,
        Customer.id.label("customer_id"),
        Customer.name.label("customer_name"),
    )
    user_cols = (User.id.label("user_id"), User.name.label("user_name"), User.avatar_url)
    # One row per task and person, in one query, so the people add up to the task.
    rows = await session.execute(
        _totals_by(filters, *task_cols, *user_cols, with_costs=with_costs)
        .add_columns(
            func.max(TimeEntry.work_date).label("last_work_date"),
            # Like on the task page: subtasks included, regardless of the filters.
            task_estimate_total_minutes().label("estimate_total_minutes"),
            task_logged_minutes(subtasks=True).label("logged_total_minutes"),
        )
        .outerjoin(parent, Task.parent_id == parent.id)
    )
    by_task: dict[uuid.UUID, list[Row[Any]]] = {}
    for row in rows:
        by_task.setdefault(row.id, []).append(row)
    for people in by_task.values():
        people.sort(key=lambda row: (-row.total_minutes, row.user_name.lower(), row.user_id))
    groups = sorted(
        by_task.values(),
        key=lambda people: (
            -sum(row.total_minutes for row in people),
            people[0].key,
            people[0].number,
        ),
    )
    return [_task_time(people, with_costs=with_costs) for people in groups]


def _task_time(people: Sequence[Row[Any]], *, with_costs: bool) -> TaskTime:
    """A task from its rows in task_time_report, one per person (most time first)."""
    row = people[0]
    return TaskTime(
        task=TimeEntryTaskRef(
            id=row.id,
            key=f"{row.key}-{row.number}",
            title=row.title,
            parent=None
            if row.parent_id is None
            else TaskRef(
                id=row.parent_id,
                key=f"{row.key}-{row.parent_number}",
                title=row.parent_title,
            ),
        ),
        project=ProjectRef(
            id=row.project_id, key=row.key, name=row.name, color=row.color, is_template=False
        ),
        customer=CustomerRef(id=row.customer_id, name=row.customer_name),
        status=row.status,
        estimate_total_minutes=row.estimate_total_minutes,
        logged_total_minutes=row.logged_total_minutes,
        last_work_date=max(person.last_work_date for person in people),
        people=[
            TaskPersonTime(
                user=UserRef(
                    id=person.user_id, name=person.user_name, avatar_url=person.avatar_url
                ),
                total_minutes=person.total_minutes,
            )
            for person in people
        ],
        **_summed_totals(people, with_costs=with_costs),
    )


async def _estimates(
    session: AsyncSession,
    *,
    project_ids: Sequence[uuid.UUID],
    customer_ids: Sequence[uuid.UUID],
) -> list[ProjectEstimate]:
    estimate = project_estimate_minutes().label("estimate_minutes")
    query = (
        select(
            Project.id,
            Project.key,
            Project.name,
            Project.color,
            Customer.id.label("customer_id"),
            Customer.name.label("customer_name"),
            estimate,
            project_estimate_minutes(billable=False).label("non_billable_estimate_minutes"),
            project_logged_minutes().label("logged_minutes"),
        )
        .join(Project.customer)
        .where(Project.archived_at.is_(None), not_template())
        .order_by(func.lower(Customer.name), func.lower(Project.name))
    )
    if project_ids:
        query = query.where(Project.id.in_(project_ids))
    if customer_ids:
        query = query.where(Project.customer_id.in_(customer_ids))
    rows = await session.execute(query)
    return [
        ProjectEstimate(
            project=ProjectRef(
                id=row.id, key=row.key, name=row.name, color=row.color, is_template=False
            ),
            customer=CustomerRef(id=row.customer_id, name=row.customer_name),
            estimate_minutes=row.estimate_minutes,
            non_billable_estimate_minutes=row.non_billable_estimate_minutes or 0,
            logged_minutes=row.logged_minutes,
        )
        for row in rows
        if row.estimate_minutes is not None
    ]


async def _project_lifetime(
    session: AsyncSession, project_ids: Sequence[uuid.UUID], *, month: date
) -> dict[uuid.UUID, Row[uuid.UUID, int, int, int | None]]:
    """Budget, logged and estimated minutes per project, regardless of the report's
    filters; monthly budgets count the given day's month."""
    if not project_ids:
        return {}
    rows = await session.execute(
        select(
            Project.id,
            project_budget_used_minutes(month).label("budget_used_minutes"),
            project_logged_minutes().label("logged_minutes"),
            project_estimate_minutes().label("estimate_minutes"),
        ).where(Project.id.in_(project_ids))
    )
    return {row.id: row for row in rows}


def _accuracy(ratios: Sequence[float]) -> dict[str, Any]:
    return {
        "median_ratio": median(ratios),
        "task_count": len(ratios),
        "unlogged_count": sum(1 for ratio in ratios if ratio == 0),
    }


async def estimate_accuracy_report(
    session: AsyncSession,
    *,
    date_from: date,
    date_to: date,
    user_ids: Sequence[uuid.UUID] = (),
    project_ids: Sequence[uuid.UUID] = (),
    customer_ids: Sequence[uuid.UUID] = (),
) -> EstimateAccuracyReport:
    """Done tasks finished in the date range (both days included, in the team's time
    zone); see EstimateAccuracyReport. The person filter keeps their tasks (as an
    assignee). Archived tasks and estimates of 0 don't count; tasks in archived projects
    do, like their time in the time report."""
    # The last change to done: a task reopened and done again counts when it was done again.
    # A task created as done has none: it was finished when it was created. One finished
    # before the history was kept (no "created" in it either) counts at its last change.
    finished = (
        select(ActivityEvent.task_id, func.max(ActivityEvent.created_at).label("finished_at"))
        .where(
            ActivityEvent.kind == ActivityKind.STATUS,
            ActivityEvent.new_value == literal(TaskStatus.DONE.value, JSONB),
        )
        .group_by(ActivityEvent.task_id)
        .subquery()
    )
    in_history = exists().where(
        ActivityEvent.task_id == Task.id, ActivityEvent.kind == ActivityKind.CREATED
    )
    finished_at = func.coalesce(
        finished.c.finished_at, case((in_history, Task.created_at), else_=Task.updated_at)
    )
    finished_on = cast(func.timezone(get_settings().time_zone, finished_at), Date)
    # A parent's estimate covers its subtasks, so their time counts for it (and for each
    # estimated subtask on its own too).
    logged = task_logged_minutes(subtasks=True)
    query = (
        select(
            Task.id,
            Task.estimate_minutes,
            logged.label("logged_minutes"),
            Project.id.label("project_id"),
            Project.key,
            Project.name,
            Project.color,
            Customer.id.label("customer_id"),
            Customer.name.label("customer_name"),
        )
        .outerjoin(finished, finished.c.task_id == Task.id)
        .join(Task.project)
        .join(Project.customer)
        .where(
            Task.status == TaskStatus.DONE,
            Task.estimate_minutes > 0,
            Task.archived_at.is_(None),
            not_template(),
            finished_on >= date_from,
            finished_on <= date_to,
        )
        .order_by(func.lower(Customer.name), func.lower(Project.name), Project.id)
    )
    if user_ids:
        assigned = select(task_assignees.c.task_id).where(task_assignees.c.user_id.in_(user_ids))
        query = query.where(Task.id.in_(assigned))
    if project_ids:
        query = query.where(Task.project_id.in_(project_ids))
    if customer_ids:
        query = query.where(Project.customer_id.in_(customer_ids))
    tasks = list(await session.execute(query))
    ratio = {row.id: row.logged_minutes / row.estimate_minutes for row in tasks}

    by_project: dict[uuid.UUID, tuple[ProjectRef, CustomerRef, list[float]]] = {}
    for row in tasks:
        _, _, ratios = by_project.setdefault(
            row.project_id,
            (
                ProjectRef(
                    id=row.project_id,
                    key=row.key,
                    name=row.name,
                    color=row.color,
                    is_template=False,
                ),
                CustomerRef(id=row.customer_id, name=row.customer_name),
                [],
            ),
        )
        ratios.append(ratio[row.id])

    by_user: dict[uuid.UUID, tuple[UserRef, list[float]]] = {}
    if ratio:
        assignees = (
            select(task_assignees.c.task_id, User.id, User.name, User.avatar_url)
            .join(User, User.id == task_assignees.c.user_id)
            .where(task_assignees.c.task_id.in_(list(ratio)))
            .order_by(func.lower(User.name), User.id)
        )
        if user_ids:
            assignees = assignees.where(task_assignees.c.user_id.in_(user_ids))
        for row in await session.execute(assignees):
            _, ratios = by_user.setdefault(
                row.id, (UserRef(id=row.id, name=row.name, avatar_url=row.avatar_url), [])
            )
            ratios.append(ratio[row.task_id])

    return EstimateAccuracyReport(
        overall=EstimateAccuracy(**_accuracy(list(ratio.values()))) if ratio else None,
        by_user=[
            UserEstimateAccuracy(user=user, **_accuracy(ratios))
            for user, ratios in by_user.values()
        ],
        by_project=[
            ProjectEstimateAccuracy(project=project, customer=customer, **_accuracy(ratios))
            for project, customer, ratios in by_project.values()
        ],
    )


async def paused_report(
    session: AsyncSession,
    *,
    project_ids: Sequence[uuid.UUID],
    customer_ids: Sequence[uuid.UUID],
) -> list[PausedCustomer]:
    """Paused tasks (not archived) in active projects, per customer, the longest paused
    first."""
    # Since the last time it was set to paused (by hand or through Claude); tasks paused
    # before the history kept that (they were "waiting" then) fall back to their last change.
    paused_at = (
        select(func.max(ActivityEvent.created_at))
        .where(
            ActivityEvent.task_id == Task.id,
            ActivityEvent.kind == ActivityKind.STATUS,
            ActivityEvent.new_value == type_coerce(TaskStatus.PAUSED.value, JSONB),
        )
        .scalar_subquery()
    )
    since = func.coalesce(paused_at, Task.updated_at).label("since")
    query = (
        select(Task, since)
        .join(Task.project)
        .join(Project.customer)
        .options(
            joinedload(Task.project).joinedload(Project.customer), selectinload(Task.assignees)
        )
        .where(
            Task.status == TaskStatus.PAUSED,
            Task.archived_at.is_(None),
            Project.archived_at.is_(None),
            not_template(),
        )
        # Ties (paused in the same instant) by age: ids are UUIDv7.
        .order_by(func.lower(Customer.name), Customer.id, since, Task.id)
    )
    if project_ids:
        query = query.where(Task.project_id.in_(project_ids))
    if customer_ids:
        query = query.where(Project.customer_id.in_(customer_ids))

    by_customer: dict[uuid.UUID, PausedCustomer] = {}
    for task, paused_since in (await session.execute(query)).all():
        customer = task.project.customer
        assert customer is not None  # joined above; templates have none
        group = by_customer.setdefault(
            customer.id,
            PausedCustomer(customer=CustomerRef.model_validate(customer), tasks=[]),
        )
        group.tasks.append(
            PausedTask(
                task=TaskRef.model_validate(task),
                project=ProjectRef.model_validate(task.project),
                paused_since=paused_since,
                assignees=[UserRef.model_validate(user) for user in task.assignees],
            )
        )
    return list(by_customer.values())
