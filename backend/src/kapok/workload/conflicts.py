"""Conflicts in the plan and ways out of them. Pure functions over the engine's
dataclasses, no database: the service loads a `Situation`, `find_conflicts` does the rest.

A conflict is a person-week planned above its capacity (the red level; orange is only a
warning), or a week whose work nobody has yet is more than the team's free capacity. For
each one, five moves are tried on the tasks in it, one task each: Verschieben, Übergeben,
Vorziehen, Zuweisen (and Terminieren for work without a due date). A move is re-run
through the engine on a changed copy and kept only if it makes the conflict smaller and
no other cell worse (no new red cell, no red cell redder). At most three per conflict,
smallest change first; reservations and projected repeats are demand but never moved.

Budgets are checked against the same plan (`budget_checks`): the planned work of a
project against what's left of its budget.
"""

import uuid
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from enum import Enum, StrEnum

from kapok.projects.budget import BudgetPeriod
from kapok.tasks.repeat import next_task_period
from kapok.workload import engine
from kapok.workload.engine import (
    Assignee,
    Capacity,
    Horizon,
    PlanTask,
    Reservation,
    SegmentCapacity,
    Unit,
    WorkloadFlag,
    WorkloadSource,
)

# Suggestions per conflict (or per person's undated work), and people named per task for
# a hand-over or an assignment.
MAX_SUGGESTIONS = 3
MAX_NAMES = 2
# The most movable tasks of a conflict that are tried (it takes time; most suggestions
# come from the first ones anyway).
MAX_TRIED = 5

# A person (none: Nicht zugewiesen) and a week (its Monday): a cell of the people view.
type Cell = tuple[uuid.UUID | None, date]


class WorkloadMove(StrEnum):
    """The ways out of a conflict, in the order they're tried."""

    # The due date (and the start date, if set) later by whole weeks.
    POSTPONE = "postpone"
    # Someone with room joins the task, or takes it over.
    HAND_OVER = "hand_over"
    # The start date (and the due date) earlier by whole weeks.
    PULL_FORWARD = "pull_forward"
    # A due date for work without one.
    SCHEDULE = "schedule"
    # Someone for work nobody has.
    ASSIGN = "assign"


class WorkloadResult(StrEnum):
    """What a suggestion does to its conflict."""

    # The overflow goes away (for work without a due date: it fits).
    RESOLVES = "resolves"
    # The overflow gets smaller.
    REDUCES = "reduces"
    # Someone takes on work nobody had: the overflow stays, the team has no more time.
    DISTRIBUTES = "distributes"


class Keep(Enum):
    KEEP = "keep"


# A field a change leaves as it is.
KEEP = Keep.KEEP


@dataclass(frozen=True)
class Change:
    """What a suggestion (or a bulk edit, previewed) does to one task: new dates, people
    added or taken off, finished or not. Fields at KEEP stay as they are."""

    task_id: uuid.UUID
    start_date: date | Keep | None = KEEP
    due_date: date | Keep | None = KEEP
    add: tuple[uuid.UUID, ...] = ()
    remove: tuple[uuid.UUID, ...] = ()
    open: bool | Keep = KEEP


def _changed(task: PlanTask, change: Change, people: Collection[uuid.UUID]) -> PlanTask:
    assignees = [assignee for assignee in task.assignees if assignee.user_id not in change.remove]
    present = {assignee.user_id for assignee in assignees}
    assignees.extend(
        Assignee(person, active=person in people) for person in change.add if person not in present
    )
    return replace(
        task,
        start_date=task.start_date if change.start_date is KEEP else change.start_date,
        due_date=task.due_date if change.due_date is KEEP else change.due_date,
        assignees=tuple(assignees),
        open=task.open if change.open is KEEP else change.open,
    )


def apply_changes(
    tasks: Iterable[PlanTask], changes: Iterable[Change], people: Collection[uuid.UUID]
) -> list[PlanTask]:
    """The tasks with the changes made, in order (several for one task add up); changes to
    other tasks are left out. Subtasks without dates of their own get their changed
    parent's, which they use, also from a parent that isn't among the tasks (a finished
    one). `people` are the active ones: someone else added counts as a former teammate."""
    current = {task.id: task for task in tasks}
    # The dates of parents that aren't among the tasks, as their subtasks know them.
    outside = {
        task.parent_id: (task.parent_start_date, task.parent_due_date)
        for task in current.values()
        if task.parent_id is not None and task.parent_id not in current
    }
    parents: set[uuid.UUID] = set()
    for change in changes:
        if (task := current.get(change.task_id)) is not None:
            current[task.id] = _changed(task, change, people)
        elif (dates := outside.get(change.task_id)) is not None:
            outside[change.task_id] = (
                dates[0] if change.start_date is KEEP else change.start_date,
                dates[1] if change.due_date is KEEP else change.due_date,
            )
        parents.add(change.task_id)
    for task in list(current.values()):
        if task.parent_id is not None and task.parent_id in parents:
            parent = current.get(task.parent_id)
            start, due = (parent.start_date, parent.due_date) if parent else outside[task.parent_id]
            current[task.id] = replace(task, parent_start_date=start, parent_due_date=due)
    return list(current.values())


# --- the cells ------------------------------------------------------------------------


@dataclass(frozen=True)
class CellLoad:
    """A cell's planned minutes against its capacity. For nobody's row: the work nobody
    has against the team's free capacity."""

    person_id: uuid.UUID | None
    week: date
    minutes: int
    capacity: int

    @property
    def overflow(self) -> int:
        return max(0, self.minutes - self.capacity)


@dataclass(frozen=True)
class Loads:
    """The people view's cells: planned minutes per person (none: nobody) and week, and
    each person's capacity, from today on (work without a due date isn't in any)."""

    weeks: tuple[date, ...]
    people: tuple[uuid.UUID, ...]
    planned: Mapping[Cell, int]
    capacity: Mapping[Cell, int]

    def minutes(self, person: uuid.UUID | None, week: date) -> int:
        return self.planned.get((person, week), 0)

    def free(self, week: date) -> int:
        """The team's free capacity: what each person has left (nobody's above it)."""
        return sum(
            max(0, self.capacity.get((person, week), 0) - self.minutes(person, week))
            for person in self.people
        )

    def cell(self, person: uuid.UUID | None, week: date) -> CellLoad:
        capacity = self.free(week) if person is None else self.capacity.get((person, week), 0)
        return CellLoad(person, week, self.minutes(person, week), capacity)

    def overflow(self, person: uuid.UUID | None, week: date) -> int:
        return self.cell(person, week).overflow


def weeks_of(horizon: Horizon) -> tuple[date, ...]:
    return tuple(
        horizon.first + timedelta(weeks=index)
        for index in range((horizon.last - horizon.first).days // 7 + 1)
    )


def capacity_by_week(parts: Iterable[SegmentCapacity]) -> dict[Cell, int]:
    capacity: dict[Cell, int] = defaultdict(int)
    for part in parts:
        capacity[(part.person_id, part.segment.week)] += part.minutes
    return dict(capacity)


def planned_by_week(units: Iterable[Unit]) -> dict[Cell, int]:
    planned: dict[Cell, int] = defaultdict(int)
    for unit in units:
        if unit.segment is not None:
            planned[(unit.person_id, unit.segment.week)] += unit.minutes
    return dict(planned)


def week_conflicts(plan: engine.Plan, people: Sequence[uuid.UUID], week: date) -> list[CellLoad]:
    """The conflicts' cells in one week, without looking for ways out of them (that's what
    takes the time): the people planned above their capacity, then nobody's work above the
    team's free capacity. The cells `find_conflicts` finds for that week."""
    loads = Loads(
        (week,), tuple(people), planned_by_week(plan.units), capacity_by_week(plan.capacity)
    )
    cells = [loads.cell(person, week) for person in (*people, None)]
    return [cell for cell in cells if cell.overflow > 0]


# --- budgets --------------------------------------------------------------------------


@dataclass(frozen=True)
class Budget:
    project_id: uuid.UUID
    minutes: int
    period: BudgetPeriod
    # What counts against it now: all time, or this month's (as the project shows it).
    used_minutes: int


@dataclass(frozen=True)
class BudgetCheck:
    """A project's planned work against what's left of its budget: all of it for a total
    budget, one month's for a monthly one."""

    project_id: uuid.UUID
    period: BudgetPeriod
    month: date | None
    planned_minutes: int
    # Below 0 once the budget is over.
    left_minutes: int

    @property
    def over(self) -> bool:
        return self.planned_minutes > max(0, self.left_minutes)


def budget_checks(
    budgets: Iterable[Budget], tasks: Iterable[PlanTask], units: Iterable[Unit], today: date
) -> list[BudgetCheck]:
    """Planned work against each budget. A total budget: the remaining work of all the
    project's open tasks (dated or not, in the horizon or not) against what's left. A
    monthly one: each month's units (projected repeats and reservations included, from
    today on) against the month's budget, this month's against what's left of it."""
    remaining: dict[uuid.UUID, int] = defaultdict(int)
    for task in tasks:
        if task.open:
            remaining[task.project_id] += engine.remaining_minutes(task) or 0
    monthly: dict[uuid.UUID, dict[date, int]] = defaultdict(lambda: defaultdict[date, int](int))
    for unit in units:
        if unit.segment is not None:
            monthly[unit.project_id][unit.segment.month] += unit.minutes
    this_month = today.replace(day=1)

    checks: list[BudgetCheck] = []
    for budget in budgets:
        project_id = budget.project_id
        if budget.period == BudgetPeriod.TOTAL:
            checks.append(
                BudgetCheck(
                    project_id,
                    budget.period,
                    None,
                    remaining[project_id],
                    budget.minutes - budget.used_minutes,
                )
            )
            continue
        for month, planned in sorted(monthly[project_id].items()):
            if month >= this_month:
                used = budget.used_minutes if month == this_month else 0
                checks.append(
                    BudgetCheck(project_id, budget.period, month, planned, budget.minutes - used)
                )
    return checks


# --- conflicts ------------------------------------------------------------------------


@dataclass(frozen=True)
class Situation:
    """The engine's input, and what the suggestions need besides."""

    tasks: Sequence[PlanTask]
    capacity: Capacity
    reservations: Sequence[Reservation]
    # The weeks to find conflicts in (the plan is checked from this week on).
    horizon: Horizon
    # Each open task's blockers ("blocked by").
    blockers: Mapping[uuid.UUID, Collection[uuid.UUID]] = field(
        default_factory=dict[uuid.UUID, Collection[uuid.UUID]]
    )
    # Who logged time on each project: candidates after the project's assignees.
    logged: Mapping[uuid.UUID, Collection[uuid.UUID]] = field(
        default_factory=dict[uuid.UUID, Collection[uuid.UUID]]
    )
    budgets: Sequence[Budget] = ()


@dataclass(frozen=True)
class WorkItem:
    """One task's (or reservation's) minutes in a conflict's cell, or without a due
    date. Reservations and projected repeats can't be moved."""

    source: WorkloadSource
    project_id: uuid.UUID
    task_id: uuid.UUID | None
    minutes: int
    flags: frozenset[WorkloadFlag]
    movable: bool


@dataclass(frozen=True)
class Suggestion:
    move: WorkloadMove
    # The task as it is, and as the change leaves it.
    task: PlanTask
    changed: PlanTask
    change: Change
    result: WorkloadResult
    # After the change: the conflict's cell and where most of the work goes, by week.
    cells: tuple[CellLoad, ...]
    # Months of the task's monthly budget it lands in that are planned over.
    budget_months: tuple[date, ...]

    @property
    def resolves(self) -> bool:
        return self.result == WorkloadResult.RESOLVES


@dataclass(frozen=True)
class Conflict:
    """An over-planned person-week, or a week whose unassigned work is more than the
    team's free capacity (no person)."""

    cell: CellLoad
    # By how movable they are: latest due date first, then smallest share; overdue and
    # blocked tasks after them, what can't be moved last.
    items: tuple[WorkItem, ...]
    suggestions: tuple[Suggestion, ...]


@dataclass(frozen=True)
class UndatedWork:
    """A person's (none: nobody's) work without a due date, with due dates that fit."""

    person_id: uuid.UUID | None
    items: tuple[WorkItem, ...]
    suggestions: tuple[Suggestion, ...]


@dataclass(frozen=True)
class Conflicts:
    # By week, then person (nobody last).
    conflicts: list[Conflict]
    undated: list[UndatedWork]
    # Budgets the plan goes over.
    budgets: list[BudgetCheck]


@dataclass(frozen=True)
class _Outcome:
    """The plan with one change made: the changed task, its project's units (the others
    stay as they are), the cells, which of them the change touches, and which of them it
    makes worse (a new or bigger overflow)."""

    task: PlanTask
    task_ids: frozenset[uuid.UUID]
    project_units: list[Unit]
    loads: Loads
    touched: frozenset[Cell]
    worse: frozenset[Cell]


@dataclass(frozen=True)
class _Candidate:
    suggestion: Suggestion
    # Smallest change first: (one task each, so) the smallest date shift, then no change
    # of assignee; then the order of the moves, the tasks and the people.
    key: tuple[bool, int, bool, int, int, int]


_MOVE_ORDER = {move: index for index, move in enumerate(WorkloadMove)}

# Source, project, task, projected repeat or not.
type _ItemKey = tuple[WorkloadSource, uuid.UUID, uuid.UUID | None, bool]


def _rank(candidates: Iterable[_Candidate]) -> tuple[Suggestion, ...]:
    ranked = sorted(candidates, key=lambda candidate: candidate.key)
    return tuple(candidate.suggestion for candidate in ranked[:MAX_SUGGESTIONS])


class _Search:
    """The plan as it is, and the same plan with one task changed. A change re-runs the
    engine's steps only where they can differ: that task (and its subtasks using its
    dates), then its project's reservations."""

    def __init__(self, situation: Situation, plan: engine.Plan | None = None) -> None:
        self.situation = situation
        # From this week on, also when the weeks shown start later: work moved into the
        # weeks before them (or taken out of them) mustn't over-plan them unseen.
        today = situation.horizon.today
        monday = today - timedelta(days=today.weekday())
        self.horizon = replace(situation.horizon, first=min(situation.horizon.first, monday))
        self.people = tuple(situation.capacity)
        self.everyone = (*self.people, None)
        self.weeks = weeks_of(self.horizon)
        self.tasks = {task.id: task for task in situation.tasks}
        self.subtasks: dict[uuid.UUID, list[PlanTask]] = defaultdict(list)
        for task in situation.tasks:
            if task.parent_id is not None:
                self.subtasks[task.parent_id].append(task)
        self.holds_up: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
        for task_id, blockers in situation.blockers.items():
            for blocker in blockers:
                self.holds_up[blocker].append(task_id)
        self.budgets = {budget.project_id: budget for budget in situation.budgets}
        self.reservations: dict[uuid.UUID, list[Reservation]] = defaultdict(list)
        for reservation in situation.reservations:
            self.reservations[reservation.project_id].append(reservation)
        # Added up once: every change re-runs the engine for its task.
        self.team = engine.team_capacity(situation.capacity)
        # The caller's plan, if it was made for these weeks: the same as running it again.
        if plan is not None and self.horizon == situation.horizon:
            capacity = plan.capacity
            task_units = [unit for unit in plan.units if unit.source == WorkloadSource.TASK]
            reservation_units = [
                unit for unit in plan.units if unit.source == WorkloadSource.RESERVATION
            ]
        else:
            capacity = engine.capacity_segments(situation.capacity, self.horizon)
            task_units = self._task_units(situation.tasks)
            reservation_units = engine.reservation_units(
                situation.reservations, task_units, self.horizon, self.people
            )
        self.capacity = capacity_by_week(capacity)
        self.units = [*task_units, *reservation_units]
        self.by_task: dict[uuid.UUID | None, list[Unit]] = defaultdict(list)
        self.by_project: dict[uuid.UUID, list[Unit]] = defaultdict(list)
        for unit in task_units:
            self.by_task[unit.task_id].append(unit)
            self.by_project[unit.project_id].append(unit)
        self.reserved: dict[uuid.UUID, list[Unit]] = defaultdict(list)
        for unit in reservation_units:
            self.reserved[unit.project_id].append(unit)
        self.base = Loads(self.weeks, self.people, planned_by_week(self.units), self.capacity)
        self.base_overflow = {
            (person, week): self.base.overflow(person, week)
            for week in self.weeks
            for person in self.everyone
        }
        self.outcomes: dict[Change, _Outcome] = {}
        self.candidate_order: dict[uuid.UUID, list[uuid.UUID]] = {}

    def _task_units(self, tasks: Iterable[PlanTask]) -> list[Unit]:
        return engine.task_units(
            engine.task_shares(tasks, self.horizon),
            self.situation.capacity,
            self.horizon,
            self.team,
        )

    def outcome(self, change: Change) -> _Outcome:
        if (known := self.outcomes.get(change)) is not None:
            return known
        task = self.tasks[change.task_id]
        group = [task, *self.subtasks.get(task.id, [])]  # subtasks are in the same project
        changed = apply_changes(group, [change], self.people)
        ids = frozenset(item.id for item in group)
        project = task.project_id

        new_tasks = self._task_units(changed)
        project_tasks = [unit for unit in self.by_project[project] if unit.task_id not in ids]
        project_tasks.extend(new_tasks)
        reservations = self.reservations.get(project)
        new_reserved = (
            engine.reservation_units(reservations, project_tasks, self.horizon, self.people)
            if reservations
            else []
        )
        old = [
            *(unit for task_id in ids for unit in self.by_task.get(task_id, ())),
            *self.reserved.get(project, ()),
        ]

        planned = dict(self.base.planned)
        touched: set[Cell] = set()
        for sign, units in ((-1, old), (1, [*new_tasks, *new_reserved])):
            for unit in units:
                if unit.segment is not None:
                    cell = (unit.person_id, unit.segment.week)
                    planned[cell] = planned.get(cell, 0) + sign * unit.minutes
                    touched.add(cell)
        loads = Loads(self.weeks, self.people, planned, self.capacity)
        # Nobody's cells in the touched weeks too: the team's free capacity changes.
        checked = touched | {(None, week) for _, week in touched}
        outcome = _Outcome(
            task=changed[0],
            task_ids=ids,
            project_units=[*project_tasks, *new_reserved],
            loads=loads,
            touched=frozenset(touched),
            worse=frozenset(
                cell for cell in checked if loads.overflow(*cell) > self.base_overflow[cell]
            ),
        )
        self.outcomes[change] = outcome
        return outcome

    # --- checks -----------------------------------------------------------------------

    def _cells(self, outcome: _Outcome, target: Cell | None) -> tuple[CellLoad, ...]:
        """The target cell, and the (at most two) cells that gain most, by week."""
        after = outcome.loads
        index = {person: position for position, person in enumerate(self.everyone)}
        gains = sorted(
            (
                (after.minutes(*cell) - self.base.minutes(*cell), cell[1], index[cell[0]])
                for cell in outcome.touched
                if cell != target and after.minutes(*cell) > self.base.minutes(*cell)
            ),
            key=lambda gain: (-gain[0], gain[1], gain[2]),
        )
        cells = [(week, position) for _, week, position in gains[:2]]
        if target is not None:
            cells.append((target[1], index[target[0]]))
        return tuple(after.cell(self.everyone[position], week) for week, position in sorted(cells))

    def _budget_months(self, outcome: _Outcome) -> tuple[date, ...]:
        """Months of a monthly budget planned over that the changed task lands in."""
        budget = self.budgets.get(outcome.task.project_id)
        if budget is None or budget.period != BudgetPeriod.MONTHLY:
            return ()
        lands_in = {
            unit.segment.month
            for unit in outcome.project_units
            if unit.task_id in outcome.task_ids and unit.segment is not None
        }
        checks = budget_checks([budget], (), outcome.project_units, self.horizon.today)
        return tuple(
            check.month
            for check in checks
            if check.over and check.month is not None and check.month in lands_in
        )

    def attempt(
        self,
        move: WorkloadMove,
        task: PlanTask,
        change: Change,
        target: Cell | None,
        *,
        shift: int = 0,
        ranks: tuple[int, int] = (0, 0),
    ) -> _Candidate | None:
        """The change as a suggestion, if it makes the target smaller (without a target:
        anything) and no other cell worse. An assignment can't make nobody's overflow
        smaller (it adds no capacity): it only has to take some of nobody's work."""
        outcome = self.outcome(change)
        after = outcome.loads
        if outcome.worse - {target}:  # a new or bigger overflow elsewhere
            return None
        result = WorkloadResult.RESOLVES
        if target is not None:
            before_overflow = self.base_overflow[target]
            after_overflow = after.overflow(*target)
            if move == WorkloadMove.ASSIGN:
                if after.minutes(*target) >= self.base.minutes(*target):
                    return None
                if after_overflow > before_overflow:
                    return None
            elif after_overflow >= before_overflow:
                return None
            if after_overflow > 0:
                result = (
                    WorkloadResult.DISTRIBUTES
                    if move == WorkloadMove.ASSIGN
                    else WorkloadResult.REDUCES
                )
        suggestion = Suggestion(
            move=move,
            task=task,
            changed=outcome.task,
            change=change,
            result=result,
            cells=self._cells(outcome, target),
            budget_months=self._budget_months(outcome),
        )
        assignee_changed = bool(change.add or change.remove)
        return _Candidate(
            suggestion,
            (not suggestion.resolves, shift, assignee_changed, _MOVE_ORDER[move], *ranks),
        )

    @staticmethod
    def _first_resolving(found: Iterable[_Candidate | None]) -> _Candidate | None:
        """The first that resolves, or else the first that helps (tried lazily)."""
        helps = None
        for candidate in found:
            if candidate is None:
                continue
            if candidate.suggestion.resolves:
                return candidate
            helps = helps or candidate
        return helps

    # --- the moves --------------------------------------------------------------------

    def candidates(self, project_id: uuid.UUID) -> list[uuid.UUID]:
        """Who could take work of a project, in order: those assigned to its open tasks,
        then those who logged time on it, then everyone else (each in the team's order)."""
        if (known := self.candidate_order.get(project_id)) is not None:
            return known
        assigned = {
            assignee.user_id
            for task in self.situation.tasks
            if task.project_id == project_id and task.open
            for assignee in task.assignees
            if assignee.active
        }
        logged = set(self.situation.logged.get(project_id, ()))
        order = sorted(
            self.people,
            key=lambda person: 0 if person in assigned else 1 if person in logged else 2,
        )
        self.candidate_order[project_id] = order
        return order

    def _moving(self, task: PlanTask) -> list[PlanTask]:
        """The task and its subtasks that move with it (they use its dates)."""
        return [
            task,
            *(
                subtask
                for subtask in self.subtasks.get(task.id, [])
                if subtask.start_date is None and subtask.due_date is None
            ),
        ]

    def _latest_due(self, task: PlanTask) -> date:
        """How far the task's due date may go: within the horizon, before its series'
        next task appears, and not after a start or due date of a task it holds up."""
        latest = self.horizon.last
        if task.repeat is not None and task.repeat_period is not None:
            next_on = next_task_period(task.repeat_period, task.repeat, self.horizon.today)
            latest = min(latest, next_on - timedelta(days=1))
        for moving in self._moving(task):
            for dependent_id in self.holds_up.get(moving.id, []):
                if (dependent := self.tasks.get(dependent_id)) is not None:
                    for day in engine.task_dates(dependent):
                        if day is not None:
                            latest = min(latest, day)
        return latest

    def postpone(self, task: PlanTask, target: Cell, rank: int) -> list[_Candidate]:
        start, due = engine.task_dates(task)
        if due is None:
            return []
        latest = self._latest_due(task)

        def tries() -> Iterable[_Candidate | None]:
            weeks = 1
            while (new_due := due + timedelta(weeks=weeks)) <= latest:
                change = Change(
                    task.id,
                    start_date=start + timedelta(weeks=weeks) if start else KEEP,
                    due_date=new_due,
                )
                yield self.attempt(
                    WorkloadMove.POSTPONE, task, change, target, shift=7 * weeks, ranks=(rank, 0)
                )
                weeks += 1

        found = self._first_resolving(tries())
        return [found] if found else []

    def pull_forward(self, task: PlanTask, target: Cell, rank: int) -> list[_Candidate]:
        """Only for a task that starts after today and isn't waiting on a blocker."""
        start, due = engine.task_dates(task)
        today = self.horizon.today
        if start is None or due is None or start <= today or task.blocked:
            return []

        def tries() -> Iterable[_Candidate | None]:
            weeks = 1
            while (new_start := start - timedelta(weeks=weeks)) >= today:
                change = Change(
                    task.id, start_date=new_start, due_date=due - timedelta(weeks=weeks)
                )
                yield self.attempt(
                    WorkloadMove.PULL_FORWARD,
                    task,
                    change,
                    target,
                    shift=7 * weeks,
                    ranks=(rank, 0),
                )
                weeks += 1

        found = self._first_resolving(tries())
        return [found] if found else []

    def hand_over(self, task: PlanTask, target: Cell, rank: int) -> list[_Candidate]:
        """Someone joins the task or, if that isn't enough, takes it over."""
        person = target[0]
        on_task = {assignee.user_id for assignee in task.assignees if assignee.active}
        if person is None or person not in on_task:
            return []
        found: list[_Candidate] = []
        for index, candidate in enumerate(self.candidates(task.project_id)):
            if candidate in on_task:
                continue
            options = (
                Change(task.id, add=(candidate,)),
                Change(task.id, add=(candidate,), remove=(person,)),
            )
            best = self._first_resolving(
                self.attempt(WorkloadMove.HAND_OVER, task, option, target, ranks=(rank, index))
                for option in options
            )
            if best is not None:
                found.append(best)
                if len(found) == MAX_NAMES:
                    break
        return found

    def assign(self, task: PlanTask, target: Cell, rank: int) -> list[_Candidate]:
        if any(assignee.active for assignee in task.assignees):
            return []
        found: list[_Candidate] = []
        for index, candidate in enumerate(self.candidates(task.project_id)):
            change = Change(task.id, add=(candidate,))
            if (
                attempt := self.attempt(
                    WorkloadMove.ASSIGN, task, change, target, ranks=(rank, index)
                )
            ) is not None:
                found.append(attempt)
                if len(found) == MAX_NAMES:
                    break
        return found

    def schedule(self, task: PlanTask, rank: int) -> list[_Candidate]:
        """A due date in the first week with room: that week's Friday (not before the
        start date, in the horizon, not after a task it holds up starts). The work is
        spread from its start, or today; if that doesn't fit, it also starts on that
        week's Monday, so it all lands there."""
        start, due = engine.task_dates(task)
        if due is not None:
            return []
        today = self.horizon.today
        earliest = max(start, today) if start else today
        latest = self._latest_due(task)
        # A subtask using its parent's start date keeps it once it has dates of its own.
        inherits = task.parent_id is not None and task.start_date is None
        keep_start = start if inherits and start else KEEP
        for week in self.weeks:
            friday = week + timedelta(days=4)
            if friday < earliest:
                continue
            if friday > latest:
                break
            changes = [Change(task.id, start_date=keep_start, due_date=friday)]
            if week > earliest:
                changes.append(Change(task.id, start_date=week, due_date=friday))
            for change in changes:
                attempt = self.attempt(
                    WorkloadMove.SCHEDULE,
                    task,
                    change,
                    None,
                    shift=(friday - today).days,
                    ranks=(rank, 0),
                )
                if attempt is not None:
                    return [attempt]
        return []

    # --- the work in a cell -----------------------------------------------------------

    def items(self, units: Iterable[Unit]) -> list[WorkItem]:
        """One item per task (a projected repeat apart from the current task) and
        reservation, by how movable it is."""
        minutes: dict[_ItemKey, int] = defaultdict(int)
        flags: dict[_ItemKey, set[WorkloadFlag]] = defaultdict(set)
        for unit in units:
            key = (
                unit.source,
                unit.project_id,
                unit.task_id,
                WorkloadFlag.PROJECTED_REPEAT in unit.flags,
            )
            minutes[key] += unit.minutes
            flags[key] |= unit.flags
        items = [
            WorkItem(
                source=source,
                project_id=project_id,
                task_id=task_id,
                minutes=total,
                flags=frozenset(flags[(source, project_id, task_id, projected)]),
                movable=source == WorkloadSource.TASK and not projected and task_id in self.tasks,
            )
            for (source, project_id, task_id, projected), total in minutes.items()
            if total > 0 or source == WorkloadSource.TASK
        ]
        return sorted(items, key=self._movability)

    def _movability(self, item: WorkItem) -> tuple[int, int, int]:
        if not item.movable or item.task_id is None:
            return (2, 0, item.minutes)
        task = self.tasks[item.task_id]
        due = engine.task_dates(task)[1]
        stuck = WorkloadFlag.OVERDUE in item.flags or task.blocked
        return (1 if stuck else 0, -(due.toordinal() if due else 0), item.minutes)

    def conflict(self, person: uuid.UUID | None, week: date, *, suggest: bool) -> Conflict:
        target: Cell = (person, week)
        units = [
            unit
            for unit in self.units
            if unit.person_id == person and unit.segment is not None and unit.segment.week == week
        ]
        items = self.items(units)
        found: list[_Candidate] = []
        movable = [
            self.tasks[item.task_id] for item in items if item.movable and item.task_id is not None
        ]
        for rank, task in enumerate(movable[:MAX_TRIED] if suggest else []):
            found.extend(self.postpone(task, target, rank))
            if person is None:
                found.extend(self.pull_forward(task, target, rank))
                found.extend(self.assign(task, target, rank))
            else:
                found.extend(self.hand_over(task, target, rank))
                found.extend(self.pull_forward(task, target, rank))
        return Conflict(self.base.cell(person, week), tuple(items), _rank(found))

    def undated(self, person: uuid.UUID | None, *, suggest: bool) -> UndatedWork | None:
        units = [
            unit
            for unit in self.units
            if unit.person_id == person
            and unit.segment is None
            and unit.source == WorkloadSource.TASK
        ]
        if not units:
            return None
        items = sorted(self.items(units), key=lambda item: -item.minutes)
        found: list[_Candidate] = []
        for rank, item in enumerate(items):
            if suggest and item.movable and item.task_id is not None:
                found.extend(self.schedule(self.tasks[item.task_id], rank))
        return UndatedWork(person, tuple(items), _rank(found))


def find_conflicts(
    situation: Situation, *, suggest: bool = True, plan: engine.Plan | None = None
) -> Conflicts:
    """The plan's conflicts in the horizon's weeks with their suggestions, the undated
    work with due dates that fit, and the budgets the plan goes over (monthly ones from
    the horizon's first month on). Moves are checked from this week on, also where the
    horizon starts later. Without `suggest`, no suggestions: just what's wrong, without
    the search that takes the time (blockers and who logged time aren't needed then).
    `plan`: the engine's plan of the situation, if the caller has it already (it's used
    when the horizon starts this week or earlier, as the search plans from this week)."""
    search = _Search(situation, plan)
    everyone = (*search.people, None)
    first_month = situation.horizon.first.replace(day=1)
    return Conflicts(
        conflicts=[
            search.conflict(person, week, suggest=suggest)
            for week in weeks_of(situation.horizon)
            for person in everyone
            if search.base_overflow[(person, week)] > 0
        ],
        undated=[
            work
            for person in everyone
            if (work := search.undated(person, suggest=suggest)) is not None
        ],
        budgets=[
            check
            for check in budget_checks(
                situation.budgets, situation.tasks, search.units, situation.horizon.today
            )
            if check.over and (check.month is None or check.month >= first_month)
        ],
    )
