"""The plan: loads tasks, reservations and capacity for the engine and turns its result
into the API's."""

import uuid
from collections import defaultdict
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from kapok.allocations import service as allocations
from kapok.capacity import service as capacity
from kapok.capacity.schemas import TeamCapacity
from kapok.customers.models import Customer
from kapok.errors import api_error
from kapok.google_calendar import events as calendar
from kapok.projects.models import Project
from kapok.tasks import service as tasks
from kapok.tasks.models import OPEN_STATUSES, Task, TaskStatus
from kapok.tasks.schemas import TaskBulkUpdate, TaskRef
from kapok.tasks.totals import project_budget_used_minutes
from kapok.time_entries.models import TimeEntry
from kapok.users.models import User
from kapok.workload import conflicts, days, engine, forecast
from kapok.workload.engine import Assignee, Horizon, PlanTask, Reservation, WorkloadSource
from kapok.workload.schemas import (
    BudgetPlan,
    DayPlan,
    DayPlanDay,
    DayPlanPerson,
    DayPlanWork,
    ForecastProject,
    ForecastTask,
    UndatedWork,
    Workload,
    WorkloadCapacity,
    WorkloadCell,
    WorkloadConflict,
    WorkloadConflicts,
    WorkloadForecast,
    WorkloadItem,
    WorkloadPerson,
    WorkloadPreview,
    WorkloadProject,
    WorkloadSuggestion,
    WorkloadUnit,
)

RANGE_TOO_LONG = "workload_range_too_long"
DATE_OUT_OF_RANGE = "workload_date_out_of_range"
# The most weeks one request may plan (half a year); a choice for the page, the capacity
# could go further.
MAX_WEEKS = 26
# How far from today the weeks may start, either way, and how far ahead the capacity is
# loaded for work due after them (as far as one capacity request goes): about a year.
REACH = timedelta(days=capacity.MAX_RANGE_DAYS)
# The most days one day plan request covers (six weeks).
MAX_DAYS = 42


def _plan_task(task: Task, *, reopened: bool = False) -> PlanTask:
    """An open task (as tasks.list_tasks loads it, with the logged minutes), or the newest
    task of a finished series, for its future tasks. `reopened`: a finished task as if it
    were open again (loaded like an open one), for the preview."""
    is_open = reopened or task.status in OPEN_STATUSES
    parent = task.parent if is_open and task.parent_id is not None else None
    # An archived customer pauses the series.
    customer = task.project.customer
    goes_on = customer is not None and customer.archived_at is None
    return PlanTask(
        id=task.id,
        project_id=task.project_id,
        estimate_minutes=task.estimate_minutes,
        # Unestimated subtasks' work is part of the parent's own (see PlanTask).
        logged_minutes=task.logged_minutes
        + sum(s.logged_minutes for s in task.active_subtasks if s.estimate_minutes is None)
        if is_open
        else 0,
        start_date=task.start_date,
        due_date=task.due_date,
        subtask_estimate_minutes=task.subtask_estimate_minutes,
        parent_id=task.parent_id,
        parent_start_date=parent.start_date if parent else None,
        parent_due_date=parent.due_date if parent else None,
        assignees=tuple(Assignee(user.id, user.active) for user in task.assignees),
        open=is_open,
        paused=task.status == TaskStatus.PAUSED,
        blocked=is_open and any(blocker.status in OPEN_STATUSES for blocker in task.blocked_by),
        repeat=task.repeat if goes_on else None,
        repeat_period=task.repeat_period if goes_on else None,
    )


async def _open_tasks(session: AsyncSession) -> list[Task]:
    """Open tasks that aren't archived, outside templates and archived projects."""
    return [
        task
        for task in await tasks.list_tasks(session, statuses=OPEN_STATUSES)
        if task.project.archived_at is None
    ]


async def _finished_series(session: AsyncSession) -> list[Task]:
    """The newest tasks of repeating series that are already finished: their series
    still goes on (archived tasks, projects and customers pause it; templates have none)."""
    query = (
        select(Task)
        .join(Task.project)
        .join(Project.customer)
        .options(
            joinedload(Task.project).joinedload(Project.customer),
            selectinload(Task.assignees),
            selectinload(Task.active_subtasks),
        )
        .where(
            Task.repeat.is_not(None),
            Task.status.not_in(OPEN_STATUSES),
            Task.archived_at.is_(None),
            Project.archived_at.is_(None),
            Customer.archived_at.is_(None),
        )
    )
    return list(await session.scalars(query))


def _until(plan_tasks: Iterable[PlanTask], last: date, today: date) -> date:
    """How far the capacity is needed: up to the latest due date, at least a month past the
    horizon (a projected monthly task may end there), but not more than a year from today
    (one capacity request), unless the horizon itself goes further. Work due later counts
    the days after as average ones (engine.spread)."""
    latest = max(
        (due for task in plan_tasks if (due := engine.task_dates(task)[1]) is not None),
        default=last,
    )
    reach = today + REACH - timedelta(days=1)
    return max(min(max(latest, last + timedelta(days=31)), reach), last, today)


def _unit(unit: engine.Unit) -> WorkloadUnit:
    return WorkloadUnit(
        source=unit.source,
        project_id=unit.project_id,
        task_id=unit.task_id,
        person_id=unit.person_id,
        week=unit.segment.week if unit.segment else None,
        month=unit.segment.month if unit.segment else None,
        minutes=unit.minutes,
        reserved_minutes=(
            unit.reserved_minutes if unit.source == WorkloadSource.RESERVATION else None
        ),
        flags=sorted(unit.flags),
    )


async def _reservations(session: AsyncSession, horizon: Horizon) -> list[Reservation]:
    """The reservations in force from today to the horizon's end (the conflicts check the
    weeks before the horizon too). Someone who has left meanwhile
    isn't in the capacity, so the engine gives their reservations to someone (Nicht
    zugewiesen), like the tasks of an inactive assignee."""
    return [
        Reservation(
            project_id=row.project_id,
            user_id=row.user_id,
            minutes_per_week=row.minutes_per_week,
            starts_on=row.starts_on,
            ends_on=row.ends_on,
        )
        for row in await allocations.allocations_between(session, horizon.today, horizon.last)
    ]


async def _load_projects(session: AsyncSession, project_ids: set[uuid.UUID]) -> list[Project]:
    """Projects with their customer that no loaded task brings along: those with only
    reservations."""
    if not project_ids:
        return []
    query = select(Project).options(joinedload(Project.customer)).where(Project.id.in_(project_ids))
    return list(await session.scalars(query))


def _projects(loaded: Iterable[Project], project_ids: set[uuid.UUID]) -> list[WorkloadProject]:
    """The projects, by customer and name like the projects list."""
    by_id = {project.id: project for project in loaded if project.id in project_ids}
    ordered = sorted(
        by_id.values(),
        key=lambda project: (
            project.customer.name.lower() if project.customer else "",
            project.name.lower(),
        ),
    )
    return [WorkloadProject.model_validate(project) for project in ordered]


@dataclass(frozen=True)
class PlanInputs:
    """What the engine plans from, for the weeks from `horizon.first` to `horizon.last`,
    and the loaded tasks (for what the responses show of them)."""

    horizon: Horizon
    open_tasks: list[Task]
    finished: list[Task]
    plan_tasks: list[PlanTask]
    team: list[TeamCapacity]
    capacities: dict[uuid.UUID, dict[date, int]]
    reservations: list[Reservation]


async def load_plan(
    session: AsyncSession,
    *,
    date_from: date,
    weeks: int,
    today: date,
) -> PlanInputs:
    """The engine's input for `weeks` weeks from the week of `date_from`, which must be
    within a year of today."""
    if weeks > MAX_WEEKS:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, RANGE_TOO_LONG)
    if abs(date_from - today) > REACH:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, DATE_OUT_OF_RANGE)
    first = date_from - timedelta(days=date_from.weekday())
    last = first + timedelta(days=7 * weeks - 1)

    open_tasks = await _open_tasks(session)
    finished = await _finished_series(session)
    plan_tasks = [_plan_task(task) for task in (*open_tasks, *finished)]
    horizon = Horizon(first=first, last=last, today=today, until=_until(plan_tasks, last, today))
    team = await capacity.get_team_days(session, today, horizon.until)
    capacities = {
        member.user.id: {day.date: day.capacity_minutes for day in member.days} for member in team
    }
    reservations = await _reservations(session, horizon)
    return PlanInputs(horizon, open_tasks, finished, plan_tasks, team, capacities, reservations)


async def get_workload(
    session: AsyncSession, *, date_from: date, weeks: int, today: date
) -> Workload:
    """The plan for `weeks` weeks from the week of `date_from` (see Workload)."""
    inputs = await load_plan(session, date_from=date_from, weeks=weeks, today=today)
    plan = engine.plan(inputs.plan_tasks, inputs.capacities, inputs.reservations, inputs.horizon)
    return await _workload(session, inputs, inputs.plan_tasks, plan)


async def _workload(
    session: AsyncSession,
    inputs: PlanInputs,
    plan_tasks: Sequence[PlanTask],
    plan: engine.Plan,
    reopened: Sequence[Task] = (),
) -> Workload:
    """The response for a plan made from `plan_tasks` (the inputs' or changed copies, with
    the finished tasks the changes reopen)."""
    loaded = {task.id: task for task in (*inputs.open_tasks, *inputs.finished, *reopened)}
    # Data quality: open tasks without an estimate (a parent counts as estimated when one
    # of its subtasks is), by active assignee, as the changes leave them.
    unestimated: dict[uuid.UUID | None, int] = defaultdict(int)
    unestimated_tasks: list[Task] = []
    for planned in plan_tasks:
        task = loaded.get(planned.id)
        if not planned.open or task is None or task.estimate_total_minutes is not None:
            continue
        unestimated_tasks.append(task)
        people = [assignee.user_id for assignee in planned.assignees if assignee.active]
        for person in people or [None]:
            unestimated[person] += 1

    task_ids = {unit.task_id for unit in plan.units if unit.task_id is not None}
    with_work = {
        task.project_id for task in plan_tasks if task.open and engine.remaining_minutes(task)
    }
    project_ids = with_work | {unit.project_id for unit in plan.units}
    known = {task.project_id: task.project for task in loaded.values()}
    projects = [*known.values(), *await _load_projects(session, project_ids - known.keys())]
    found = await _find_conflicts(session, inputs, plan_tasks, suggest=False, plan=plan)
    return Workload(
        date_from=inputs.horizon.first,
        date_to=inputs.horizon.last,
        today=inputs.horizon.today,
        people=[
            WorkloadPerson(
                user=member.user,
                has_schedule=member.has_schedule,
                unestimated_count=unestimated[member.user.id],
            )
            for member in inputs.team
        ],
        projects=_projects(projects, project_ids),
        tasks=[TaskRef.model_validate(task) for task in loaded.values() if task.id in task_ids],
        units=[_unit(unit) for unit in plan.units],
        capacity=[
            WorkloadCapacity(
                person_id=part.person_id,
                week=part.segment.week,
                month=part.segment.month,
                minutes=part.minutes,
            )
            for part in plan.capacity
        ],
        unassigned_unestimated_count=unestimated[None],
        unestimated_tasks=[
            TaskRef.model_validate(task)
            for task in sorted(unestimated_tasks, key=lambda task: (task.project.key, task.number))
        ],
        conflicts=[_conflict(conflict) for conflict in found.conflicts],
        budgets=[_budget_plan(check) for check in found.budgets],
    )


async def get_workload_forecast(session: AsyncSession, *, today: date) -> WorkloadForecast:
    """The due-date risks and project finish dates (see forecast.py): everyone's capacity
    filled from today on, as far as one capacity request goes (about a year)."""
    open_tasks = await _open_tasks(session)
    plan_tasks = [_plan_task(task) for task in (*open_tasks, *await _finished_series(session))]
    until = today + timedelta(days=capacity.MAX_RANGE_DAYS - 1)
    horizon = Horizon(first=today, last=until, today=today, until=until)
    team = await capacity.get_team_days(session, today, until)
    capacities = {
        member.user.id: {day.date: day.capacity_minutes for day in member.days} for member in team
    }
    result = forecast.forecast(
        plan_tasks, capacities, await _reservations(session, horizon), horizon
    )

    by_id = {task.id: task for task in open_tasks}
    at_risk = [
        ForecastTask(
            task=TaskRef.model_validate(by_id[finish.task_id]),
            due_date=finish.due,
            finishes_on=finish.finishes_on,
        )
        for finish in result.tasks
        if finish.at_risk and finish.due is not None
    ]
    return WorkloadForecast(
        today=today,
        until=until,
        at_risk=sorted(at_risk, key=lambda item: (item.due_date, item.finishes_on or date.max)),
        projects=[
            ForecastProject(project_id=project_id, finishes_on=finishes_on)
            for project_id, finishes_on in result.projects.items()
        ],
    )


# --- day plan -------------------------------------------------------------------------


def _unplannable(task: Task, planned: PlanTask) -> bool:
    """No estimate (none of its own nor on a subtask), or work left but no due date."""
    if task.estimate_total_minutes is None:
        return True
    return engine.task_dates(planned)[1] is None and bool(engine.remaining_minutes(planned))


async def get_day_plan(
    session: AsyncSession,
    *,
    date_from: date,
    date_to: date,
    user_ids: Collection[uuid.UUID] | None,
    today: date,
    now: datetime,
) -> DayPlan:
    """The day plan of these days (at most six weeks, within a year of today) for these
    people (everyone active, if not given): see DayPlan."""
    if date_to < date_from or (date_to - date_from).days >= MAX_DAYS:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, RANGE_TOO_LONG)
    if abs(date_from - today) > REACH:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, DATE_OUT_OF_RANGE)
    end = max(date_to, today)
    open_tasks = await _open_tasks(session)
    plan_tasks = [_plan_task(task) for task in (*open_tasks, *await _finished_series(session))]
    horizon = Horizon(first=today, last=end, today=today, until=end)
    team = [
        member
        for member in await capacity.get_team_days(session, min(date_from, today), end)
        if user_ids is None or member.user.id in user_ids
    ]
    users = {
        user.id: user
        for user in await session.scalars(
            select(User).where(User.id.in_([member.user.id for member in team]))
        )
    }

    appointments: dict[uuid.UUID, dict[date, int] | None] = {}
    capacities: dict[uuid.UUID, dict[date, int]] = {}
    for member in team:
        busy = await calendar.busy_minutes(session, users[member.user.id], today, end, now)
        appointments[member.user.id] = busy
        capacities[member.user.id] = {
            day.date: max(
                0,
                day.capacity_minutes
                - (busy or {}).get(day.date, 0)
                - (day.logged_minutes if day.date == today else 0),
            )
            for day in member.days
            if day.date >= today
        }
    work = days.per_day(
        days.day_plan(plan_tasks, capacities, await _reservations(session, horizon), horizon)
    )

    planned = {task.id: task for task in plan_tasks}
    ordered = sorted(open_tasks, key=lambda task: (task.project.key, task.number))
    people: list[DayPlanPerson] = []
    for member in team:
        person = member.user.id
        busy = appointments[person] or {}
        people.append(
            DayPlanPerson(
                user=member.user,
                has_schedule=member.has_schedule,
                calendar=appointments[person] is not None,
                days=[
                    DayPlanDay(
                        date=day.date,
                        capacity_minutes=day.capacity_minutes,
                        appointment_minutes=busy.get(day.date, 0),
                        logged_minutes=day.logged_minutes,
                        work=[
                            DayPlanWork(
                                task_id=item.task_id,
                                project_id=item.project_id,
                                minutes=item.minutes,
                                due_date=item.due,
                                continued=item.continued,
                                continues=item.continues,
                                flags=sorted(item.flags),
                            )
                            for item in work.get((person, day.date), [])
                        ],
                    )
                    for day in member.days
                    if date_from <= day.date <= date_to
                ],
                unplannable=[
                    TaskRef.model_validate(task)
                    for task in ordered
                    if any(user.id == person and user.active for user in task.assignees)
                    and _unplannable(task, planned[task.id])
                ],
            )
        )

    shown = [item for person in people for day in person.days for item in day.work]
    loaded: dict[uuid.UUID, Task] = {task.id: task for task in open_tasks}
    # A projected repeat names the newest task of its series, which may be finished.
    missing = {item.task_id for item in shown} - loaded.keys()
    if missing:
        loaded.update((task.id, task) for task in await tasks.list_tasks(session, ids=missing))
    task_ids = {item.task_id for item in shown}
    project_ids = {item.project_id for item in shown}
    known = {task.project_id: task.project for task in loaded.values()}
    return DayPlan(
        today=today,
        date_from=date_from,
        date_to=date_to,
        people=people,
        tasks=[TaskRef.model_validate(task) for task in loaded.values() if task.id in task_ids],
        projects=_projects(
            [*known.values(), *await _load_projects(session, project_ids - known.keys())],
            project_ids,
        ),
    )


# --- preview --------------------------------------------------------------------------


def _changes(patches: Iterable[TaskBulkUpdate]) -> list[conflicts.Change]:
    """Bulk edits as changes to single tasks (billable doesn't change the plan)."""
    changes: list[conflicts.Change] = []
    for patch in patches:
        sent = patch.model_fields_set
        status_open = conflicts.KEEP if patch.status is None else patch.status in OPEN_STATUSES
        changes.extend(
            conflicts.Change(
                task_id,
                start_date=patch.start_date if "start_date" in sent else conflicts.KEEP,
                due_date=patch.due_date if "due_date" in sent else conflicts.KEEP,
                add=tuple(patch.add_assignee_ids),
                remove=tuple(patch.remove_assignee_ids),
                open=status_open,
            )
            for task_id in patch.task_ids
        )
    return changes


async def preview_workload(
    session: AsyncSession, data: WorkloadPreview, *, today: date
) -> Workload:
    """The plan with the bulk edits made in memory; nothing is saved. A finished task they
    reopen is planned like an open one; other edits to tasks that aren't planned (finished,
    archived or unknown) change nothing, but a finished parent's dates still move its
    subtasks that use them."""
    changes = _changes(data.patches)
    # Loaded before the plan, which loads some finished tasks without their logged time
    # (a later load wouldn't add it to the same objects).
    ids = {change.task_id for change in changes if change.open is True}
    reopened = [
        task
        for task in (await tasks.list_tasks(session, ids=ids) if ids else [])
        if task.status not in OPEN_STATUSES and task.project.archived_at is None
    ]
    inputs = await load_plan(session, date_from=data.date_from, weeks=data.weeks, today=today)
    planned = {task.id: task for task in inputs.plan_tasks}
    planned.update((task.id, _plan_task(task, reopened=True)) for task in reopened)
    plan_tasks = conflicts.apply_changes(planned.values(), changes, inputs.capacities.keys())
    plan = engine.plan(plan_tasks, inputs.capacities, inputs.reservations, inputs.horizon)
    return await _workload(session, inputs, plan_tasks, plan, reopened)


# --- conflicts and suggestions --------------------------------------------------------


async def _logged_people(
    session: AsyncSession, project_ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, set[uuid.UUID]]:
    """Who logged time on each project (not archived, on any of its tasks)."""
    rows = await session.execute(
        select(Task.project_id, TimeEntry.user_id)
        .join(Task, TimeEntry.task_id == Task.id)
        .where(TimeEntry.archived_at.is_(None), Task.project_id.in_(project_ids))
        .distinct()
    )
    logged: dict[uuid.UUID, set[uuid.UUID]] = defaultdict(set)
    for project_id, user_id in rows:
        logged[project_id].add(user_id)
    return logged


async def _budgets(
    session: AsyncSession, project_ids: Collection[uuid.UUID], today: date
) -> list[conflicts.Budget]:
    """The budgets of these projects (not archived ones or templates), with what counts
    against them now (all of it, or this month's), as the project shows it."""
    rows = await session.execute(
        select(
            Project.id,
            Project.budget_minutes,
            Project.budget_period,
            project_budget_used_minutes(today),
        ).where(
            Project.id.in_(project_ids),
            Project.budget_minutes.is_not(None),
            Project.archived_at.is_(None),
            Project.is_template.is_(False),
        )
    )
    return [
        conflicts.Budget(project_id, minutes, period, used)
        for project_id, minutes, period, used in rows
        if minutes is not None
    ]


def _budget_plan(check: conflicts.BudgetCheck) -> BudgetPlan:
    return BudgetPlan(
        project_id=check.project_id,
        period=check.period,
        month=check.month,
        planned_minutes=check.planned_minutes,
        left_minutes=check.left_minutes,
    )


def _items(items: Iterable[conflicts.WorkItem]) -> list[WorkloadItem]:
    return [
        WorkloadItem(
            source=item.source,
            project_id=item.project_id,
            task_id=item.task_id,
            minutes=item.minutes,
            flags=sorted(item.flags),
            movable=item.movable,
        )
        for item in items
    ]


def _patch(change: conflicts.Change) -> TaskBulkUpdate:
    """The bulk edit that makes the change, with only the fields it changes (a field sent
    as null would clear it)."""
    fields: dict[str, object] = {"task_ids": [change.task_id]}
    if change.start_date is not conflicts.KEEP:
        fields["start_date"] = change.start_date
    if change.due_date is not conflicts.KEEP:
        fields["due_date"] = change.due_date
    if change.add:
        fields["add_assignee_ids"] = list(change.add)
    if change.remove:
        fields["remove_assignee_ids"] = list(change.remove)
    return TaskBulkUpdate.model_validate(fields)


def _suggestion(suggestion: conflicts.Suggestion) -> WorkloadSuggestion:
    change = suggestion.change
    start, due = engine.task_dates(suggestion.task)
    new_start, new_due = engine.task_dates(suggestion.changed)
    return WorkloadSuggestion(
        move=suggestion.move,
        task_id=suggestion.task.id,
        project_id=suggestion.task.project_id,
        start_date=start,
        due_date=due,
        new_start_date=new_start,
        new_due_date=new_due,
        added_person_id=change.add[0] if change.add else None,
        removed_person_id=change.remove[0] if change.remove else None,
        result=suggestion.result,
        cells=[_cell(cell) for cell in suggestion.cells],
        budget_months=list(suggestion.budget_months),
        patch=_patch(change),
    )


def _cell(cell: conflicts.CellLoad) -> WorkloadCell:
    return WorkloadCell(
        person_id=cell.person_id,
        week=cell.week,
        minutes=cell.minutes,
        capacity_minutes=cell.capacity,
    )


def _conflict(conflict: conflicts.Conflict) -> WorkloadConflict:
    return WorkloadConflict(
        person_id=conflict.cell.person_id,
        week=conflict.cell.week,
        minutes=conflict.cell.minutes,
        capacity_minutes=conflict.cell.capacity,
        overflow_minutes=conflict.cell.overflow,
        items=_items(conflict.items),
        suggestions=[_suggestion(suggestion) for suggestion in conflict.suggestions],
    )


async def _find_conflicts(
    session: AsyncSession,
    inputs: PlanInputs,
    plan_tasks: Sequence[PlanTask],
    *,
    suggest: bool,
    plan: engine.Plan | None = None,
) -> conflicts.Conflicts:
    """The conflicts of the plan made from `plan_tasks` (see conflicts.find_conflicts), the
    engine's `plan` of them if made already. Only the suggestions need the blockers and
    who logged time on each project."""
    project_ids = {task.project_id for task in plan_tasks} | {
        reservation.project_id for reservation in inputs.reservations
    }
    blockers = {task.id: [blocker.id for blocker in task.blocked_by] for task in inputs.open_tasks}
    return conflicts.find_conflicts(
        conflicts.Situation(
            tasks=plan_tasks,
            capacity=inputs.capacities,
            reservations=inputs.reservations,
            horizon=inputs.horizon,
            blockers=blockers if suggest else {},
            logged=await _logged_people(session, project_ids) if suggest else {},
            budgets=await _budgets(session, project_ids, inputs.horizon.today),
        ),
        suggest=suggest,
        plan=plan,
    )


async def get_conflicts(
    session: AsyncSession, *, date_from: date, weeks: int, today: date
) -> WorkloadConflicts:
    """The conflicts in `weeks` weeks from the week of `date_from`, with suggestions (see
    WorkloadConflicts)."""
    inputs = await load_plan(session, date_from=date_from, weeks=weeks, today=today)
    found = await _find_conflicts(session, inputs, inputs.plan_tasks, suggest=True)

    task_ids = {
        item.task_id
        for group in (*found.conflicts, *found.undated)
        for item in group.items
        if item.task_id is not None
    }
    return WorkloadConflicts(
        date_from=inputs.horizon.first,
        date_to=inputs.horizon.last,
        today=inputs.horizon.today,
        conflicts=[_conflict(conflict) for conflict in found.conflicts],
        budgets=[_budget_plan(check) for check in found.budgets],
        undated=[
            UndatedWork(
                person_id=work.person_id,
                minutes=sum(item.minutes for item in work.items),
                items=_items(work.items),
                suggestions=[_suggestion(suggestion) for suggestion in work.suggestions],
            )
            for work in found.undated
        ],
        tasks=[
            TaskRef.model_validate(task)
            for task in (*inputs.open_tasks, *inputs.finished)
            if task.id in task_ids
        ],
    )


async def get_week_conflicts(
    session: AsyncSession, *, week: date, today: date
) -> list[conflicts.CellLoad]:
    """The conflicts in the week of `week` (this one or later), without suggestions: the
    over-planned person-weeks and nobody's work above the team's free capacity, planned
    from this week on as on the Planung page."""
    monday = week - timedelta(days=week.weekday())
    this_monday = today - timedelta(days=today.weekday())
    inputs = await load_plan(
        session, date_from=this_monday, weeks=(monday - this_monday).days // 7 + 1, today=today
    )
    plan = engine.plan(inputs.plan_tasks, inputs.capacities, inputs.reservations, inputs.horizon)
    return conflicts.week_conflicts(plan, list(inputs.capacities), monday)
